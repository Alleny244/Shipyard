import { afterEach, describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { assertFetchable, decodeEntities, fetchIssue, fetchUrl, htmlToText, isPrivateAddress } from '../packages/agents/src/web.js';

interface Mock { url: string; close: () => Promise<void>; requests: http.IncomingMessage[] }

async function serve(handler: (req: http.IncomingMessage, res: http.ServerResponse) => void): Promise<Mock> {
  const requests: http.IncomingMessage[] = [];
  const server = http.createServer((req, res) => {
    requests.push(req);
    handler(req, res);
  });
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe('outbound fetch guard', () => {
  it('classifies private and reserved addresses', () => {
    for (const address of ['127.0.0.1', '10.1.2.3', '172.16.0.9', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1']) {
      expect(isPrivateAddress(address), address).toBe(true);
    }
    for (const address of ['8.8.8.8', '1.1.1.1', '2606:4700::1111']) {
      expect(isPrivateAddress(address), address).toBe(false);
    }
  });

  it('rejects unsupported protocols and embedded credentials', async () => {
    await expect(assertFetchable('file:///etc/passwd')).rejects.toThrow(/protocol/);
    await expect(assertFetchable('ftp://example.com/x')).rejects.toThrow(/protocol/);
    await expect(assertFetchable('https://user:pass@example.com/x')).rejects.toThrow(/credentials/);
    await expect(assertFetchable('not a url')).rejects.toThrow(/invalid URL/);
  });

  it('refuses loopback, link-local and internal hostnames unless explicitly allowed', async () => {
    await expect(assertFetchable('http://127.0.0.1:4317/api/health')).rejects.toThrow(/private or reserved/);
    await expect(assertFetchable('http://169.254.169.254/latest/meta-data')).rejects.toThrow(/private or reserved/);
    await expect(assertFetchable('http://localhost:4317')).rejects.toThrow(/internal hostname/);
    await expect(assertFetchable('http://127.0.0.1:4317', { allowPrivate: true })).resolves.toBeInstanceOf(URL);
  });
});

describe('html extraction', () => {
  it('produces readable text without script or markup noise', () => {
    const html = `<html><head><title>Empty cart &amp; totals</title>
      <style>.a{color:red}</style><script>alert('x')</script></head>
      <body><h1>Bug</h1><p>total([]) throws&nbsp;here.</p>
      <ul><li>expected 0</li><li>actual error</li></ul>
      <!-- ignore me --></body></html>`;
    const { text, title } = htmlToText(html);
    expect(title).toBe('Empty cart & totals');
    expect(text).toContain('total([]) throws here.');
    expect(text).toContain('- expected 0');
    expect(text).not.toContain('alert');
    expect(text).not.toContain('color:red');
    expect(text).not.toContain('ignore me');
  });

  it('decodes named and numeric entities', () => {
    expect(decodeEntities('a &lt; b &#38;&#x2014;c')).toBe('a < b &—c');
  });
});

describe('fetchUrl', () => {
  let mock: Mock | null = null;
  afterEach(async () => {
    await mock?.close();
    mock = null;
    vi.unstubAllEnvs();
  });

  it('fetches and extracts a page', async () => {
    mock = await serve((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<html><head><title>Spec</title></head><body><p>Add pagination to the list endpoint.</p></body></html>');
    });
    const page = await fetchUrl(mock.url, { allowPrivate: true });
    expect(page.status).toBe(200);
    expect(page.title).toBe('Spec');
    expect(page.text).toContain('Add pagination to the list endpoint.');
  });

  it('pretty-prints JSON bodies and rejects binary payloads', async () => {
    mock = await serve((req, res) => {
      if (req.url === '/data') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, items: [1, 2] }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/zip' });
      res.end(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    });
    const json = await fetchUrl(`${mock.url}/data`, { allowPrivate: true });
    expect(JSON.parse(json.text)).toEqual({ ok: true, items: [1, 2] });
    await expect(fetchUrl(`${mock.url}/archive.zip`, { allowPrivate: true })).rejects.toThrow(/unsupported content type/);
  });

  it('caps the response body size', async () => {
    mock = await serve((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('x'.repeat(5000));
    });
    const page = await fetchUrl(mock.url, { allowPrivate: true, maxBytes: 1024 });
    expect(page.truncated).toBe(true);
    expect(page.text.length).toBeLessThanOrEqual(1024);
  });

  it('stops redirect loops', async () => {
    mock = await serve((_req, res) => {
      res.writeHead(302, { location: '/' });
      res.end();
    });
    await expect(fetchUrl(mock.url, { allowPrivate: true, maxRedirects: 1 })).rejects.toThrow(/too many redirects/);
  });

  it('surfaces HTTP errors instead of returning empty context', async () => {
    mock = await serve((_req, res) => {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('nope');
    });
    await expect(fetchUrl(mock.url, { allowPrivate: true })).rejects.toThrow(/HTTP 404/);
  });
});

describe('fetchIssue adapters', () => {
  let mock: Mock | null = null;
  afterEach(async () => {
    await mock?.close();
    mock = null;
    vi.unstubAllEnvs();
  });

  it('reads a GitHub issue body and comments through the API', async () => {
    let authorization: string | undefined;
    mock = await serve((req, res) => {
      authorization = req.headers.authorization;
      res.writeHead(200, { 'content-type': 'application/json' });
      if (req.url?.endsWith('/comments?per_page=50')) {
        res.end(JSON.stringify([{ user: { login: 'reporter' }, created_at: '2024-01-02', body: 'Happens on 3.10 too.' }]));
        return;
      }
      res.end(
        JSON.stringify({
          title: 'Empty cart raises TypeError',
          body: 'Calling total([]) throws instead of returning 0.',
          state: 'open',
          user: { login: 'maintainer' },
          labels: [{ name: 'bug' }],
          html_url: 'https://github.com/acme/widgets/issues/7',
        }),
      );
    });
    vi.stubEnv('GITHUB_API_URL', mock.url);
    vi.stubEnv('GITHUB_TOKEN', 'demo-token');

    const doc = await fetchIssue('https://github.com/acme/widgets/issues/7', { allowPrivate: true });
    expect(doc.kind).toBe('github');
    expect(doc.title).toBe('Empty cart raises TypeError');
    expect(doc.text).toContain('Calling total([]) throws instead of returning 0.');
    expect(doc.text).toContain('Labels: bug');
    expect(doc.text).toContain('## Comments (1)');
    expect(doc.text).toContain('Happens on 3.10 too.');
    expect(authorization).toBe('Bearer demo-token');
  });

  it('reads a GitLab issue through the API', async () => {
    mock = await serve((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      if (req.url?.includes('/notes')) {
        res.end(JSON.stringify([{ system: true, body: 'added label' }, { author: { username: 'qa' }, created_at: '2024-02-01', body: 'Fails on nightly.' }]));
        return;
      }
      res.end(
        JSON.stringify({
          title: 'Pagination returns duplicates',
          description: 'Page 2 repeats the last row of page 1.',
          state: 'opened',
          author: { username: 'dev' },
          labels: ['bug'],
          web_url: 'https://gitlab.com/acme/widgets/-/issues/12',
        }),
      );
    });
    vi.stubEnv('GITLAB_API_URL', mock.url);

    const doc = await fetchIssue('https://gitlab.com/acme/widgets/-/issues/12', { allowPrivate: true });
    expect(doc.kind).toBe('gitlab');
    expect(doc.text).toContain('Page 2 repeats the last row of page 1.');
    expect(doc.text).toContain('Fails on nightly.');
    expect(doc.text).not.toContain('added label');
  });
});
