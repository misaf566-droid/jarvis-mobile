import type { Queryable } from "../db";
import type { ChatMessage, Conversation, MessageMeta } from "../../shared/types";
import type { AgentMessage } from "../ai/types";
import { id, nowIso, parseJson, truncate } from "../util";

interface ConvRow {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  preview?: string | null;
}
interface MsgRow {
  id: string;
  conversation_id: string;
  role: string;
  text: string;
  parts: string;
  meta: string;
  created_at: string;
}

const mapConv = (r: ConvRow): Conversation => ({ id: r.id, title: r.title, createdAt: r.created_at, updatedAt: r.updated_at, preview: r.preview ?? undefined });
export const mapMessage = (r: MsgRow): ChatMessage => ({
  id: r.id,
  conversationId: r.conversation_id,
  role: r.role as ChatMessage["role"],
  text: r.text,
  meta: parseJson<MessageMeta>(r.meta, {}),
  createdAt: r.created_at,
});

export async function listConversations(q: Queryable, userId: string, limit = 50): Promise<Conversation[]> {
  const rows = await q.all<ConvRow>(
    `SELECT c.*, (SELECT m.text FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS preview
     FROM conversations c WHERE c.user_id = ? ORDER BY c.updated_at DESC LIMIT ?`,
    [userId, limit],
  );
  return rows.map((r) => ({ ...mapConv(r), preview: r.preview ? truncate(r.preview, 90) : undefined }));
}

export async function getConversation(q: Queryable, userId: string, conversationId: string): Promise<Conversation | null> {
  const r = await q.get<ConvRow>(`SELECT * FROM conversations WHERE id = ? AND user_id = ?`, [conversationId, userId]);
  return r ? mapConv(r) : null;
}

export async function createConversation(q: Queryable, userId: string, title: string): Promise<Conversation> {
  const now = nowIso();
  const cid = id("c_");
  await q.run(`INSERT INTO conversations (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`, [cid, userId, truncate(title || "Новый разговор", 80), now, now]);
  return { id: cid, title, createdAt: now, updatedAt: now };
}

export async function renameConversation(q: Queryable, userId: string, conversationId: string, title: string): Promise<void> {
  await q.run(`UPDATE conversations SET title = ? WHERE id = ? AND user_id = ?`, [truncate(title, 80), conversationId, userId]);
}

export async function deleteConversation(q: Queryable, userId: string, conversationId: string): Promise<boolean> {
  return (await q.run(`DELETE FROM conversations WHERE id = ? AND user_id = ?`, [conversationId, userId])).changes > 0;
}

export async function deleteAllConversations(q: Queryable, userId: string): Promise<number> {
  return (await q.run(`DELETE FROM conversations WHERE user_id = ?`, [userId])).changes;
}

export async function listMessages(q: Queryable, userId: string, conversationId: string, limit = 200): Promise<ChatMessage[]> {
  const rows = await q.all<MsgRow>(
    `SELECT * FROM (SELECT * FROM messages WHERE conversation_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT ?) x ORDER BY created_at ASC`,
    [conversationId, userId, limit],
  );
  return rows.map(mapMessage);
}

/** Stored structured history for the model: user parts and the assistant's full turn sequence. */
export async function historyForModel(q: Queryable, userId: string, conversationId: string, limit = 30): Promise<{ role: "user" | "assistant"; text: string; parts: AgentMessage[]; meta: MessageMeta }[]> {
  const rows = await q.all<MsgRow>(
    `SELECT * FROM (SELECT * FROM messages WHERE conversation_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT ?) x ORDER BY created_at ASC`,
    [conversationId, userId, limit],
  );
  return rows.map((r) => ({ role: r.role as "user" | "assistant", text: r.text, parts: parseJson<AgentMessage[]>(r.parts, []), meta: parseJson<MessageMeta>(r.meta, {}) }));
}

export async function addMessage(
  q: Queryable,
  userId: string,
  input: { id?: string; conversationId: string; role: "user" | "assistant"; text: string; parts: AgentMessage[]; meta: MessageMeta; createdAt?: string },
): Promise<ChatMessage> {
  const mid = input.id ?? id("msg_");
  const createdAt = input.createdAt ?? nowIso();
  await q.run(`INSERT INTO messages (id, user_id, conversation_id, role, text, parts, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [
    mid,
    userId,
    input.conversationId,
    input.role,
    input.text,
    JSON.stringify(input.parts),
    JSON.stringify(input.meta),
    createdAt,
  ]);
  await q.run(`UPDATE conversations SET updated_at = ? WHERE id = ? AND user_id = ?`, [createdAt, input.conversationId, userId]);
  return { id: mid, conversationId: input.conversationId, role: input.role, text: input.text, meta: input.meta, createdAt };
}

export async function updateMessageMeta(q: Queryable, userId: string, messageId: string, fn: (m: MessageMeta) => MessageMeta): Promise<void> {
  const r = await q.get<MsgRow>(`SELECT * FROM messages WHERE id = ? AND user_id = ?`, [messageId, userId]);
  if (!r) return;
  const next = fn(parseJson<MessageMeta>(r.meta, {}));
  await q.run(`UPDATE messages SET meta = ? WHERE id = ? AND user_id = ?`, [JSON.stringify(next), messageId, userId]);
}

export async function recentUserCommands(q: Queryable, userId: string, limit = 6): Promise<{ text: string; createdAt: string; conversationId: string }[]> {
  const rows = await q.all<MsgRow>(`SELECT * FROM messages WHERE user_id = ? AND role = 'user' ORDER BY created_at DESC LIMIT ?`, [userId, limit * 3]);
  const seen = new Set<string>();
  const out: { text: string; createdAt: string; conversationId: string }[] = [];
  for (const r of rows) {
    const key = r.text.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ text: truncate(r.text.trim(), 80), createdAt: r.created_at, conversationId: r.conversation_id });
    if (out.length >= limit) break;
  }
  return out;
}
