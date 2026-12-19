import React from 'react';

interface Props {
  text: string;
  images?: Record<string, string>;
  onOpenImage?: (url: string, title: string) => void;
}

function resolveSrc(src: string, images?: Record<string, string>): string {
  if (!src) return '';
  if (images && images[src]) return images[src];
  if (/^(data:|blob:|https?:)/i.test(src)) return src;
  return '';
}

function Inline({ text, images, onOpenImage }: { text: string; images?: Record<string, string>; onOpenImage?: (url: string, title: string) => void }) {
  const out: React.ReactNode[] = [];
  const re = /(!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\))|(\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\))|(`([^`]+)`)|(\*\*([^*]+)\*\*)/g;
  let last = 0; let m: RegExpExecArray | null; let k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1]) {
      const alt = m[2] || '图片';
      const raw = m[3];
      const url = resolveSrc(raw, images);
      if (url) {
        out.push(
          <button key={k++} type="button" className="md-img-btn" onClick={() => onOpenImage?.(url, alt)}>
            <img className="md-img" src={url} alt={alt} loading="lazy" decoding="async" />
          </button>,
        );
      } else {
        out.push(<span key={k++} className="md-img-missing">[{alt} · 图片未同步]</span>);
      }
    } else if (m[4]) {
      out.push(<a key={k++} href={m[6]} target="_blank" rel="noopener noreferrer">{m[5]}</a>);
    } else if (m[7]) {
      out.push(<code key={k++} className="md-code">{m[8]}</code>);
    } else if (m[9]) {
      out.push(<strong key={k++}>{m[10]}</strong>);
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out}</>;
}

export const Markdown = React.memo(function Markdown({ text, images, onOpenImage }: Props) {
  const src = String(text ?? '').replace(/\r\n/g, '\n');
  if (!src.trim()) return null;
  const blocks: React.ReactNode[] = [];
  const fence = /```([^\n`]*)\n([\s\S]*?)```/g;
  let last = 0; let m: RegExpExecArray | null; let k = 0;
  const renderPlain = (chunk: string) => {
    const lines = chunk.split('\n');
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }
      if (/^\s*[-*+]\s+/.test(line) || /^\s*\d+[.、)]\s+/.test(line)) {
        const items: React.ReactNode[] = [];
        while (i < lines.length && (/^\s*[-*+]\s+/.test(lines[i]) || /^\s*\d+[.、)]\s+/.test(lines[i]) || (lines[i].trim() && /^\s{2,}/.test(lines[i])))) {
          const s = lines[i].trim();
          if (/^\s*[-*+]\s+/.test(s)) items.push(<li key={items.length}><Inline text={s.replace(/^\s*[-*+]\s+/, '')} images={images} onOpenImage={onOpenImage} /></li>);
          else if (/^\s*\d+[.、)]\s+/.test(s)) items.push(<li key={items.length}><Inline text={s.replace(/^\s*\d+[.、)]\s+/, '')} images={images} onOpenImage={onOpenImage} /></li>);
          i++;
        }
        blocks.push(<ul key={`l${k++}`} className="md-list">{items}</ul>);
        continue;
      }
      const h = line.match(/^(#{1,4})\s+(.+)$/);
      if (h) {
        const level = h[1].length;
        blocks.push(<div key={`h${k++}`} className={`md-h md-h${level}`}><Inline text={h[2]} images={images} onOpenImage={onOpenImage} /></div>);
        i++; continue;
      }
      if (/^\s*>\s?/.test(line)) {
        const q: string[] = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) { q.push(lines[i].replace(/^\s*>\s?/, '')); i++; }
        blocks.push(<blockquote key={`q${k++}`} className="md-quote"><Inline text={q.join('\n')} images={images} onOpenImage={onOpenImage} /></blockquote>);
        continue;
      }
      if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { blocks.push(<hr key={`r${k++}`} className="md-hr" />); i++; continue; }
      const para: string[] = [];
      while (i < lines.length && lines[i].trim() && !/^```/.test(lines[i]) && !/^\s*[-*+]\s+/.test(lines[i]) && !/^\s*\d+[.、)]\s+/.test(lines[i]) && !/^#{1,4}\s+/.test(lines[i]) && !/^\s*>\s?/.test(lines[i])) {
        para.push(lines[i]); i++;
      }
      if (para.length) blocks.push(<p key={`p${k++}`} className="md-p"><Inline text={para.join('\n')} images={images} onOpenImage={onOpenImage} /></p>);
    }
  };
  while ((m = fence.exec(src))) {
    if (m.index > last) renderPlain(src.slice(last, m.index));
    const lang = (m[1] || '').trim();
    blocks.push(
      <div key={`c${k++}`} className="md-pre-wrap">
        {lang && <span className="md-lang">{lang}</span>}
        <pre className="md-pre"><code>{m[2].replace(/\n$/, '')}</code></pre>
      </div>,
    );
    last = fence.lastIndex;
  }
  if (last < src.length) renderPlain(src.slice(last));
  return <div className="md"><>{blocks}</></div>;
});