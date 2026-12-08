// The agent loop: model ↔ tools until the model answers, streaming everything to the client.
import fs from "node:fs/promises";
import type { ChatStreamEvent, ClientAction, MessageMeta, PendingConfirmation, Source, ToolEvent } from "../../shared/types";
import { getFile } from "../repos/inbox";
import { executeTool, getTool, toolSpecs } from "../tools";
import type { ToolContext } from "../tools/types";
import { truncate } from "../util";
import type { AgentMessage, AgentPart, ChatProvider, ResolvedMessage, ResolvedPart } from "./types";
import { ProviderError } from "./types";

const MAX_STEPS = 8;
const DOC_INLINE_CHARS = 60_000;

export interface AgentRunResult {
  text: string;
  turns: AgentMessage[];
  meta: MessageMeta;
}

/** Expand stored history (plus the new user message) into provider-ready messages. */
export async function resolveHistory(ctx: ToolContext, history: AgentMessage[], vision: boolean): Promise<ResolvedMessage[]> {
  // Only the two most recent messages with documents carry full text; only the latest image message carries pixels.
  const fileMsgIdx = history.map((m, i) => (m.parts.some((p) => p.type === "file_ref") ? i : -1)).filter((i) => i >= 0);
  const docInline = new Set(fileMsgIdx.slice(-2));
  const imgInline = fileMsgIdx.length ? fileMsgIdx[fileMsgIdx.length - 1] : -1;
  const recentCut = history.length - 8;

  const out: ResolvedMessage[] = [];
  for (let i = 0; i < history.length; i++) {
    const m = history[i];
    const parts: ResolvedPart[] = [];
    for (const p of m.parts) {
      if (p.type === "file_ref") {
        const f = await ctx.db.asUser(ctx.userId, (q) => getFile(q, ctx.userId, p.fileId));
        if (!f) {
          parts.push({ type: "text", text: `[Файл «${p.name}» был удалён]` });
          continue;
        }
        if (f.kind === "image") {
          if (vision && i === imgInline) {
            const data = await fs.readFile(f.path).catch(() => null);
            parts.push(data ? { type: "image", mime: f.mime, data: data.toString("base64") } : { type: "text", text: `[Изображение «${f.name}» недоступно]` });
          } else parts.push({ type: "text", text: `[Ранее приложенное изображение «${f.name}» (file_id=${f.id})]` });
          continue;
        }
        if (docInline.has(i)) {
          const body = f.text.length > DOC_INLINE_CHARS ? f.text.slice(0, DOC_INLINE_CHARS) + `\n… [документ длиннее — используй read_file с file_id=${f.id}]` : f.text;
          parts.push({ type: "text", text: `<document name="${f.name}" file_id="${f.id}" kind="${f.kind}"${f.pages ? ` pages="${f.pages}"` : ""}>\n${body || "(текст не найден — возможно, это скан)"}\n</document>` });
        } else parts.push({ type: "text", text: `[Документ «${f.name}», file_id=${f.id} — содержимое доступно через read_file]` });
      } else if (p.type === "tool_result") {
        parts.push({ ...p, content: i < recentCut ? truncate(p.content, 1500) : p.content });
      } else parts.push(p);
    }
    out.push({ role: m.role, parts });
  }
  // The conversation must start with a user turn.
  while (out.length && out[0].role !== "user") out.shift();
  return out;
}

export async function runAgent(opts: {
  ctx: ToolContext;
  provider: ChatProvider;
  system: string;
  context: string;
  history: AgentMessage[];
  assistantMessageId: string;
  emit: (e: ChatStreamEvent) => void;
  signal: AbortSignal;
}): Promise<AgentRunResult> {
  const { ctx, provider, emit } = opts;
  const messages = await resolveHistory(ctx, opts.history, provider.vision);
  const tools = toolSpecs();
  const turns: AgentMessage[] = [];
  const toolEvents: ToolEvent[] = [];
  const actions: ClientAction[] = [];
  const confirmations: PendingConfirmation[] = [];
  const sources: Source[] = [];
  let fullText = "";
  let error: string | undefined;

  const appendText = (delta: string) => {
    fullText += delta;
    emit({ type: "text", delta });
  };

  for (let step = 0; step < MAX_STEPS; step++) {
    emit({ type: "state", state: "thinking" });
    let stepText = "";
    let separatorSent = false;
    let end: Extract<import("./types").ProviderEvent, { type: "turn_end" }> | null = null;
    try {
      for await (const ev of provider.stream({ system: opts.system, context: opts.context, messages, tools, signal: opts.signal })) {
        if (ev.type === "text") {
          if (!separatorSent && fullText && !/\s$/.test(fullText)) {
            appendText("\n\n");
          }
          separatorSent = true;
          stepText += ev.delta;
          appendText(ev.delta);
        } else end = ev;
      }
    } catch (e) {
      if (opts.signal.aborted) {
        error = "aborted";
        break;
      }
      const pe = e instanceof ProviderError ? e : new ProviderError(String(e), true, "AI-сервис временно недоступен.");
      console.error("[agent] provider error:", pe.message);
      error = pe.userMessage;
      emit({ type: "error", message: pe.userMessage, retryable: pe.retryable });
      break;
    }
    if (!end) break;

    if (end.stopReason === "refusal") {
      if (!stepText) appendText("С этим запросом я помочь не могу.");
      turns.push({ role: "assistant", parts: [{ type: "text", text: stepText || "С этим запросом я помочь не могу." }] });
      break;
    }
    const assistantParts: AgentPart[] = [];
    if (end.text) assistantParts.push({ type: "text", text: end.text });
    if (end.stopReason === "max_tokens" && end.toolCalls.length) {
      // A truncated tool input could pass validation; never run it.
      if (assistantParts.length) turns.push({ role: "assistant", parts: assistantParts });
      appendText(fullText ? "\n\nОтвет получился слишком длинным — попробуй разбить запрос." : "Ответ получился слишком длинным — попробуй разбить запрос.");
      break;
    }
    if (!end.toolCalls.length) {
      if (assistantParts.length) turns.push({ role: "assistant", parts: assistantParts });
      break;
    }

    for (const c of end.toolCalls) assistantParts.push({ type: "tool_call", id: c.id, name: c.name, input: c.input });
    turns.push({ role: "assistant", parts: assistantParts });
    messages.push({ role: "assistant", parts: assistantParts as ResolvedPart[], native: end.native });

    emit({ type: "state", state: "executing" });
    const results: AgentPart[] = [];
    for (const call of end.toolCalls) {
      const running: ToolEvent = { id: call.id, name: call.name, label: getTool(call.name)?.label ?? "Выполняю", status: "running" };
      emit({ type: "tool", tool: { ...running } });
      const outcome = await executeTool(call.name, call.input, ctx, { messageId: opts.assistantMessageId });
      const r = outcome.result;
      const ev: ToolEvent = { ...running, status: outcome.kind === "confirm" ? "pending" : r.ok ? "success" : "error", summary: r.summary };
      if (call.name !== "confirm_pending_action" || r.ok) toolEvents.push(ev);
      emit({ type: "tool", tool: ev });
      if (outcome.kind === "confirm") {
        const c: PendingConfirmation = { id: outcome.pending.id, title: outcome.pending.title, details: outcome.pending.details, status: "pending" };
        confirmations.push(c);
        emit({ type: "confirm", confirmation: c });
      }
      for (const a of r.actions ?? []) {
        actions.push(a);
        emit({ type: "action", action: a });
      }
      if (r.sources?.length) {
        for (const s of r.sources) if (!sources.some((x) => x.url === s.url)) sources.push(s);
        emit({ type: "sources", sources: [...sources] });
      }
      if (r.invalidate?.length) emit({ type: "invalidate", keys: r.invalidate });
      if (r.profileChanged) emit({ type: "profile", profile: ctx.profile });
      results.push({ type: "tool_result", id: call.id, name: call.name, content: r.content, isError: !r.ok });
    }
    turns.push({ role: "user", parts: results });
    messages.push({ role: "user", parts: results as ResolvedPart[] });
    if (step === MAX_STEPS - 1) appendText(fullText ? "\n\nЯ остановился, чтобы не уйти в бесконечный цикл действий." : "Я остановился, чтобы не уйти в бесконечный цикл действий.");
  }

  if (!fullText.trim() && !error) {
    // The model only acted; give the user a spoken confirmation built from real results.
    const done = toolEvents.filter((t) => t.status === "success").map((t) => t.summary).filter(Boolean);
    const text = confirmations.length ? "Подтверди, пожалуйста, действие на карточке." : done.length ? done.join(". ") + "." : "Готово.";
    appendText(text);
    turns.push({ role: "assistant", parts: [{ type: "text", text }] });
  }

  return {
    text: fullText.trim(),
    turns,
    meta: {
      tools: toolEvents.length ? toolEvents : undefined,
      actions: actions.length ? actions : undefined,
      confirmations: confirmations.length ? confirmations : undefined,
      sources: sources.length ? sources : undefined,
      mode: "ai",
      error,
    },
  };
}
