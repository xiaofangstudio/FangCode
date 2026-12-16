// FangCode · 轻量 Markdown 渲染（标题 / 列表 / 行内代码 / 代码块 / 加粗 / 引用 / 图片 / 链接）
import React from 'react';
import { useLocalImage } from './FileChip';
import { useWorkspace } from '../core/workspace';

function openHref(href: string): void {
  const h = href.trim();
  if (!h) return;
  if (/^(mailto:|tel:)/i.test(h)) { window.location.href = h; return; }
  useWorkspace.getState().openViewer(h);
}

function MdImage({ src, alt }: { src: string; alt?: string }) {
  const { url, err } = useLocalImage(src);
  if (err) return <span className="md-img-err">{alt || '图片'}（无法预览）</span>;
  if (!url) return <span className="md-img-err">加载图片…</span>;
  return (
    <img
      className="md-img"
      src={url}
      alt={alt || ''}
      draggable
      title={alt ? `${alt} · 点击在侧边页查看` : '点击在侧边页查看'}
      onClick={() => useWorkspace.getState().openViewer(src, { title: alt || undefined })}
      onDragStart={(e) => { e.dataTransfer.setData('application/x-fangcode-item', JSON.stringify({ kind: 'image', title: alt || src.split('/').pop() || '图片', source: src })); e.dataTransfer.setData('text/plain', src); e.dataTransfer.effectAllowed = 'copy'; }}
    />
  );
}

function inline(text: string, streaming: boolean, keyBase: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const re = /!\[([^\]]*)\]\(([^)\s]+)\)|\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|(`[^`]+`|\*\*[^*]+\*\*)/g;
  let last = 0, m: RegExpExecArray | null, i = 0;
  const pushPlain = (s: string) => {
    if (!streaming) { nodes.push(s); return; }
    const chars = Array.from(s);
    nodes.push(<React.Fragment key={`${keyBase}-p${i++}`}>{chars.map((c, idx) => <span key={idx} className="char" style={{ animationDelay: `${Math.min(200, idx) * 8}ms` }}>{c}</span>)}</React.Fragment>);
  };
  while ((m = re.exec(text))) {
    if (m.index > last) pushPlain(text.slice(last, m.index));
    if (m[2] !== undefined) {
      nodes.push(<MdImage key={`${keyBase}-i${i++}`} src={m[2]} alt={m[1]} />);
    } else if (m[4] !== undefined) {
      const href = m[4];
      nodes.push(<a key={`${keyBase}-a${i++}`} className="md-link" href={href} title={href} onClick={(e) => { e.preventDefault(); openHref(href); }}>{m[3]}</a>);
    } else {
      const tok = m[0];
      if (tok.startsWith('`')) nodes.push(<code key={`${keyBase}-c${i++}`}>{tok.slice(1, -1)}</code>);
      else nodes.push(<strong key={`${keyBase}-b${i++}`}>{tok.slice(2, -2)}</strong>);
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) pushPlain(text.slice(last));
  return nodes;
}

export function Markdown({ text, streaming = false }: { text: string; streaming?: boolean }) {
  const lines = text.split('\n');
  const out: React.ReactNode[] = [];
  let inCode = false; let code: string[] = []; let codeLang = '';
  let list: string[] = []; let listOrdered = false;
  let k = 0;
  const flushList = () => {
    if (!list.length) return;
    const items = list.map((it, i) => <li key={i}>{inline(it, streaming, `li${k}-${i}`)}</li>);
    out.push(listOrdered ? <ol key={`k${k++}`}>{items}</ol> : <ul key={`k${k++}`}>{items}</ul>);
    list = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim().startsWith('```')) {
      if (!inCode) { flushList(); inCode = true; code = []; codeLang = line.trim().slice(3); }
      else { inCode = false; out.push(<pre key={`k${k++}`} data-lang={codeLang}><code>{code.join('\n')}</code></pre>); }
      continue;
    }
    if (inCode) { code.push(line); continue; }
    if (/^\s*$/.test(line)) { flushList(); continue; }
    const img = line.match(/^\s*!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\s*$/);
    if (img) { flushList(); out.push(<div className="md-img-wrap" key={`k${k++}`}><MdImage src={img[2]} alt={img[1]} /></div>); continue; }
    if (/^\s*(---+|\*\*\*+)\s*$/.test(line)) { flushList(); out.push(<hr key={`k${k++}`} className="md-hr" />); continue; }
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) { flushList(); out.push(<h3 key={`k${k++}`}>{inline(h[2], streaming, `h${k}`)}</h3>); continue; }
    const ul = line.match(/^\s*[-*]\s+(.*)$/);
    if (ul) { if (listOrdered) flushList(); listOrdered = false; list.push(ul[1]); continue; }
    const ol = line.match(/^\s*\d+[.、]\s+(.*)$/);
    if (ol) { if (!listOrdered) flushList(); listOrdered = true; list.push(ol[1]); continue; }
    if (line.startsWith('>')) { flushList(); out.push(<blockquote key={`k${k++}`}>{inline(line.replace(/^>\s?/, ''), streaming, `q${k}`)}</blockquote>); continue; }
    flushList();
    out.push(<p key={`k${k++}`}>{inline(line, streaming, `p${k}`)}</p>);
  }
  if (inCode) out.push(<pre key={`k${k++}`}><code>{code.join('\n')}</code></pre>);
  flushList();
  return <div className="bubble">{out}</div>;
}