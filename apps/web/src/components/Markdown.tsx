import { Fragment, type ReactNode } from 'react';

/** Minimal, injection-safe Markdown renderer for agent summaries and plans. */
export function Markdown({ text }: { text?: string | null }) {
  if (!text) return null;
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  let code: string[] | null = null;
  const flushList = () => {
    if (list.length) {
      blocks.push(<ul key={`ul-${blocks.length}`}>{list.map((item, index) => <li key={index}>{inline(item)}</li>)}</ul>);
      list = [];
    }
  };
  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      if (code) {
        blocks.push(<pre key={`pre-${blocks.length}`}><code>{code.join('\n')}</code></pre>);
        code = null;
      } else {
        flushList();
        code = [];
      }
      continue;
    }
    if (code) {
      code.push(line);
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      list.push(line.replace(/^\s*[-*]\s+/, ''));
      continue;
    }
    flushList();
    if (!line.trim()) continue;
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      blocks.push(level <= 2 ? <h3 key={blocks.length}>{inline(heading[2]!)}</h3> : <h4 key={blocks.length}>{inline(heading[2]!)}</h4>);
    } else if (/^>\s?/.test(line)) {
      blocks.push(<blockquote key={blocks.length}>{inline(line.replace(/^>\s?/, ''))}</blockquote>);
    } else if (/^\s*---+\s*$/.test(line)) {
      blocks.push(<hr key={blocks.length} />);
    } else {
      blocks.push(<p key={blocks.length}>{inline(line)}</p>);
    }
  }
  flushList();
  if (code) blocks.push(<pre key={`pre-${blocks.length}`}><code>{code.join('\n')}</code></pre>);
  return <div className="markdown">{blocks}</div>;
}

function inline(text: string): ReactNode {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return parts.map((part, index) => {
    if (part.startsWith('`') && part.endsWith('`')) return <code key={index}>{part.slice(1, -1)}</code>;
    if (part.startsWith('**') && part.endsWith('**')) return <strong key={index}>{part.slice(2, -2)}</strong>;
    return <Fragment key={index}>{part}</Fragment>;
  });
}
