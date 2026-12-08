// In-app notifications, push subscriptions, action log, pending confirmations, files.
import type { Queryable } from "../db";
import type { ActionLogEntry, AppNotification, FileKind, PendingConfirmation, StoredFile } from "../../shared/types";
import { id, nowIso, parseJson } from "../util";

// ---- Notifications ----------------------------------------------------------

interface NotifRow {
  id: string;
  title: string;
  body: string;
  url: string | null;
  source: string;
  read_at: string | null;
  created_at: string;
}
const mapNotif = (r: NotifRow): AppNotification => ({ id: r.id, title: r.title, body: r.body, url: r.url, source: r.source, readAt: r.read_at, createdAt: r.created_at });

export async function addNotification(q: Queryable, userId: string, n: { title: string; body: string; url?: string | null; source: string }): Promise<AppNotification> {
  const row: NotifRow = { id: id("n_"), title: n.title, body: n.body, url: n.url ?? null, source: n.source, read_at: null, created_at: nowIso() };
  await q.run(`INSERT INTO notifications (id, user_id, title, body, url, source, read_at, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`, [
    row.id,
    userId,
    row.title,
    row.body,
    row.url,
    row.source,
    row.created_at,
  ]);
  return mapNotif(row);
}

export async function listNotifications(q: Queryable, userId: string, limit = 50): Promise<{ items: AppNotification[]; unread: number }> {
  const rows = await q.all<NotifRow>(`SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`, [userId, limit]);
  const c = await q.get<{ n: number | string }>(`SELECT CAST(COUNT(*) AS INTEGER) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL`, [userId]);
  return { items: rows.map(mapNotif), unread: Number(c?.n ?? 0) };
}

export async function markNotificationsRead(q: Queryable, userId: string): Promise<void> {
  await q.run(`UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL`, [nowIso(), userId]);
}

export async function clearNotifications(q: Queryable, userId: string): Promise<void> {
  await q.run(`DELETE FROM notifications WHERE user_id = ?`, [userId]);
}

// ---- Push subscriptions -------------------------------------------------------

export interface PushSub {
  id: string;
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export async function savePushSubscription(q: Queryable, userId: string, sub: { endpoint: string; p256dh: string; auth: string; userAgent?: string }): Promise<void> {
  await q.run(`DELETE FROM push_subscriptions WHERE endpoint = ?`, [sub.endpoint]);
  await q.run(`INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`, [
    id("ps_"),
    userId,
    sub.endpoint,
    sub.p256dh,
    sub.auth,
    (sub.userAgent ?? "").slice(0, 200),
    nowIso(),
  ]);
}

export async function listPushSubscriptions(q: Queryable, userId: string): Promise<PushSub[]> {
  const rows = await q.all<{ id: string; user_id: string; endpoint: string; p256dh: string; auth: string }>(`SELECT * FROM push_subscriptions WHERE user_id = ?`, [userId]);
  return rows.map((r) => ({ id: r.id, userId: r.user_id, endpoint: r.endpoint, p256dh: r.p256dh, auth: r.auth }));
}

export async function deletePushSubscription(q: Queryable, userId: string, endpoint: string): Promise<void> {
  await q.run(`DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?`, [endpoint, userId]);
}

// ---- Action log ----------------------------------------------------------------

export async function logAction(q: Queryable, userId: string, e: { tool: string; label: string; input: unknown; status: ActionLogEntry["status"]; summary: string }): Promise<void> {
  await q.run(`INSERT INTO action_log (id, user_id, tool, label, input, status, summary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [
    id("al_"),
    userId,
    e.tool,
    e.label,
    JSON.stringify(e.input ?? {}).slice(0, 4000),
    e.status,
    e.summary.slice(0, 500),
    nowIso(),
  ]);
}

export async function listActions(q: Queryable, userId: string, limit = 100): Promise<ActionLogEntry[]> {
  const rows = await q.all<{ id: string; tool: string; label: string; status: string; summary: string; created_at: string }>(
    `SELECT id, tool, label, status, summary, created_at FROM action_log WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`,
    [userId, limit],
  );
  return rows.map((r) => ({ id: r.id, tool: r.tool, label: r.label, status: r.status as ActionLogEntry["status"], summary: r.summary, createdAt: r.created_at }));
}

// ---- Pending confirmations --------------------------------------------------------

export interface PendingAction {
  id: string;
  userId: string;
  conversationId: string | null;
  messageId: string | null;
  tool: string;
  input: unknown;
  title: string;
  details: string[];
  status: PendingConfirmation["status"];
  createdAt: string;
  expiresAt: string;
}

interface PendingRow {
  id: string;
  user_id: string;
  conversation_id: string | null;
  message_id: string | null;
  tool: string;
  input: string;
  title: string;
  details: string;
  status: string;
  created_at: string;
  expires_at: string;
}

const mapPending = (r: PendingRow): PendingAction => ({
  id: r.id,
  userId: r.user_id,
  conversationId: r.conversation_id,
  messageId: r.message_id,
  tool: r.tool,
  input: parseJson(r.input, {}),
  title: r.title,
  details: parseJson<string[]>(r.details, []),
  status: r.status as PendingAction["status"],
  createdAt: r.created_at,
  expiresAt: r.expires_at,
});

export async function createPending(
  q: Queryable,
  userId: string,
  p: { conversationId: string | null; messageId: string | null; tool: string; input: unknown; title: string; details: string[] },
): Promise<PendingAction> {
  const row: PendingRow = {
    id: id("pa_"),
    user_id: userId,
    conversation_id: p.conversationId,
    message_id: p.messageId,
    tool: p.tool,
    input: JSON.stringify(p.input),
    title: p.title,
    details: JSON.stringify(p.details),
    status: "pending",
    created_at: nowIso(),
    expires_at: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
  };
  await q.run(
    `INSERT INTO pending_actions (id, user_id, conversation_id, message_id, tool, input, title, details, status, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [row.id, row.user_id, row.conversation_id, row.message_id, row.tool, row.input, row.title, row.details, row.status, row.created_at, row.expires_at],
  );
  return mapPending(row);
}

export async function getPending(q: Queryable, userId: string, pendingId: string): Promise<PendingAction | null> {
  const r = await q.get<PendingRow>(`SELECT * FROM pending_actions WHERE id = ? AND user_id = ?`, [pendingId, userId]);
  return r ? mapPending(r) : null;
}

export async function openPendingForConversation(q: Queryable, userId: string, conversationId: string): Promise<PendingAction[]> {
  const rows = await q.all<PendingRow>(`SELECT * FROM pending_actions WHERE user_id = ? AND conversation_id = ? AND status = 'pending' AND expires_at > ? ORDER BY created_at`, [
    userId,
    conversationId,
    nowIso(),
  ]);
  return rows.map(mapPending);
}

/** Atomically move a pending action out of the `pending` state. Returns false if it was already resolved. */
export async function resolvePending(q: Queryable, userId: string, pendingId: string, status: PendingAction["status"]): Promise<boolean> {
  return (await q.run(`UPDATE pending_actions SET status = ? WHERE id = ? AND user_id = ? AND status = 'pending'`, [status, pendingId, userId])).changes > 0;
}

// ---- Files ------------------------------------------------------------------------

interface FileRow {
  id: string;
  name: string;
  mime: string;
  size: number;
  kind: string;
  path: string;
  text: string;
  meta: string;
  created_at: string;
}

export interface FileRecord extends StoredFile {
  path: string;
  text: string;
}

const mapFile = (r: FileRow): FileRecord => {
  const meta = parseJson<{ pages?: number }>(r.meta, {});
  return {
    id: r.id,
    name: r.name,
    mime: r.mime,
    size: Number(r.size),
    kind: r.kind as FileKind,
    pages: meta.pages,
    chars: r.text.length,
    createdAt: r.created_at,
    path: r.path,
    text: r.text,
  };
};

export function publicFile(f: FileRecord): StoredFile {
  const { path: _p, text: _t, ...rest } = f;
  return rest;
}

export async function addFile(q: Queryable, userId: string, f: { id: string; name: string; mime: string; size: number; kind: FileKind; path: string; text: string; meta: Record<string, unknown> }): Promise<FileRecord> {
  const createdAt = nowIso();
  await q.run(`INSERT INTO files (id, user_id, name, mime, size, kind, path, text, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
    f.id,
    userId,
    f.name,
    f.mime,
    f.size,
    f.kind,
    f.path,
    f.text,
    JSON.stringify(f.meta),
    createdAt,
  ]);
  return mapFile({ ...f, meta: JSON.stringify(f.meta), created_at: createdAt });
}

export async function getFile(q: Queryable, userId: string, fileId: string): Promise<FileRecord | null> {
  const r = await q.get<FileRow>(`SELECT * FROM files WHERE id = ? AND user_id = ?`, [fileId, userId]);
  return r ? mapFile(r) : null;
}

export async function listFiles(q: Queryable, userId: string): Promise<FileRecord[]> {
  const rows = await q.all<FileRow>(`SELECT * FROM files WHERE user_id = ? ORDER BY created_at DESC LIMIT 200`, [userId]);
  return rows.map(mapFile);
}

export async function deleteFileRow(q: Queryable, userId: string, fileId: string): Promise<boolean> {
  return (await q.run(`DELETE FROM files WHERE id = ? AND user_id = ?`, [fileId, userId])).changes > 0;
}

export async function setPendingStatus(q: Queryable, userId: string, pendingId: string, status: PendingAction["status"]): Promise<void> {
  await q.run(`UPDATE pending_actions SET status = ? WHERE id = ? AND user_id = ?`, [status, pendingId, userId]);
}
