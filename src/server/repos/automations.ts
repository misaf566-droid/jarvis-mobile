import type { Queryable } from "../db";
import type { Automation, AutomationAction, AutomationRun, AutomationTrigger } from "../../shared/types";
import { id, nowIso, parseJson } from "../util";

interface Row {
  id: string;
  user_id: string;
  name: string;
  trigger_def: string;
  action_def: string;
  enabled: number;
  next_run_at: string | null;
  last_run_at: string | null;
  last_status: string | null;
  fail_count: number;
  created_at: string;
  updated_at: string;
}

const map = (r: Row): Automation & { userId: string } => ({
  id: r.id,
  userId: r.user_id,
  name: r.name,
  trigger: parseJson<AutomationTrigger>(r.trigger_def, { type: "interval", minutes: 60 }),
  action: parseJson<AutomationAction>(r.action_def, { type: "notify", title: r.name, body: "" }),
  enabled: Number(r.enabled) === 1,
  nextRunAt: r.next_run_at,
  lastRunAt: r.last_run_at,
  lastStatus: (r.last_status as Automation["lastStatus"]) ?? null,
  failCount: Number(r.fail_count),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

function strip(a: Automation & { userId: string }): Automation {
  const { userId: _u, ...rest } = a;
  return rest;
}

export async function listAutomations(q: Queryable, userId: string): Promise<Automation[]> {
  const rows = await q.all<Row>(`SELECT * FROM automations WHERE user_id = ? ORDER BY created_at DESC`, [userId]);
  return rows.map((r) => strip(map(r)));
}

export async function getAutomation(q: Queryable, userId: string, automationId: string): Promise<Automation | null> {
  const r = await q.get<Row>(`SELECT * FROM automations WHERE id = ? AND user_id = ?`, [automationId, userId]);
  return r ? strip(map(r)) : null;
}

export async function createAutomation(
  q: Queryable,
  userId: string,
  input: { name: string; trigger: AutomationTrigger; action: AutomationAction; nextRunAt: string | null; enabled?: boolean },
): Promise<Automation> {
  const now = nowIso();
  const aid = id("a_");
  await q.run(
    `INSERT INTO automations (id, user_id, name, trigger_def, action_def, enabled, next_run_at, last_run_at, last_status, fail_count, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, 0, ?, ?)`,
    [aid, userId, input.name.trim(), JSON.stringify(input.trigger), JSON.stringify(input.action), input.enabled === false ? 0 : 1, input.nextRunAt, now, now],
  );
  return (await getAutomation(q, userId, aid))!;
}

export async function updateAutomation(
  q: Queryable,
  userId: string,
  automationId: string,
  patch: { name?: string; trigger?: AutomationTrigger; action?: AutomationAction; enabled?: boolean; nextRunAt?: string | null },
): Promise<Automation | null> {
  const cur = await getAutomation(q, userId, automationId);
  if (!cur) return null;
  const next = {
    name: patch.name ?? cur.name,
    trigger: patch.trigger ?? cur.trigger,
    action: patch.action ?? cur.action,
    enabled: patch.enabled ?? cur.enabled,
    nextRunAt: patch.nextRunAt !== undefined ? patch.nextRunAt : cur.nextRunAt,
  };
  await q.run(
    `UPDATE automations SET name = ?, trigger_def = ?, action_def = ?, enabled = ?, next_run_at = ?, fail_count = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
    [next.name, JSON.stringify(next.trigger), JSON.stringify(next.action), next.enabled ? 1 : 0, next.nextRunAt, patch.enabled ? 0 : cur.failCount, nowIso(), automationId, userId],
  );
  return getAutomation(q, userId, automationId);
}

export async function deleteAutomation(q: Queryable, userId: string, automationId: string): Promise<boolean> {
  return (await q.run(`DELETE FROM automations WHERE id = ? AND user_id = ?`, [automationId, userId])).changes > 0;
}

export async function dueAutomations(q: Queryable, now: string): Promise<(Automation & { userId: string })[]> {
  const rows = await q.all<Row>(`SELECT * FROM automations WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ? ORDER BY next_run_at LIMIT 100`, [now]);
  return rows.map(map);
}

export async function eventAutomations(q: Queryable, userId: string, type: AutomationTrigger["type"]): Promise<(Automation & { userId: string })[]> {
  const rows = await q.all<Row>(`SELECT * FROM automations WHERE user_id = ? AND enabled = 1`, [userId]);
  return rows.map(map).filter((a) => a.trigger.type === type);
}

export async function recordRunState(
  q: Queryable,
  automationId: string,
  s: { lastRunAt: string; lastStatus: "success" | "error"; nextRunAt: string | null; failCount: number; enabled: boolean },
): Promise<void> {
  await q.run(`UPDATE automations SET last_run_at = ?, last_status = ?, next_run_at = ?, fail_count = ?, enabled = ?, updated_at = ? WHERE id = ?`, [
    s.lastRunAt,
    s.lastStatus,
    s.nextRunAt,
    s.failCount,
    s.enabled ? 1 : 0,
    nowIso(),
    automationId,
  ]);
}

export async function addRun(q: Queryable, userId: string, run: Omit<AutomationRun, "id">): Promise<void> {
  await q.run(`INSERT INTO automation_runs (id, user_id, automation_id, started_at, finished_at, status, detail, attempt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [
    id("ar_"),
    userId,
    run.automationId,
    run.startedAt,
    run.finishedAt,
    run.status,
    run.detail.slice(0, 1000),
    run.attempt,
  ]);
}

export async function listRuns(q: Queryable, userId: string, automationId: string, limit = 30): Promise<AutomationRun[]> {
  const rows = await q.all<{ id: string; automation_id: string; started_at: string; finished_at: string | null; status: string; detail: string; attempt: number }>(
    `SELECT * FROM automation_runs WHERE user_id = ? AND automation_id = ? ORDER BY started_at DESC LIMIT ?`,
    [userId, automationId, limit],
  );
  return rows.map((r) => ({
    id: r.id,
    automationId: r.automation_id,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
    status: r.status as AutomationRun["status"],
    detail: r.detail,
    attempt: Number(r.attempt),
  }));
}
