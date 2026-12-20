// FangCode · 轻量 Markdown 渲染（标题 / 列表 / 行内代码 / 代码块 / 加粗 / 引用 / 图片 / 链接）
import React, { useState } from 'react';
import { useLocalImage } from './FileChip';
import { useWorkspace } from '../core/workspace';
import { ArtifactGallery, ArtifactInlineImage, ArtifactLink, isArtifactHref } from './ArtifactInline';

async function copyText(t: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(t); return true; }
  catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy'); ta.remove(); return ok;
    } catch { return false; }
  }
}

function CodeBlock({ lang, code, streaming }: { lang?: string; code: string; streaming?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <div className="code-wrap" data-ui="code-block">
      <pre data-lang={lang} data-select-scope="code" data-scope-name={lang ? `代码 · ${lang}` : '代码'}><code>{code}</code></pre>
      {!streaming && (
        <button className="code-copy" type="button" onClick={async () => { const ok = await copyText(code); if (ok) { setDone(true); window.setTimeout(() => setDone(false), 1200); } }}>{done ? '已复制' : '复制'}</button>
      )}
    </div>
  );
}

function openHref(href: string): void {
  const h = href.trim();
  if (!h) return;
  if (/^(mailto:|tel:)/i.test(h)) { window.location.href = h; return; }
  useWorkspace.getState().openViewer(h);
}

function MdImage({ src, alt }: { src: string; alt?: string }) {
  const isArt = isArtifactHref(src);
  const { url, err } = useLocalImage(isArt ? undefined : src);
  if (isArt) return <ArtifactInlineImage href={src} alt={alt} />;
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
    if (!streaming || text.length > 800) { nodes.push(s); return; }
    const chars = Array.from(s);
    nodes.push(<React.Fragment key={`${keyBase}-p${i++}`}>{chars.map((c, idx) => <span key={idx} className="char" style={{ animationDelay: `${Math.min(200, idx) * 8}ms` }}>{c}</span>)}</React.Fragment>);
  };
  while ((m = re.exec(text))) {
    if (m.index > last) pushPlain(text.slice(last, m.index));
    if (m[2] !== undefined) {
      nodes.push(isArtifactHref(m[2])
        ? <ArtifactLink key={`${keyBase}-i${i++}`} href={m[2]} label={m[1]} />
        : <MdImage key={`${keyBase}-i${i++}`} src={m[2]} alt={m[1]} />);
    } else if (m[4] !== undefined) {
      const href = m[4];
      if (isArtifactHref(href)) nodes.push(<ArtifactLink key={`${keyBase}-a${i++}`} href={href} label={m[3]} />);
      else nodes.push(<a key={`${keyBase}-a${i++}`} className="md-link" href={href} title={href} onClick={(e) => { e.preventDefault(); openHref(href); }}>{m[3]}</a>);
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
      else { inCode = false; out.push(<CodeBlock key={`k${k++}`} lang={codeLang} code={code.join('\n')} streaming={streaming} />); }
      continue;
    }
    if (inCode) { code.push(line); continue; }
    if (/^\s*$/.test(line)) { flushList(); continue; }
    const img = line.match(/^\s*!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\s*$/);
    if (img) {
      flushList();
      const items: { src: string; alt: string }[] = [{ src: img[2], alt: img[1] }];
      // 连续图片之间即使有空行也视为同一图组，保证方图/大图能横向排成一行（最多 3 张）
      let j = i + 1;
      while (j < lines.length) {
        if (!lines[j].trim()) { j++; continue; }
        const next = lines[j].match(/^\s*!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\s*$/);
        if (!next) break;
        items.push({ src: next[2], alt: next[1] });
        i = j; j++;
      }
      out.push(<ArtifactGallery key={`k${k++}`} items={items} />);
      continue;
    }
    if (/^\s*(---+|\*\*\*+)\s*$/.test(line)) { flushList(); out.push(<hr key={`k${k++}`} className="md-hr" />); continue; }
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) { flushList(); out.push(<h3 key={`k${k++}`}>{inline(h[2], streaming, `h${k}`)}</h3>); continue; }
    const ul = line.match(/^\s*[-*]\s+(.*)$/);
    if (ul) { if (listOrdered) flushList(); listOrdered = false; list.push(ul[1]); continue; }
    const ol = line.match(/^\s*\d+[.、]\s+(.*)$/);
    if (ol) { if (!listOrdered) flushList(); listOrdered = true; list.push(ol[1]); continue; }
    if (line.startsWith('>')) { flushList(); out.push(<blockquote key={`k${k++}`}>{inline(line.replace(/^>\s?/, ''), streaming, `q${k}`)}</blockquote>); continue; }
    // GFM 表格：表头 + |---| 分隔行 + 数据行
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[i + 1])) {
      flushList();
      const splitRow = (row: string): string[] => {
        let t = row.trim();
        if (t.startsWith('|')) t = t.slice(1);
        if (t.endsWith('|')) t = t.slice(0, -1);
        return t.split('|').map((c) => c.trim());
      };
      const head = splitRow(line);
      const aligns = splitRow(lines[i + 1]).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : 'left'));
      const rows: string[][] = [];
      let j = i + 2;
      while (j < lines.length && lines[j].trim() && lines[j].includes('|')) { rows.push(splitRow(lines[j])); j++; }
      out.push(
        <div className="md-table-wrap" key={`k${k++}`}>
          <table>
            <thead><tr>{head.map((c, ci) => <th key={ci} style={{ textAlign: aligns[ci] ?? 'left' }}>{inline(c, streaming, `th${k}-${ci}`)}</th>)}</tr></thead>
            {rows.length > 0 && (
              <tbody>
                {rows.map((r, ri) => (
                  <tr key={ri}>{head.map((_, ci) => <td key={ci} style={{ textAlign: aligns[ci] ?? 'left' }}>{inline(r[ci] ?? '', streaming, `td${k}-${ri}-${ci}`)}</td>)}</tr>
                ))}
              </tbody>
            )}
          </table>
        </div>,
      );
      i = j - 1;
      continue;
    }
    flushList();
    out.push(<p key={`k${k++}`}>{inline(line, streaming, `p${k}`)}</p>);
  }
  if (inCode) out.push(<CodeBlock key={`k${k++}`} code={code.join('\n')} streaming={streaming} />);
  flushList();
  return <div className="bubble" data-select-scope="message" data-scope-name="回复内容">{out}</div>;
}