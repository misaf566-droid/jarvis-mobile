import { AlertTriangle, Check, CheckCircle2, CircleSlash, ExternalLink, FileText, Globe, Image as ImageIcon, Loader2, Share2, ShieldAlert, Volume2, XCircle } from "lucide-react";
import { motion } from "motion/react";
import type { ChatMessage, ClientAction, MessageMeta, PendingConfirmation, Source, ToolEvent } from "../../shared/types";
import { appUrlFor, openFromTap, shareText } from "../lib/actions";
import { formatTime } from "../lib/format";
import { haptic } from "../lib/platform";
import { useAssistant } from "../state/assistant";
import { toast } from "../state/toast";
import { Markdown } from "./Markdown";
import { Button, cx } from "./ui";

export function ToolChips({ tools }: { tools: ToolEvent[] }) {
  if (!tools.length) return null;
  return (
    <div className="mb-2 flex flex-wrap gap-1.5">
      {tools.map((t) => (
        <span
          key={t.id}
          title={t.summary}
          className={cx(
            "inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px]",
            t.status === "error" ? "border-red-400/25 bg-red-500/10 text-red-200" : t.status === "pending" ? "border-amber-300/25 bg-amber-400/10 text-amber-200" : "border-accent/25 bg-accent-soft text-ink-100",
          )}
        >
          {t.status === "running" ? <Loader2 size={12} className="animate-spin text-accent" /> : t.status === "success" ? <Check size={12} className="text-accent" /> : t.status === "pending" ? <ShieldAlert size={12} /> : <XCircle size={12} />}
          <span className="truncate">{t.status === "success" && t.summary ? t.summary : t.label}</span>
        </span>
      ))}
    </div>
  );
}

export function SourcesList({ sources }: { sources: Source[] }) {
  if (!sources.length) return null;
  return (
    <div className="mt-3 border-t border-white/[0.06] pt-2">
      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-ink-400">
        <Globe size={12} /> Источники
      </div>
      <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {sources.slice(0, 8).map((s, i) => {
          let host = s.url;
          try {
            host = new URL(s.url).hostname.replace(/^www\./, "");
          } catch {
            /* keep */
          }
          return (
            <a key={s.url} href={s.url} target="_blank" rel="noopener noreferrer nofollow" className="block w-44 shrink-0 rounded-xl bg-white/[0.04] p-2.5 active:bg-white/10">
              <div className="flex items-center gap-1 text-[11px] text-accent">
                <span className="grid h-4 w-4 place-items-center rounded bg-accent-soft text-[10px]">{i + 1}</span>
                <span className="truncate">{host}</span>
              </div>
              <div className="mt-1 line-clamp-2 text-[12px] leading-snug text-ink-200">{s.title}</div>
            </a>
          );
        })}
      </div>
    </div>
  );
}

export function ActionCard({ action, outcome }: { action: ClientAction; outcome?: string }) {
  if (action.type === "share") {
    return (
      <div className="mt-2 rounded-2xl border border-white/[0.08] bg-white/[0.03] p-3">
        <div className="mb-2 flex items-center gap-2 text-[13px] text-ink-300">
          <Share2 size={14} /> {action.title ?? "Черновик сообщения"}
        </div>
        <p className="mb-3 whitespace-pre-wrap rounded-xl bg-black/30 p-3 text-[14px] text-ink-100">{action.text}</p>
        <div className="flex flex-wrap gap-2">
          {action.targets.map((t) => (
            <Button key={t.url} onClick={() => openFromTap(t.url)} className="min-h-9 text-[13px]">
              {t.label}
            </Button>
          ))}
          <Button
            className="min-h-9 text-[13px]"
            onClick={async () => {
              const ok = await shareText(action.text, action.title);
              if (ok && !("share" in navigator)) toast("Текст скопирован", "success");
            }}
          >
            {"share" in navigator ? "Поделиться…" : "Скопировать"}
          </Button>
        </div>
      </div>
    );
  }
  const isApp = action.type === "open_app";
  const url = isApp ? appUrlFor(action) : action.url;
  const name = isApp ? action.appName : action.title ?? action.url;
  const web = isApp ? action.urls.web : null;
  return (
    <div className="mt-2 flex items-center gap-3 rounded-2xl border border-accent/20 bg-accent-soft/50 p-3">
      <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent/15 text-accent">
        <ExternalLink size={18} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] font-medium text-white">{name}</div>
        <div className="text-[12px] text-ink-300">
          {outcome === "opened" ? "Открыто" : outcome === "blocked" ? "Браузер не дал открыть автоматически — нажмите кнопку" : isApp ? "Приложение откроется, если оно установлено" : "Ссылка"}
        </div>
      </div>
      {url && (
        <div className="flex flex-col gap-1">
          <Button variant="primary" className="min-h-9 px-3 text-[13px]" onClick={() => openFromTap(url)}>
            Открыть
          </Button>
          {web && web !== url && (
            <button className="text-[11px] text-ink-300 underline" onClick={() => openFromTap(web)}>
              в браузере
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function ConfirmCard({ c, messageId }: { c: PendingConfirmation; messageId: string }) {
  const confirm = useAssistant((s) => s.confirm);
  const busy = useAssistant((s) => s.busy);
  const done = c.status !== "pending";
  return (
    <div className={cx("mt-2 rounded-2xl border p-3.5", done ? "border-white/[0.06] bg-white/[0.02]" : "border-amber-300/25 bg-amber-400/[0.06]")} data-testid="confirm-card">
      <div className="flex items-start gap-2.5">
        {c.status === "confirmed" ? <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-accent" /> : c.status === "cancelled" || c.status === "expired" ? <CircleSlash size={18} className="mt-0.5 shrink-0 text-ink-400" /> : c.status === "failed" ? <AlertTriangle size={18} className="mt-0.5 shrink-0 text-red-300" /> : <ShieldAlert size={18} className="mt-0.5 shrink-0 text-amber-300" />}
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-medium text-white">{c.title}</div>
          {c.details.length > 0 && (
            <ul className="mt-1 space-y-0.5 text-[13px] text-ink-200">
              {c.details.map((d, i) => (
                <li key={i}>{d}</li>
              ))}
            </ul>
          )}
          {done && (
            <div className="mt-1.5 text-[12px] text-ink-300">
              {c.status === "confirmed" ? "Подтверждено" : c.status === "cancelled" ? "Отменено" : c.status === "expired" ? "Истекло" : "Не выполнено"}
              {c.resultSummary ? ` · ${c.resultSummary}` : ""}
            </div>
          )}
        </div>
      </div>
      {!done && (
        <div className="mt-3 flex gap-2">
          <Button variant="primary" full disabled={busy} onClick={() => confirm(c, "confirm", messageId)}>
            Подтвердить
          </Button>
          <Button full disabled={busy} onClick={() => confirm(c, "cancel", messageId)}>
            Отмена
          </Button>
        </div>
      )}
    </div>
  );
}

function Attachments({ items }: { items: NonNullable<MessageMeta["attachments"]> }) {
  return (
    <div className="mb-1.5 flex flex-wrap justify-end gap-1.5">
      {items.map((a) =>
        a.kind === "image" ? (
          <img key={a.id} src={`/api/files/${a.id}/content`} alt={a.name} className="h-28 max-w-[60vw] rounded-xl object-cover" loading="lazy" />
        ) : (
          <span key={a.id} className="inline-flex max-w-[70vw] items-center gap-1.5 rounded-xl bg-white/10 px-2.5 py-1.5 text-[12px] text-ink-100">
            <FileText size={14} className="shrink-0 text-accent" />
            <span className="truncate">{a.name}</span>
          </span>
        ),
      )}
    </div>
  );
}

export function MessageBubble({ m, streaming = false }: { m: Pick<ChatMessage, "id" | "role" | "text" | "meta" | "createdAt">; streaming?: boolean }) {
  const outcomes = useAssistant((s) => s.actionOutcomes);
  const speakText = useAssistant((s) => s.speakText);
  if (m.role === "user") {
    return (
      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col items-end" data-testid="msg-user">
        {m.meta.attachments?.length ? <Attachments items={m.meta.attachments} /> : null}
        {m.text && <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-[20px] rounded-br-md bg-accent/90 px-3.5 py-2.5 text-[15px] leading-snug text-ink-950">{m.text}</div>}
        <div className="mt-1 flex items-center gap-1 pr-1 text-[10px] text-ink-400">
          {m.meta.voice && <span>голосом ·</span>}
          {formatTime(m.createdAt)}
        </div>
      </motion.div>
    );
  }
  const meta = m.meta;
  const tools = (meta.tools ?? []).filter((t) => t.name !== "confirm_pending_action" || t.status !== "success");
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col items-start" data-testid="msg-assistant">
      <div className="w-full max-w-[92%] rounded-[20px] rounded-bl-md border border-white/[0.06] bg-ink-800/80 px-3.5 py-3 text-[15px] leading-relaxed text-ink-100">
        <ToolChips tools={tools} />
        {m.text ? <Markdown text={m.text} /> : streaming && !tools.length ? <TypingDots /> : null}
        {streaming && m.text && <span className="ml-0.5 inline-block h-4 w-[2px] translate-y-0.5 animate-pulse bg-accent" />}
        {meta.actions?.map((a, i) => <ActionCard key={i} action={a} outcome={outcomes[`${m.id}:${i}`]} />)}
        {meta.confirmations?.map((c) => <ConfirmCard key={c.id} c={c} messageId={m.id} />)}
        {meta.error && (
          <div className="mt-2 flex items-start gap-2 rounded-xl bg-red-500/10 p-2.5 text-[13px] text-red-200">
            <AlertTriangle size={15} className="mt-0.5 shrink-0" />
            <span>{meta.error}</span>
          </div>
        )}
        {meta.sources?.length ? <SourcesList sources={meta.sources} /> : null}
      </div>
      {!streaming && (
        <div className="mt-1 flex items-center gap-2 pl-1 text-[10px] text-ink-400">
          <span>{formatTime(m.createdAt)}</span>
          {meta.mode === "basic" && <span title="Работает без ИИ-модели: только встроенные команды">· базовый режим</span>}
          {m.text && (
            <button
              className="inline-flex items-center gap-1 rounded px-1 py-0.5 active:bg-white/10"
              onClick={() => {
                haptic("light");
                speakText(m.text);
              }}
              aria-label="Озвучить"
            >
              <Volume2 size={12} /> озвучить
            </button>
          )}
        </div>
      )}
    </motion.div>
  );
}

export function TypingDots() {
  return (
    <span className="inline-flex items-center gap-1 py-1" aria-label="Думаю">
      {[0, 1, 2].map((i) => (
        <span key={i} className="h-1.5 w-1.5 rounded-full bg-accent" style={{ animation: `pulse-dot 1s ${i * 0.15}s infinite` }} />
      ))}
    </span>
  );
}

export function AttachmentIcon({ kind }: { kind: string }) {
  return kind === "image" ? <ImageIcon size={14} /> : <FileText size={14} />;
}
