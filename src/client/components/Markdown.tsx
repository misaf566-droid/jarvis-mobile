// Minimal, safe Markdown → React renderer for assistant replies. No raw HTML is
// ever injected; links are limited to http(s).
import { Fragment, type ReactNode } from "react";

function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\[[^\]]+\]\([^)\s]+\)|https?:\/\/[^\s<>()]+[^\s<>().,;:!?»"'])|(\*[^*\s][^*]*\*)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    const key = `${keyBase}-${i++}`;
    if (tok.startsWith("**") || tok.startsWith("__")) out.push(<strong key={key}>{tok.slice(2, -2)}</strong>);
    else if (tok.startsWith("`")) out.push(<code key={key}>{tok.slice(1, -1)}</code>);
    else if (tok.startsWith("[")) {
      const mm = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(tok)!;
      const href = /^https?:\/\//i.test(mm[2]) ? mm[2] : null;
      out.push(
        href ? (
          <a key={key} href={href} target="_blank" rel="noopener noreferrer nofollow">
            {mm[1]}
          </a>
        ) : (
          mm[1]
        ),
      );
    } else if (tok.startsWith("http")) {
      let label = tok;
      try {
        const u = new URL(tok);
        label = u.hostname.replace(/^www\./, "") + (u.pathname.length > 1 ? "/…" : "");
      } catch {
        /* keep */
      }
      out.push(
        <a key={key} href={tok} target="_blank" rel="noopener noreferrer nofollow">
          {label}
        </a>,
      );
    } else if (tok.startsWith("*")) out.push(<em key={key}>{tok.slice(1, -1)}</em>);
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r/g, "").split("\n");
  const blocks: ReactNode[] = [];
  let para: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let code: string[] | null = null;
  const flushPara = () => {
    if (para.length) {
      const k = `p${blocks.length}`;
      blocks.push(
        <p key={k}>
          {para.map((l, i) => (
            <Fragment key={i}>
              {i > 0 && <br />}
              {inline(l, `${k}-${i}`)}
            </Fragment>
          ))}
        </p>,
      );
      para = [];
    }
  };
  const flushList = () => {
    if (list) {
      const k = `l${blocks.length}`;
      const items = list.items.map((it, i) => <li key={i}>{inline(it, `${k}-${i}`)}</li>);
      blocks.push(list.ordered ? <ol key={k}>{items}</ol> : <ul key={k}>{items}</ul>);
      list = null;
    }
  };
  for (const raw of lines) {
    if (code) {
      if (/^```/.test(raw.trim())) {
        blocks.push(
          <pre key={`c${blocks.length}`} className="my-2 overflow-x-auto rounded-xl bg-black/40 p-3 text-[13px]">
            <code>{code.join("\n")}</code>
          </pre>,
        );
        code = null;
      } else code.push(raw);
      continue;
    }
    const line = raw.trimEnd();
    if (/^```/.test(line.trim())) {
      flushPara();
      flushList();
      code = [];
      continue;
    }
    const ul = /^\s*[-*•]\s+(.*)$/.exec(line);
    const ol = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    const h = /^\s*#{1,6}\s+(.*)$/.exec(line);
    if (ul || ol) {
      flushPara();
      const ordered = !!ol;
      if (list && list.ordered !== ordered) flushList();
      if (!list) list = { ordered, items: [] };
      list.items.push((ul ?? ol)![1]);
    } else if (h) {
      flushPara();
      flushList();
      blocks.push(<h3 key={`h${blocks.length}`}>{inline(h[1], `h${blocks.length}`)}</h3>);
    } else if (!line.trim()) {
      flushPara();
      flushList();
    } else {
      flushList();
      para.push(line);
    }
  }
  if (code) blocks.push(<pre key="cend" className="my-2 overflow-x-auto rounded-xl bg-black/40 p-3 text-[13px]"><code>{(code as string[]).join("\n")}</code></pre>);
  flushPara();
  flushList();
  return <div className="prose-chat">{blocks}</div>;
}
