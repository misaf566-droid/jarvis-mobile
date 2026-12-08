// Projects and tasks.
import type { Queryable } from "../db";
import type { Priority, Project, ProjectEvent, ProjectStatus, Task, TaskStatus } from "../../shared/types";
import { id, nowIso } from "../util";

interface ProjectRow {
  id: string;
  title: string;
  description: string;
  status: string;
  priority: string;
  deadline: string | null;
  notes: string;
  created_at: string;
  updated_at: string;
  task_count?: number | string;
  done_count?: number | string;
}

const mapProject = (r: ProjectRow): Project => ({
  id: r.id,
  title: r.title,
  description: r.description,
  status: r.status as ProjectStatus,
  priority: r.priority as Priority,
  deadline: r.deadline,
  notes: r.notes,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  taskCount: r.task_count === undefined ? undefined : Number(r.task_count),
  doneCount: r.done_count === undefined ? undefined : Number(r.done_count),
});

const PROJECT_SELECT = `SELECT p.*,
  (SELECT CAST(COUNT(*) AS INTEGER) FROM tasks t WHERE t.project_id = p.id) AS task_count,
  (SELECT CAST(COUNT(*) AS INTEGER) FROM tasks t WHERE t.project_id = p.id AND t.status = 'done') AS done_count
  FROM projects p`;

export async function listProjects(q: Queryable, userId: string, opts: { status?: ProjectStatus; includeDone?: boolean } = {}): Promise<Project[]> {
  const where = ["p.user_id = ?"];
  const params: string[] = [userId];
  if (opts.status) {
    where.push("p.status = ?");
    params.push(opts.status);
  } else if (opts.includeDone === false) {
    where.push("p.status <> 'done'");
  }
  const rows = await q.all<ProjectRow>(`${PROJECT_SELECT} WHERE ${where.join(" AND ")} ORDER BY CASE p.status WHEN 'active' THEN 0 WHEN 'planned' THEN 1 WHEN 'paused' THEN 2 ELSE 3 END, p.updated_at DESC`, params);
  return rows.map(mapProject);
}

export async function getProject(q: Queryable, userId: string, projectId: string): Promise<Project | null> {
  const r = await q.get<ProjectRow>(`${PROJECT_SELECT} WHERE p.user_id = ? AND p.id = ?`, [userId, projectId]);
  return r ? mapProject(r) : null;
}

function normTitle(s: string): string {
  return s.toLowerCase().replace(/ё/g, "е").replace(/[«»"']/g, "").trim();
}

/** Find a project by id or (fuzzy) title. */
export async function findProject(q: Queryable, userId: string, ref: string): Promise<Project | null> {
  const byId = await getProject(q, userId, ref);
  if (byId) return byId;
  const all = await listProjects(q, userId);
  const n = normTitle(ref);
  return all.find((p) => normTitle(p.title) === n) ?? all.find((p) => normTitle(p.title).includes(n) || n.includes(normTitle(p.title))) ?? null;
}

async function logProject(q: Queryable, userId: string, projectId: string, type: string, detail: string) {
  await q.run(`INSERT INTO project_events (id, user_id, project_id, type, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)`, [id("pe_"), userId, projectId, type, detail, nowIso()]);
}

export async function createProject(
  q: Queryable,
  userId: string,
  input: { title: string; description?: string; status?: ProjectStatus; priority?: Priority; deadline?: string | null; notes?: string },
): Promise<Project> {
  const now = nowIso();
  const pid = id("p_");
  await q.run(
    `INSERT INTO projects (id, user_id, title, description, status, priority, deadline, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [pid, userId, input.title.trim(), input.description ?? "", input.status ?? "active", input.priority ?? "medium", input.deadline ?? null, input.notes ?? "", now, now],
  );
  await logProject(q, userId, pid, "created", `Проект создан: ${input.title.trim()}`);
  return (await getProject(q, userId, pid))!;
}

const PROJECT_FIELD_LABEL: Record<string, string> = {
  title: "название",
  description: "описание",
  status: "статус",
  priority: "приоритет",
  deadline: "дедлайн",
  notes: "заметки",
};

export async function updateProject(
  q: Queryable,
  userId: string,
  projectId: string,
  patch: Partial<Pick<Project, "title" | "description" | "status" | "priority" | "deadline" | "notes">>,
): Promise<Project | null> {
  const cur = await getProject(q, userId, projectId);
  if (!cur) return null;
  const next = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) } as Project;
  await q.run(`UPDATE projects SET title = ?, description = ?, status = ?, priority = ?, deadline = ?, notes = ?, updated_at = ? WHERE id = ? AND user_id = ?`, [
    next.title,
    next.description,
    next.status,
    next.priority,
    next.deadline,
    next.notes,
    nowIso(),
    projectId,
    userId,
  ]);
  const changed = Object.keys(patch).filter((k) => (patch as Record<string, unknown>)[k] !== undefined && (patch as Record<string, unknown>)[k] !== (cur as unknown as Record<string, unknown>)[k]);
  if (changed.length) await logProject(q, userId, projectId, "updated", `Изменено: ${changed.map((k) => PROJECT_FIELD_LABEL[k] ?? k).join(", ")}`);
  return getProject(q, userId, projectId);
}

export async function deleteProject(q: Queryable, userId: string, projectId: string, withTasks: boolean): Promise<boolean> {
  if (withTasks) await q.run(`DELETE FROM tasks WHERE project_id = ? AND user_id = ?`, [projectId, userId]);
  else await q.run(`UPDATE tasks SET project_id = NULL WHERE project_id = ? AND user_id = ?`, [projectId, userId]);
  return (await q.run(`DELETE FROM projects WHERE id = ? AND user_id = ?`, [projectId, userId])).changes > 0;
}

export async function projectEvents(q: Queryable, userId: string, projectId: string): Promise<ProjectEvent[]> {
  const rows = await q.all<{ id: string; project_id: string; type: string; detail: string; created_at: string }>(
    `SELECT * FROM project_events WHERE user_id = ? AND project_id = ? ORDER BY created_at DESC LIMIT 100`,
    [userId, projectId],
  );
  return rows.map((r) => ({ id: r.id, projectId: r.project_id, type: r.type, detail: r.detail, createdAt: r.created_at }));
}

// ---- Tasks ----------------------------------------------------------------

interface TaskRow {
  id: string;
  project_id: string | null;
  project_title?: string | null;
  title: string;
  description: string;
  status: string;
  priority: string;
  due_at: string | null;
  remind_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

const mapTask = (r: TaskRow): Task => ({
  id: r.id,
  projectId: r.project_id,
  projectTitle: r.project_title ?? null,
  title: r.title,
  description: r.description,
  status: r.status as TaskStatus,
  priority: r.priority as Priority,
  dueAt: r.due_at,
  remindAt: r.remind_at,
  completedAt: r.completed_at,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const TASK_SELECT = `SELECT t.*, p.title AS project_title FROM tasks t LEFT JOIN projects p ON p.id = t.project_id`;

export interface TaskFilter {
  status?: TaskStatus | "open";
  projectId?: string;
  dueBefore?: string;
  dueAfter?: string;
  search?: string;
  limit?: number;
}

export async function listTasks(q: Queryable, userId: string, f: TaskFilter = {}): Promise<Task[]> {
  const where = ["t.user_id = ?"];
  const params: (string | number)[] = [userId];
  if (f.status === "open") where.push("t.status <> 'done'");
  else if (f.status) {
    where.push("t.status = ?");
    params.push(f.status);
  }
  if (f.projectId) {
    where.push("t.project_id = ?");
    params.push(f.projectId);
  }
  if (f.dueBefore) {
    where.push("t.due_at IS NOT NULL AND t.due_at < ?");
    params.push(f.dueBefore);
  }
  if (f.dueAfter) {
    where.push("t.due_at IS NOT NULL AND t.due_at >= ?");
    params.push(f.dueAfter);
  }
  if (f.search) {
    where.push("lower(t.title) LIKE ?");
    params.push(`%${f.search.toLowerCase()}%`);
  }
  const rows = await q.all<TaskRow>(
    `${TASK_SELECT} WHERE ${where.join(" AND ")}
     ORDER BY CASE WHEN t.status = 'done' THEN 1 ELSE 0 END,
              CASE WHEN t.due_at IS NULL THEN 1 ELSE 0 END, t.due_at,
              CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
              t.created_at DESC
     LIMIT ?`,
    [...params, f.limit ?? 300],
  );
  return rows.map(mapTask);
}

export async function getTask(q: Queryable, userId: string, taskId: string): Promise<Task | null> {
  const r = await q.get<TaskRow>(`${TASK_SELECT} WHERE t.user_id = ? AND t.id = ?`, [userId, taskId]);
  return r ? mapTask(r) : null;
}

/** Find a task by id or by (fuzzy) title among tasks, preferring open ones. */
export async function findTask(q: Queryable, userId: string, ref: string): Promise<Task | null> {
  const byId = await getTask(q, userId, ref);
  if (byId) return byId;
  const all = await listTasks(q, userId, { limit: 500 });
  const n = normTitle(ref);
  const open = all.filter((t) => t.status !== "done");
  const exact = (list: Task[]) => list.find((t) => normTitle(t.title) === n);
  const partial = (list: Task[]) => list.find((t) => normTitle(t.title).includes(n) || (n.length > 4 && n.includes(normTitle(t.title))));
  return exact(open) ?? partial(open) ?? exact(all) ?? partial(all) ?? null;
}

export async function createTask(
  q: Queryable,
  userId: string,
  input: { title: string; description?: string; projectId?: string | null; priority?: Priority; status?: TaskStatus; dueAt?: string | null; remindAt?: string | null },
): Promise<Task> {
  const now = nowIso();
  const tid = id("t_");
  await q.run(
    `INSERT INTO tasks (id, user_id, project_id, title, description, status, priority, due_at, remind_at, reminded_at, completed_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
    [tid, userId, input.projectId ?? null, input.title.trim(), input.description ?? "", input.status ?? "todo", input.priority ?? "medium", input.dueAt ?? null, input.remindAt ?? null, now, now],
  );
  if (input.projectId) await logProject(q, userId, input.projectId, "task_added", `Добавлена задача: ${input.title.trim()}`);
  return (await getTask(q, userId, tid))!;
}

export async function updateTask(
  q: Queryable,
  userId: string,
  taskId: string,
  patch: Partial<Pick<Task, "title" | "description" | "status" | "priority" | "dueAt" | "remindAt" | "projectId">>,
): Promise<{ task: Task; completedNow: boolean } | null> {
  const cur = await getTask(q, userId, taskId);
  if (!cur) return null;
  const next: Task = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) };
  const completedNow = cur.status !== "done" && next.status === "done";
  const completedAt = next.status === "done" ? (cur.completedAt ?? nowIso()) : null;
  const remindChanged = patch.remindAt !== undefined && patch.remindAt !== cur.remindAt;
  await q.run(
    `UPDATE tasks SET title = ?, description = ?, status = ?, priority = ?, due_at = ?, remind_at = ?, project_id = ?, completed_at = ?, updated_at = ?${remindChanged ? ", reminded_at = NULL" : ""} WHERE id = ? AND user_id = ?`,
    [next.title, next.description, next.status, next.priority, next.dueAt, next.remindAt, next.projectId, completedAt, nowIso(), taskId, userId],
  );
  if (next.projectId && completedNow) await logProject(q, userId, next.projectId, "task_done", `Выполнена задача: ${next.title}`);
  return { task: (await getTask(q, userId, taskId))!, completedNow };
}

export async function deleteTask(q: Queryable, userId: string, taskId: string): Promise<boolean> {
  return (await q.run(`DELETE FROM tasks WHERE id = ? AND user_id = ?`, [taskId, userId])).changes > 0;
}

/** Tasks whose reminder time has arrived (all users) — used by the scheduler. */
export async function dueTaskReminders(q: Queryable, nowIsoStr: string): Promise<(Task & { userId: string })[]> {
  const rows = await q.all<TaskRow & { user_id: string }>(
    `${TASK_SELECT} WHERE t.remind_at IS NOT NULL AND t.remind_at <= ? AND t.reminded_at IS NULL AND t.status <> 'done' LIMIT 200`,
    [nowIsoStr],
  );
  return rows.map((r) => ({ ...mapTask(r), userId: r.user_id }));
}

export async function markReminded(q: Queryable, taskId: string): Promise<void> {
  await q.run(`UPDATE tasks SET reminded_at = ? WHERE id = ?`, [nowIso(), taskId]);
}
