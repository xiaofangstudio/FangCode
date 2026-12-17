// FangCode · 提问卡片（single / multi / text +「更多」原地展开 + 每轮固定「补充说明」）
import React, { useMemo, useState } from 'react';
import type { AskRecord } from '../core/types';
import { answerAsk, dismissAsk } from '../core/engine';
import { Icon } from './Icon';

export function AskCard({ ask }: { ask: AskRecord }) {
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const [otherOn, setOtherOn] = useState<Record<string, boolean>>({});
  const [otherText, setOtherText] = useState<Record<string, string>>({});
  const [supplement, setSupplement] = useState('');
  const [collapsed, setCollapsed] = useState(false);
  const [sending, setSending] = useState(false);

  const qs = ask.payload.questions ?? [];
  const missing = qs.filter((q) => {
    if (!q.required) return false;
    const a = answers[q.id];
    if (q.type === 'multi') {
      if (otherOn[q.id]) return !(otherText[q.id] ?? '').trim();
      return !Array.isArray(a) || a.length === 0;
    }
    if (q.type === 'single' && otherOn[q.id]) return !(otherText[q.id] ?? '').trim();
    return !a || (typeof a === 'string' && !a.trim());
  });

  const summaryLines = useMemo(() => {
    if (!ask.answers) return [];
    return qs.map((q) => {
      const a = ask.answers![q.id];
      return { q: q.title, a: Array.isArray(a) ? a.join('、') : (a || '（未答）') };
    });
  }, [ask.answers, qs]);

  if (ask.status === 'answered') {
    return (
      <div className="ask-answered" data-ui="ask-answered">
        {summaryLines.map((l, i) => <div key={i}><b>{l.q}</b> → {l.a}</div>)}
        {ask.supplementAnswer && <div><b>补充</b> → {ask.supplementAnswer}</div>}
      </div>
    );
  }
  if (ask.status === 'dismissed') {
    return <div className="ask-answered" data-ui="ask-answered"><span>提问卡片已收起（未作答，可稍后重新提问）</span></div>;
  }

  const pickSingle = (qid: string, label: string, isOther: boolean) => {
    setAnswers((p) => ({ ...p, [qid]: isOther ? (otherText[qid] ?? '') : label }));
    setOtherOn((p) => ({ ...p, [qid]: isOther }));
  };
  const toggleMulti = (qid: string, label: string) => {
    setAnswers((p) => {
      const cur = Array.isArray(p[qid]) ? [...(p[qid] as string[])] : [];
      const i = cur.indexOf(label);
      if (i >= 0) cur.splice(i, 1); else cur.push(label);
      return { ...p, [qid]: cur };
    });
  };

  const submit = async () => {
    if (missing.length || sending) return;
    const finalAnswers: Record<string, string | string[]> = { ...answers };
    for (const q of qs) {
      if (!otherOn[q.id]) continue;
      const extra = (otherText[q.id] ?? '').trim();
      if (q.type === 'multi') {
        const base = Array.isArray(finalAnswers[q.id]) ? [...(finalAnswers[q.id] as string[])] : [];
        if (extra && !base.includes(extra)) base.push(extra);
        finalAnswers[q.id] = base;
      } else {
        finalAnswers[q.id] = extra;
      }
    }
    setSending(true);
    await answerAsk(ask.id, finalAnswers, supplement.trim());
    setSending(false);
  };
  const useDefaults = async () => {
    if (sending) return;
    const def: Record<string, string | string[]> = {};
    for (const q of qs) {
      if (q.type === 'multi') def[q.id] = (q.options ?? []).slice(0, 1).map((o) => o.label);
      else if (q.type === 'text') def[q.id] = '';
      else def[q.id] = (q.options ?? [])[0]?.label ?? '';
    }
    setSending(true);
    await answerAsk(ask.id, def, supplement.trim() ? `${supplement.trim()}（用户选择：按默认来）` : '用户选择：你定，按默认来');
    setSending(false);
  };

  if (collapsed) {
    return (
      <div className="ask-answered" data-ui="ask-answered" style={{ cursor: 'pointer' }} onClick={() => setCollapsed(false)}>
        <span>提问卡片已收起（已填内容保留）· 点此展开</span>
      </div>
    );
  }

  return (
    <div className="ask-card" data-ui="ask-card" onKeyDown={(e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void submit(); }
      if (e.key === 'Escape') { setCollapsed(true); }
    }}>
      {qs.map((q) => {
        const cur = answers[q.id];
        return (
          <div className="ask-q" key={q.id}>
            <div className="ask-title">{q.title}</div>
            {q.why && <div className="ask-why">{q.why}</div>}
            {q.type === 'text' && (
              <textarea className="field" rows={2} placeholder="在此填写…" value={typeof cur === 'string' ? cur : ''} onChange={(e) => setAnswers((p) => ({ ...p, [q.id]: e.target.value }))} />
            )}
            {(q.type === 'single' || q.type === 'multi') && (
              <>
                {(q.options ?? []).map((o) => {
                  const sel = q.type === 'single' ? (!otherOn[q.id] && cur === o.label) : Array.isArray(cur) && cur.includes(o.label);
                  return (
                    <div key={o.label} className={`ask-opt ${sel ? 'sel' : ''}`} onClick={() => q.type === 'single' ? pickSingle(q.id, o.label, false) : toggleMulti(q.id, o.label)} role="button" aria-pressed={sel}>
                      <span className={`ask-radio ${q.type === 'multi' ? 'sq' : ''}`} />
                      <div>
                        <div className="ask-opt-title">{o.label}</div>
                        <div className="ask-opt-desc">{o.desc}</div>
                      </div>
                    </div>
                  );
                })}
                {q.allow_other !== false && (
                  <>
                    <div className={`ask-opt ${otherOn[q.id] ? 'sel' : ''}`} onClick={() => {
                      const next = !otherOn[q.id];
                      setOtherOn((p) => ({ ...p, [q.id]: next }));
                      if (q.type === 'single') setAnswers((p) => ({ ...p, [q.id]: next ? (otherText[q.id] ?? '') : '' }));
                    }}>
                      <span className={`ask-radio ${q.type === 'multi' ? 'sq' : ''}`} />
                      <div><div className="ask-opt-title">更多（自行填写）</div><div className="ask-opt-desc">选中后原地展开输入框，填的内容与预置选项同权</div></div>
                    </div>
                    {otherOn[q.id] && (
                      <textarea className="field ask-more-input" rows={2} placeholder="写下你的方向或要求…" value={otherText[q.id] ?? ''}
                        onClick={(e) => e.stopPropagation()} onChange={(e) => { const v = e.target.value; setOtherText((p) => ({ ...p, [q.id]: v })); if (q.type === 'single') setAnswers((p) => ({ ...p, [q.id]: v })); }} />
                    )}
                  </>
                )}
              </>
            )}
          </div>
        );
      })}
      <div className="ask-supp">
        <label>{ask.payload.supplement?.label ?? '还有什么要补充的吗（可留空）'}</label>
        <textarea className="field" rows={2} placeholder={ask.payload.supplement?.placeholder ?? '没想清楚的地方可以写在这里'} value={supplement} onChange={(e) => setSupplement(e.target.value)} />
      </div>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="faint" style={{ fontSize: 11 }}>{missing.length ? `还差：${missing.map((m) => m.title).join('、')}` : 'Ctrl+Enter 提交 · Esc 收起（不丢已填内容）'}</span>
        <div className="row">
          <button className="btn small ghost" onClick={() => setCollapsed(true)}>收起</button>
          <button className="btn small" onClick={() => void useDefaults()} disabled={sending}>你定，按默认来</button>
          <button className="btn small primary" onClick={() => void submit()} disabled={missing.length > 0 || sending}>
            <Icon name="send" size={13} />提交
          </button>
        </div>
      </div>
      <button style={{ display: 'none' }} onClick={() => dismissAsk(ask.id)} aria-hidden />
    </div>
  );
}