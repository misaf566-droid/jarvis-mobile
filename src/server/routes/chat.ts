import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ChatStreamEvent, MessageMeta } from "../../shared/types";
import { runAgent } from "../ai/agent";
import { runBasic } from "../ai/basic";
import { contextBlock, stableSystemPrompt } from "../ai/prompt";
import type { AgentMessage, AgentPart } from "../ai/types";
import { capabilities, platformFrom, toolContext, type Deps } from "../deps";
import { requireUser } from "../http";
import * as conv from "../repos/conversations";
import { getFile, openPendingForConversation, type FileRecord } from "../repos/inbox";
import { listMemories } from "../repos/memory";
import { getProfile } from "../repos/users";
import { resolvePendingAction } from "../tools";
import { HttpError, id, nowIso, truncate } from "../util";

const chatBody = z.object({
  conversationId: z.string().max(64).nullable().optional(),
  text: z.string().max(8000).default(""),
  fileIds: z.array(z.string().max(64)).max(5).default([]),
  voice: z.boolean().default(false),
  platform: z.enum(["ios", "android", "other"]).optional(),
});

export function chatRoutes(app: FastifyInstance, d: Deps) {
  app.post("/api/chat", async (req, reply) => {
    const user = requireUser(req);
    d.limiter.check(`chat:${user.id}`, 30, 60_000);
    const body = chatBody.parse(req.body);
    if (!body.text.trim() && !body.fileIds.length) throw new HttpError(400, "Пустое сообщение", "empty");
    const turnStartedAt = nowIso();
    const profile = await d.db.asUser(user.id, (q) => getProfile(q, user.id));

    // Conversation + attachments (ownership is checked by user-scoped queries).
    let conversation = body.conversationId ? await d.db.asUser(user.id, (q) => conv.getConversation(q, user.id, body.conversationId!)) : null;
    const files: FileRecord[] = [];
    for (const fid of body.fileIds) {
      const f = await d.db.asUser(user.id, (q) => getFile(q, user.id, fid));
      if (!f) throw new HttpError(404, "Файл не найден", "file_not_found");
      files.push(f);
    }
    if (!conversation) conversation = await d.db.asUser(user.id, (q) => conv.createConversation(q, user.id, truncate(body.text.trim() || files[0]?.name || "Новый разговор", 60)));

    const userParts: AgentPart[] = [];
    if (body.text.trim()) userParts.push({ type: "text", text: body.text.trim() });
    for (const f of files) userParts.push({ type: "file_ref", fileId: f.id, name: f.name, kind: f.kind });
    const userMeta: MessageMeta = { attachments: files.map((f) => ({ id: f.id, name: f.name, kind: f.kind })), voice: body.voice || undefined };
    const userMsg = await d.db.asUser(user.id, (q) =>
      conv.addMessage(q, user.id, { conversationId: conversation!.id, role: "user", text: body.text.trim(), parts: [{ role: "user", parts: userParts }], meta: userMeta, createdAt: turnStartedAt }),
    );
    const assistantMessageId = id("msg_");

    // ---- Stream ----
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    let closed = false;
    const ctrl = new AbortController();
    res.on("close", () => {
      closed = true;
      ctrl.abort();
    });
    const emit = (e: ChatStreamEvent) => {
      if (!closed) res.write(`data: ${JSON.stringify(e)}\n\n`);
    };
    const ping = setInterval(() => !closed && res.write(": ping\n\n"), 15000);

    const platform = platformFrom(req.headers["user-agent"], body.platform);
    const mode = d.provider ? "ai" : "basic";
    const ctx = toolContext(d, { userId: user.id, profile, conversationId: conversation.id, platform, mode, turnStartedAt });
    emit({ type: "meta", conversationId: conversation.id, userMessageId: userMsg.id, assistantMessageId, mode });

    try {
      let result;
      if (d.provider) {
        const stored = await d.db.asUser(user.id, (q) => conv.historyForModel(q, user.id, conversation!.id, 30));
        const history: AgentMessage[] = stored.flatMap((s) => s.parts);
        const [memories, pending] = await d.db.asUser(user.id, async (q) => [
          profile.memory.enabled ? await listMemories(q, user.id, { limit: 200 }) : [],
          await openPendingForConversation(q, user.id, conversation!.id),
        ] as const);
        const caps = capabilities(d);
        result = await runAgent({
          ctx,
          provider: d.provider,
          system: stableSystemPrompt(),
          context: contextBlock({ profile: ctx.profile, memories, pending, platform, capabilities: { search: caps.search.available, vision: caps.ai.vision, push: caps.push.available }, voice: body.voice }),
          history,
          assistantMessageId,
          emit,
          signal: ctrl.signal,
        });
        if (result.meta.error && result.meta.error !== "aborted" && !result.text && !result.meta.tools) {
          // The AI provider is unreachable: still do what we can with the command interpreter.
          const basic = await runBasic({ ctx, text: body.text, attachments: files, assistantMessageId, emit, reason: "provider_error" });
          result = { ...basic, meta: { ...basic.meta, error: result.meta.error } };
        }
      } else {
        result = await runBasic({ ctx, text: body.text, attachments: files, assistantMessageId, emit, reason: "no_provider" });
      }
      const message = await d.db.asUser(user.id, (q) =>
        conv.addMessage(q, user.id, { id: assistantMessageId, conversationId: conversation!.id, role: "assistant", text: result.text, parts: result.turns, meta: result.meta }),
      );
      emit({ type: "done", message });
    } catch (e) {
      req.log.error({ err: (e as Error).message }, "chat failed");
      emit({ type: "error", message: "Что-то пошло не так. Попробуй ещё раз.", retryable: true });
    } finally {
      clearInterval(ping);
      if (!closed) res.end();
    }
  });

  app.post("/api/confirmations/:id", async (req) => {
    const user = requireUser(req);
    const { decision, platform: hint } = z.object({ decision: z.enum(["confirm", "cancel"]), platform: z.enum(["ios", "android", "other"]).optional() }).parse(req.body);
    const pendingId = (req.params as { id: string }).id;
    const profile = await d.db.asUser(user.id, (q) => getProfile(q, user.id));
    const pending = await d.db.asUser(user.id, async (q) => (await import("../repos/inbox")).getPending(q, user.id, pendingId));
    if (!pending) throw new HttpError(404, "Действие не найдено", "not_found");
    const ctx = toolContext(d, { userId: user.id, profile, conversationId: pending.conversationId, platform: platformFrom(req.headers["user-agent"], hint), mode: d.provider ? "ai" : "basic" });
    const result = await resolvePendingAction(ctx, pendingId, decision, "card");
    let message = null;
    if (pending.conversationId) {
      const text = result.ok ? (decision === "cancel" ? "Хорошо, отменил." : `Готово: ${result.summary}.`) : `Не получилось: ${result.summary}.`;
      message = await d.db.asUser(user.id, (q) =>
        conv.addMessage(q, user.id, {
          conversationId: pending.conversationId!,
          role: "assistant",
          text,
          parts: [{ role: "assistant", parts: [{ type: "text", text }] }],
          meta: { tools: [{ id: pendingId, name: pending.tool, label: pending.title, status: result.ok ? "success" : "error", summary: result.summary }] },
        }),
      );
    }
    return { ok: result.ok, summary: result.summary, message, invalidate: result.invalidate ?? [], actions: result.actions ?? [] };
  });

  app.get("/api/conversations", async (req) => {
    const user = requireUser(req);
    return d.db.asUser(user.id, (q) => conv.listConversations(q, user.id));
  });
  app.get("/api/conversations/:id/messages", async (req) => {
    const user = requireUser(req);
    const cid = (req.params as { id: string }).id;
    const c = await d.db.asUser(user.id, (q) => conv.getConversation(q, user.id, cid));
    if (!c) throw new HttpError(404, "Разговор не найден", "not_found");
    return { conversation: c, messages: await d.db.asUser(user.id, (q) => conv.listMessages(q, user.id, cid)) };
  });
  app.patch("/api/conversations/:id", async (req) => {
    const user = requireUser(req);
    const { title } = z.object({ title: z.string().trim().min(1).max(80) }).parse(req.body);
    await d.db.asUser(user.id, (q) => conv.renameConversation(q, user.id, (req.params as { id: string }).id, title));
    return { ok: true };
  });
  app.delete("/api/conversations/:id", async (req) => {
    const user = requireUser(req);
    return { ok: await d.db.asUser(user.id, (q) => conv.deleteConversation(q, user.id, (req.params as { id: string }).id)) };
  });
  app.delete("/api/conversations", async (req) => {
    const user = requireUser(req);
    return { deleted: await d.db.asUser(user.id, (q) => conv.deleteAllConversations(q, user.id)) };
  });
}
