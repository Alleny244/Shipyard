import dns from 'node:dns/promises';
import net from 'node:net';

/**
 * Safe outbound HTTP retrieval for issues, pull requests and documentation.
 *
 * Guards, in order:
 *  - only http/https, no credentials in the URL
 *  - the hostname must resolve exclusively to public addresses (SSRF guard)
 *  - every redirect hop is re-validated
 *  - only textual content types, body size capped, request timeout
 *
 * Set SHIPYARD_FETCH_ALLOW_PRIVATE=1 (or pass allowPrivate) to talk to local
 * mock servers in tests and demos. Never enable it in a shared deployment.
 */

export const DEFAULT_TIMEOUT_MS = 20_000;
export const DEFAULT_MAX_BYTES = 2_000_000;
export const DEFAULT_MAX_CHARS = 24_000;
const MAX_REDIRECTS = 5;
const USER_AGENT = 'shipyard-fetch/1.0 (+https://github.com/shipyard-dev/shipyard)';

export interface FetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxChars?: number;
  maxRedirects?: number;
  signal?: AbortSignal;
  allowPrivate?: boolean;
  headers?: Record<string, string>;
}

export interface FetchedDocument {
  /** Requested URL. */
  url: string;
  /** URL after redirects. */
  finalUrl: string;
  status: number;
  contentType: string | null;
  title: string | null;
  /** Readable text (markdown for issue adapters, plain text otherwise). */
  text: string;
  kind: 'github' | 'gitlab' | 'web';
  truncated: boolean;
}

export class FetchError extends Error {
  constructor(message: string, readonly statusCode = 400) {
    super(message);
    this.name = 'FetchError';
  }
}

const PRIVATE_V4 = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const;

function ipv4ToInt(address: string): number {
  return address.split('.').reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

function isPrivateV4(address: string): boolean {
  const value = ipv4ToInt(address);
  return PRIVATE_V4.some(([base, bits]) => {
    const mask = (0xffffffff << (32 - bits)) >>> 0;
    return (value & mask) === (ipv4ToInt(base) & mask);
  });
}

function isPrivateV6(address: string): boolean {
  const normalized = address.toLowerCase().split('%')[0];
  if (normalized === '::' || normalized === '::1') return true;
  const mapped = normalized.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateV4(mapped[1]);
  const mappedHex = normalized.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const high = parseInt(mappedHex[1], 16);
    const low = parseInt(mappedHex[2], 16);
    return isPrivateV4(`${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`);
  }
  // fc00::/7 unique local, fe80::/10 link local, ff00::/8 multicast
  return /^f[cd][0-9a-f]{2}:/.test(normalized) || /^fe[89ab][0-9a-f]:/.test(normalized) || /^ff[0-9a-f]{2}:/.test(normalized);
}

export function isPrivateAddress(address: string): boolean {
  const family = net.isIP(address);
  if (family === 4) return isPrivateV4(address);
  if (family === 6) return isPrivateV6(address);
  return false;
}

/** Validate a URL and refuse hosts that resolve anywhere non-public. */
export async function assertFetchable(rawUrl: string, options: FetchOptions = {}): Promise<URL> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new FetchError(`invalid URL: ${rawUrl}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new FetchError(`unsupported protocol ${url.protocol} — only http and https are allowed`);
  }
  if (url.username || url.password) {
    throw new FetchError('URLs with embedded credentials are not allowed');
  }
  if (!url.hostname) throw new FetchError('URL has no hostname');

  const allowPrivate = options.allowPrivate ?? process.env.SHIPYARD_FETCH_ALLOW_PRIVATE === '1';
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) {
    if (!allowPrivate && isPrivateAddress(host)) {
      throw new FetchError(`refusing to fetch private or reserved address ${host}`);
    }
    return url;
  }
  if (!allowPrivate && /(^|\.)(localhost|internal|local|home\.arpa)$/i.test(host)) {
    throw new FetchError(`refusing to fetch internal hostname ${host}`);
  }
  let addresses: { address: string }[];
  try {
    addresses = await dns.lookup(host, { all: true, verbatim: true });
  } catch {
    throw new FetchError(`cannot resolve host ${host}`, 502);
  }
  if (addresses.length === 0) throw new FetchError(`cannot resolve host ${host}`, 502);
  if (!allowPrivate) {
    const blocked = addresses.find((entry) => isPrivateAddress(entry.address));
    if (blocked) throw new FetchError(`refusing to fetch ${host}: resolves to private address ${blocked.address}`);
  }
  return url;
}

export async function fetchUrl(rawUrl: string, options: FetchOptions = {}): Promise<FetchedDocument> {
  const timeoutMs = Math.min(Math.max(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, 1000), 120_000);
  const maxBytes = Math.min(Math.max(options.maxBytes ?? DEFAULT_MAX_BYTES, 1024), 20_000_000);
  const maxChars = Math.min(Math.max(options.maxChars ?? DEFAULT_MAX_CHARS, 500), 60_000);
  const maxRedirects = Math.min(Math.max(options.maxRedirects ?? MAX_REDIRECTS, 0), 10);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new FetchError(`request timed out after ${timeoutMs}ms`, 504)), timeoutMs);
  const onAbort = () => controller.abort(options.signal?.reason);
  options.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    let current = await assertFetchable(rawUrl, options);
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const response = await fetch(current, {
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'user-agent': USER_AGENT,
          accept: 'text/html,application/xhtml+xml,application/json;q=0.9,text/plain;q=0.8,*/*;q=0.1',
          ...(options.headers ?? {}),
        },
      });

      const location = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && location) {
        if (hop === maxRedirects) throw new FetchError(`too many redirects (limit ${maxRedirects})`, 502);
        current = await assertFetchable(new URL(location, current).toString(), options);
        continue;
      }

      const contentType = response.headers.get('content-type');
      const type = (contentType ?? '').toLowerCase();
      const textual = type === '' || /text\/|json|xml|x-www-form-urlencoded|javascript|yaml/.test(type);
      if (!textual) {
        throw new FetchError(`unsupported content type ${contentType ?? '(none)'} at ${current.toString()}`, 415);
      }
      if (response.status >= 400) {
        throw new FetchError(`HTTP ${response.status} ${response.statusText || ''} from ${current.toString()}`.trim(), 502);
      }

      const { body, truncated } = await readBody(response, maxBytes);
      const decoded = type.includes('html') ? htmlToText(body) : plainText(body, type);
      const text = decoded.text.length > maxChars ? `${decoded.text.slice(0, maxChars)}\n\n[... truncated at ${maxChars} characters; source was ${decoded.text.length}]` : decoded.text;
      return {
        url: rawUrl,
        finalUrl: current.toString(),
        status: response.status,
        contentType,
        title: decoded.title,
        text,
        kind: 'web',
        truncated,
      };
    }
    throw new FetchError('redirect loop', 502);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onAbort);
  }
}

async function readBody(response: Response, maxBytes: number): Promise<{ body: string; truncated: boolean }> {
  if (!response.body) return { body: '', truncated: false };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > maxBytes) {
      truncated = true;
      await reader.cancel().catch(() => undefined);
      break;
    }
    chunks.push(value);
  }
  return { body: Buffer.concat(chunks).toString('utf8'), truncated };
}

function plainText(body: string, type: string): { text: string; title: string | null } {
  if (type.includes('json')) {
    try {
      return { text: JSON.stringify(JSON.parse(body), null, 2), title: null };
    } catch {
      return { text: body, title: null };
    }
  }
  return { text: body.replace(/\r\n/g, '\n').trim(), title: null };
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  '#39': "'",
  '#x27': "'",
  mdash: '—',
  ndash: '–',
  hellip: '…',
  rsquo: '’',
  lsquo: '‘',
  ldquo: '“',
  rdquo: '”',
  copy: '©',
  reg: '®',
  trade: '™',
};

export function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => safeCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_match, dec: string) => safeCodePoint(Number(dec)))
    .replace(/&([a-z]+|#39|#x27);/gi, (match, name: string) => ENTITIES[name.toLowerCase()] ?? match);
}

function safeCodePoint(code: number): string {
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return '';
  try {
    return String.fromCodePoint(code);
  } catch {
    return '';
  }
}

/** Crude but dependency-free readable-text extraction for HTML pages. */
export function htmlToText(html: string): { text: string; title: string | null } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const metaTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']*)["']/i);
  const title = decodeEntities((titleMatch?.[1] ?? h1Match?.[1] ?? metaTitle?.[1] ?? '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim() || null;

  const text = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|canvas|template|iframe)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|article|main|header|footer|tr|table|ul|ol|pre|blockquote|h[1-6])>/gi, '\n\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<\/(li|td|th)>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { text: decodeEntities(text), title };
}

const GITHUB_ISSUE = /^https?:\/\/(?:www\.)?github\.com\/([^/\s]+)\/([^/\s]+)\/(?:issues|pull)\/(\d+)\/?(?:[?#].*)?$/i;
const GITLAB_ISSUE = /^https?:\/\/(?:www\.)?gitlab\.com\/(.+?)\/-\/issues\/(\d+)\/?(?:[?#].*)?$/i;

interface IssueComment {
  author: string;
  createdAt: string;
  body: string;
}

/**
 * Fetch an issue, pull request or generic page. GitHub and GitLab issue/PR URLs
 * go through their JSON APIs so the body and comments are complete; everything
 * else falls back to readable HTML/text extraction.
 */
export async function fetchIssue(rawUrl: string, options: FetchOptions = {}): Promise<FetchedDocument> {
  const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS;
  const github = rawUrl.match(GITHUB_ISSUE);
  if (github) {
    try {
      return await fetchGitHubIssue(github[1], github[2], github[3], rawUrl, options, maxChars);
    } catch (error) {
      if (error instanceof FetchError && error.message.startsWith('refusing')) throw error;
      /* fall through to generic HTML fetch */
    }
  }
  const gitlab = rawUrl.match(GITLAB_ISSUE);
  if (gitlab) {
    try {
      return await fetchGitLabIssue(gitlab[1], gitlab[2], rawUrl, options, maxChars);
    } catch (error) {
      if (error instanceof FetchError && error.message.startsWith('refusing')) throw error;
      /* fall through to generic HTML fetch */
    }
  }
  return fetchUrl(rawUrl, options);
}

async function fetchGitHubIssue(
  owner: string,
  repo: string,
  number: string,
  rawUrl: string,
  options: FetchOptions,
  maxChars: number,
): Promise<FetchedDocument> {
  const apiBase = (process.env.GITHUB_API_URL ?? 'https://api.github.com').replace(/\/+$/, '');
  const token = process.env.GITHUB_TOKEN?.trim();
  const headers: Record<string, string> = {
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
  const issue = await getJson(`${apiBase}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${number}`, headers, options);
  const comments = await getJson(
    `${apiBase}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${number}/comments?per_page=50`,
    headers,
    options,
  ).catch(() => []) as any[];

  const doc = {
    title: String(issue.title ?? `${owner}/${repo}#${number}`),
    body: String(issue.body ?? ''),
    state: String(issue.state ?? 'unknown'),
    author: String(issue.user?.login ?? 'unknown'),
    labels: Array.isArray(issue.labels) ? issue.labels.map((label: any) => (typeof label === 'string' ? label : label?.name)).filter(Boolean) : [],
    comments: (Array.isArray(comments) ? comments : []).map((comment: any) => ({
      author: String(comment.user?.login ?? 'unknown'),
      createdAt: String(comment.created_at ?? ''),
      body: String(comment.body ?? ''),
    })),
  };
  return {
    url: rawUrl,
    finalUrl: String(issue.html_url ?? rawUrl),
    status: 200,
    contentType: 'application/json',
    title: doc.title,
    text: renderIssue(doc, maxChars),
    kind: 'github',
    truncated: renderIssue(doc, Number.MAX_SAFE_INTEGER).length > maxChars,
  };
}

async function fetchGitLabIssue(
  projectPath: string,
  iid: string,
  rawUrl: string,
  options: FetchOptions,
  maxChars: number,
): Promise<FetchedDocument> {
  const apiBase = (process.env.GITLAB_API_URL ?? 'https://gitlab.com/api/v4').replace(/\/+$/, '');
  const token = process.env.GITLAB_TOKEN?.trim();
  const headers: Record<string, string> = {
    accept: 'application/json',
    ...(token ? { 'private-token': token } : {}),
  };
  const project = encodeURIComponent(decodeURIComponent(projectPath));
  const issue = await getJson(`${apiBase}/projects/${project}/issues/${iid}`, headers, options);
  const notes = await getJson(`${apiBase}/projects/${project}/issues/${iid}/notes?per_page=50&sort=asc&order_by=created_at`, headers, options).catch(
    () => [],
  ) as any[];
  const doc = {
    title: String(issue.title ?? `${projectPath}#${iid}`),
    body: String(issue.description ?? ''),
    state: String(issue.state ?? 'unknown'),
    author: String(issue.author?.username ?? 'unknown'),
    labels: Array.isArray(issue.labels) ? issue.labels.map(String) : [],
    comments: (Array.isArray(notes) ? notes : [])
      .filter((note: any) => !note.system)
      .map((note: any) => ({ author: String(note.author?.username ?? 'unknown'), createdAt: String(note.created_at ?? ''), body: String(note.body ?? '') })),
  };
  return {
    url: rawUrl,
    finalUrl: String(issue.web_url ?? rawUrl),
    status: 200,
    contentType: 'application/json',
    title: doc.title,
    text: renderIssue(doc, maxChars),
    kind: 'gitlab',
    truncated: renderIssue(doc, Number.MAX_SAFE_INTEGER).length > maxChars,
  };
}

async function getJson(url: string, headers: Record<string, string>, options: FetchOptions): Promise<any> {
  const page = await fetchUrl(url, { ...options, headers: { ...headers, ...(options.headers ?? {}) } });
  try {
    return JSON.parse(page.text);
  } catch {
    throw new FetchError(`expected JSON from ${url}`, 502);
  }
}

function renderIssue(
  doc: { title: string; body: string; state: string; author: string; labels: string[]; comments: IssueComment[] },
  maxChars: number,
): string {
  const lines = [
    `# ${doc.title}`,
    '',
    `State: ${doc.state}${doc.author !== 'unknown' ? ` | Author: ${doc.author}` : ''}${doc.labels.length ? ` | Labels: ${doc.labels.join(', ')}` : ''}`,
    '',
    '## Description',
    '',
    doc.body.trim() || '(no description)',
  ];
  if (doc.comments.length > 0) {
    lines.push('', `## Comments (${doc.comments.length})`, '');
    for (const comment of doc.comments) {
      lines.push(`### ${comment.author}${comment.createdAt ? ` — ${comment.createdAt}` : ''}`, '', comment.body.trim() || '(empty)', '');
    }
  }
  const text = lines.join('\n').trim();
  return text.length > maxChars ? `${text.slice(0, maxChars)}\n\n[... truncated at ${maxChars} characters]` : text;
}
