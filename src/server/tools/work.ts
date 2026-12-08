// Tasks, projects and the daily overview.
import { z } from "zod";
import { PRIORITY_LABEL, PROJECT_STATUS_LABEL, TASK_STATUS_LABEL, type DailyOverview, type Project, type Task } from "../../shared/types";
import * as work from "../repos/work";
import { formatLocal } from "../util";
import { defineTool, fail, ok, type ToolContext } from "./types";
import { dayBounds, parseWhen } from "./when";
import { priority, projectStatus, taskStatus } from "../validation";
import { listAutomations } from "../repos/automations";
import { describeTrigger } from "../automations/schedule";

const whenField = z.string().max(80).describe("Date/time in the user's local time: ISO like 2026-12-09T15:00 or 2026-12-09, or natural language like 'завтра в 15:00'.");

export function taskLine(t: Task, tz: string, lang = "ru"): string {
  const bits = [`«${t.title}»`];
  if (t.dueAt) bits.push(`срок ${formatLocal(t.dueAt, tz, lang)}`);
  if (t.priority === "high" || t.priority === "urgent") bits.push(PRIORITY_LABEL[t.priority].toLowerCase() + " приоритет");
  if (t.projectTitle) bits.push(`проект «${t.projectTitle}»`);
  if (t.status === "in_progress") bits.push("в процессе");
  if (t.status === "done") bits.push("выполнена");
  return bits.join(", ");
}

function taskForModel(t: Task, tz: string) {
  return {
    id: t.id,
    title: t.title,
    status: t.status,
    priority: t.priority,
    due: t.dueAt ? formatLocal(t.dueAt, tz) : null,
    due_iso: t.dueAt,
    project: t.projectTitle ?? null,
    description: t.description || undefined,
  };
}

async function resolveProjectId(ctx: ToolContext, ref: string | undefined | null): Promise<{ id: string | null; error?: string; created?: boolean }> {
  if (!ref) return { id: null };
  const p = await ctx.db.asUser(ctx.userId, (q) => work.findProject(q, ctx.userId, ref));
  if (!p) return { id: null, error: `Проект «${ref}» не найден.` };
  return { id: p.id };
}

export async function dailyOverview(ctx: ToolContext, offsetDays: number): Promise<DailyOverview> {
  const tz = ctx.profile.timezone;
  const day = dayBounds(tz, offsetDays);
  const today = dayBounds(tz, 0);
  const week = dayBounds(tz, offsetDays + 7);
  return ctx.db.asUser(ctx.userId, async (q) => {
    const open = await work.listTasks(q, ctx.userId, { status: "open", limit: 500 });
    const projects = await work.listProjects(q, ctx.userId, { includeDone: false });
    return {
      date: day.date,
      overdue: open.filter((t) => t.dueAt && t.dueAt < today.start),
      today: open.filter((t) => t.dueAt && t.dueAt >= day.start && t.dueAt < day.end),
      upcoming: open.filter((t) => t.dueAt && t.dueAt >= day.end && t.dueAt < week.start).slice(0, 10),
      projectsDue: projects.filter((p) => p.deadline && p.deadline < week.start),
      activeProjects: projects.filter((p) => p.status === "active"),
    };
  });
}

export const workTools = [
  defineTool({
    name: "list_tasks",
    label: "Смотрю задачи",
    description:
      "List the user's tasks from the database. scope: today | tomorrow | overdue | week (next 7 days) | open (all not done) | done | all. Optional project (id or title) and search text.",
    schema: z.object({
      scope: z.enum(["today", "tomorrow", "overdue", "week", "open", "done", "all"]).default("open"),
      project: z.string().max(200).optional(),
      search: z.string().max(200).optional(),
    }),
    async run(input, ctx) {
      const tz = ctx.profile.timezone;
      const f: work.TaskFilter = { limit: 100 };
      const today = dayBounds(tz, 0);
      if (input.scope === "today") Object.assign(f, { status: "open", dueAfter: today.start, dueBefore: today.end });
      else if (input.scope === "tomorrow") Object.assign(f, { status: "open", dueAfter: dayBounds(tz, 1).start, dueBefore: dayBounds(tz, 1).end });
      else if (input.scope === "overdue") Object.assign(f, { status: "open", dueBefore: today.start });
      else if (input.scope === "week") Object.assign(f, { status: "open", dueAfter: today.start, dueBefore: dayBounds(tz, 7).start });
      else if (input.scope === "open") f.status = "open";
      else if (input.scope === "done") f.status = "done";
      if (input.project) {
        const pid = await resolveProjectId(ctx, input.project);
        if (pid.error) return fail(pid.error);
        f.projectId = pid.id ?? undefined;
      }
      if (input.search) f.search = input.search;
      const tasks = await ctx.db.asUser(ctx.userId, (q) => work.listTasks(q, ctx.userId, f));
      return ok(JSON.stringify({ scope: input.scope, count: tasks.length, tasks: tasks.map((t) => taskForModel(t, tz)) }), `Найдено задач: ${tasks.length}`);
    },
  }),
  defineTool({
    name: "create_task",
    label: "Создаю задачу",
    description: "Create a task. Use due for a deadline and remind_at for a push reminder. project accepts a project id or title.",
    schema: z.object({
      title: z.string().trim().min(1).max(200),
      description: z.string().max(2000).optional(),
      due: whenField.optional(),
      remind_at: whenField.optional(),
      priority: priority.optional(),
      project: z.string().max(200).optional(),
    }),
    async run(input, ctx) {
      const tz = ctx.profile.timezone;
      const pid = await resolveProjectId(ctx, input.project);
      if (pid.error) return fail(pid.error);
      const due = input.due ? parseWhen(input.due, tz, { dateOnlyEndOfDay: true }) : null;
      if (input.due && !due) return fail(`Не удалось понять дату «${input.due}».`);
      const remind = input.remind_at ? parseWhen(input.remind_at, tz) : null;
      if (input.remind_at && !remind) return fail(`Не удалось понять время напоминания «${input.remind_at}».`);
      const task = await ctx.db.asUser(ctx.userId, (q) =>
        work.createTask(q, ctx.userId, { title: input.title, description: input.description, projectId: pid.id, priority: input.priority, dueAt: due?.iso ?? null, remindAt: remind?.iso ?? null }),
      );
      const note = remind && !ctx.profile.notifications.push ? " Напоминание придёт в приложение; push-уведомления выключены в настройках." : "";
      return ok(JSON.stringify({ created: taskForModel(task, tz), reminder: remind ? formatLocal(remind.iso, tz) : null }) + note, `Создана задача ${taskLine(task, tz)}`, {
        invalidate: ["tasks", "projects", "overview"],
      });
    },
  }),
  defineTool({
    name: "update_task",
    label: "Обновляю задачу",
    description: "Update a task found by id or title: rename, change status (todo | in_progress | done), priority, due date, reminder, project or description. To mark a task completed set status=done.",
    schema: z.object({
      task: z.string().min(1).max(200).describe("Task id or title"),
      title: z.string().trim().min(1).max(200).optional(),
      description: z.string().max(2000).optional(),
      status: taskStatus.optional(),
      priority: priority.optional(),
      due: whenField.nullable().optional(),
      remind_at: whenField.nullable().optional(),
      project: z.string().max(200).nullable().optional(),
    }),
    async run(input, ctx) {
      const tz = ctx.profile.timezone;
      const task = await ctx.db.asUser(ctx.userId, (q) => work.findTask(q, ctx.userId, input.task));
      if (!task) return fail(`Задача «${input.task}» не найдена.`);
      const patch: Parameters<typeof work.updateTask>[3] = { title: input.title, description: input.description, status: input.status, priority: input.priority };
      if (input.due !== undefined) {
        const d = input.due === null ? null : parseWhen(input.due, tz, { dateOnlyEndOfDay: true });
        if (input.due && !d) return fail(`Не удалось понять дату «${input.due}».`);
        patch.dueAt = d?.iso ?? null;
      }
      if (input.remind_at !== undefined) {
        const r = input.remind_at === null ? null : parseWhen(input.remind_at, tz);
        if (input.remind_at && !r) return fail(`Не удалось понять время «${input.remind_at}».`);
        patch.remindAt = r?.iso ?? null;
      }
      if (input.project !== undefined) {
        const pid = await resolveProjectId(ctx, input.project);
        if (pid.error) return fail(pid.error);
        patch.projectId = pid.id;
      }
      const res = await ctx.db.asUser(ctx.userId, (q) => work.updateTask(q, ctx.userId, task.id, patch));
      if (!res) return fail("Задача не найдена.");
      if (res.completedNow) await ctx.services.onTaskCompleted(ctx.userId, res.task).catch(() => undefined);
      const summary = res.completedNow ? `Задача «${res.task.title}» выполнена` : `Обновлена задача ${taskLine(res.task, tz)}`;
      return ok(JSON.stringify({ updated: taskForModel(res.task, tz) }), summary, { invalidate: ["tasks", "projects", "overview"] });
    },
  }),
  defineTool({
    name: "delete_task",
    label: "Удаляю задачу",
    description: "Delete a task permanently (asks the user to confirm).",
    schema: z.object({ task: z.string().min(1).max(200).describe("Task id or title") }),
    async confirm(input, ctx) {
      if (!ctx.profile.agent.confirmDeletes) return null;
      const task = await ctx.db.asUser(ctx.userId, (q) => work.findTask(q, ctx.userId, input.task));
      return task ? { title: `Удалить задачу «${task.title}»?`, details: [taskLine(task, ctx.profile.timezone)] } : null;
    },
    async run(input, ctx) {
      const task = await ctx.db.asUser(ctx.userId, (q) => work.findTask(q, ctx.userId, input.task));
      if (!task) return fail(`Задача «${input.task}» не найдена.`);
      await ctx.db.asUser(ctx.userId, (q) => work.deleteTask(q, ctx.userId, task.id));
      return ok(`Deleted task "${task.title}".`, `Удалена задача «${task.title}»`, { invalidate: ["tasks", "projects", "overview"] });
    },
  }),
  defineTool({
    name: "list_projects",
    label: "Смотрю проекты",
    description: "List the user's projects with status, deadline and task progress.",
    schema: z.object({ status: projectStatus.optional(), include_done: z.boolean().default(false) }),
    async run(input, ctx) {
      const tz = ctx.profile.timezone;
      const projects = await ctx.db.asUser(ctx.userId, (q) => work.listProjects(q, ctx.userId, { status: input.status, includeDone: input.include_done }));
      return ok(
        JSON.stringify(
          projects.map((p) => ({ id: p.id, title: p.title, status: p.status, priority: p.priority, deadline: p.deadline ? formatLocal(p.deadline, tz) : null, tasks: p.taskCount, done: p.doneCount })),
        ),
        `Проектов: ${projects.length}`,
      );
    },
  }),
  defineTool({
    name: "get_project",
    label: "Открываю проект",
    description: "Get one project's details, its tasks and recent history.",
    schema: z.object({ project: z.string().min(1).max(200).describe("Project id or title") }),
    async run(input, ctx) {
      const tz = ctx.profile.timezone;
      const out = await ctx.db.asUser(ctx.userId, async (q) => {
        const p = await work.findProject(q, ctx.userId, input.project);
        if (!p) return null;
        return { p, tasks: await work.listTasks(q, ctx.userId, { projectId: p.id }), events: await work.projectEvents(q, ctx.userId, p.id) };
      });
      if (!out) return fail(`Проект «${input.project}» не найден.`);
      return ok(
        JSON.stringify({
          project: { ...out.p, deadline: out.p.deadline ? formatLocal(out.p.deadline, tz) : null },
          tasks: out.tasks.map((t) => taskForModel(t, tz)),
          history: out.events.slice(0, 10).map((e) => e.detail),
        }),
        `Проект «${out.p.title}»`,
      );
    },
  }),
  defineTool({
    name: "create_project",
    label: "Создаю проект",
    description:
      "Create a project, optionally with an initial task list (structure). If the user asked to create a project and did not provide tasks, you may propose a structure as tasks when appropriate.",
    schema: z.object({
      title: z.string().trim().min(1).max(200),
      description: z.string().max(4000).optional(),
      deadline: whenField.optional(),
      priority: priority.optional(),
      status: projectStatus.optional(),
      tasks: z
        .array(z.object({ title: z.string().trim().min(1).max(200), due: whenField.optional(), priority: priority.optional(), description: z.string().max(1000).optional() }))
        .max(30)
        .optional(),
    }),
    async run(input, ctx) {
      const tz = ctx.profile.timezone;
      const deadline = input.deadline ? parseWhen(input.deadline, tz, { dateOnlyEndOfDay: true }) : null;
      if (input.deadline && !deadline) return fail(`Не удалось понять дедлайн «${input.deadline}».`);
      const { project, tasks } = await ctx.db.asUser(ctx.userId, async (q) => {
        const project = await work.createProject(q, ctx.userId, { title: input.title, description: input.description, deadline: deadline?.iso ?? null, priority: input.priority, status: input.status });
        const tasks: Task[] = [];
        for (const t of input.tasks ?? []) {
          const due = t.due ? parseWhen(t.due, tz, { dateOnlyEndOfDay: true }) : null;
          tasks.push(await work.createTask(q, ctx.userId, { title: t.title, description: t.description, projectId: project.id, priority: t.priority, dueAt: due?.iso ?? null }));
        }
        return { project, tasks };
      });
      return ok(
        JSON.stringify({ project: { id: project.id, title: project.title, deadline: project.deadline ? formatLocal(project.deadline, tz) : null }, tasks: tasks.map((t) => t.title) }),
        `Создан проект «${project.title}»${tasks.length ? ` с задачами: ${tasks.length}` : ""}`,
        { invalidate: ["projects", "tasks", "overview"] },
      );
    },
  }),
  defineTool({
    name: "update_project",
    label: "Обновляю проект",
    description: "Update a project: title, description, status (planned | active | paused | done), priority, deadline, or append notes.",
    schema: z.object({
      project: z.string().min(1).max(200).describe("Project id or title"),
      title: z.string().trim().min(1).max(200).optional(),
      description: z.string().max(4000).optional(),
      status: projectStatus.optional(),
      priority: priority.optional(),
      deadline: whenField.nullable().optional(),
      append_note: z.string().max(2000).optional(),
    }),
    async run(input, ctx) {
      const tz = ctx.profile.timezone;
      const p = await ctx.db.asUser(ctx.userId, (q) => work.findProject(q, ctx.userId, input.project));
      if (!p) return fail(`Проект «${input.project}» не найден.`);
      let deadline: string | null | undefined;
      if (input.deadline !== undefined) {
        const d = input.deadline === null ? null : parseWhen(input.deadline, tz, { dateOnlyEndOfDay: true });
        if (input.deadline && !d) return fail(`Не удалось понять дедлайн «${input.deadline}».`);
        deadline = d?.iso ?? null;
      }
      const notes = input.append_note ? [p.notes, input.append_note].filter(Boolean).join("\n") : undefined;
      const up = await ctx.db.asUser(ctx.userId, (q) =>
        work.updateProject(q, ctx.userId, p.id, { title: input.title, description: input.description, status: input.status, priority: input.priority, deadline, notes }),
      );
      return ok(JSON.stringify({ updated: { id: up!.id, title: up!.title, status: up!.status } }), `Обновлён проект «${up!.title}»${input.status ? `: ${PROJECT_STATUS_LABEL[input.status]}` : ""}`, {
        invalidate: ["projects", "overview"],
      });
    },
  }),
  defineTool({
    name: "delete_project",
    label: "Удаляю проект",
    description: "Delete a project (asks the user to confirm). delete_tasks=true also deletes its tasks; otherwise tasks are kept without a project.",
    schema: z.object({ project: z.string().min(1).max(200), delete_tasks: z.boolean().default(false) }),
    async confirm(input, ctx) {
      if (!ctx.profile.agent.confirmDeletes) return null;
      const p = await ctx.db.asUser(ctx.userId, (q) => work.findProject(q, ctx.userId, input.project));
      return p
        ? { title: `Удалить проект «${p.title}»?`, details: [input.delete_tasks ? `Вместе с задачами (${p.taskCount ?? 0})` : "Задачи останутся без проекта"] }
        : null;
    },
    async run(input, ctx) {
      const p = await ctx.db.asUser(ctx.userId, (q) => work.findProject(q, ctx.userId, input.project));
      if (!p) return fail(`Проект «${input.project}» не найден.`);
      await ctx.db.asUser(ctx.userId, (q) => work.deleteProject(q, ctx.userId, p.id, input.delete_tasks));
      return ok(`Deleted project "${p.title}".`, `Удалён проект «${p.title}»`, { invalidate: ["projects", "tasks", "overview"] });
    },
  }),
  defineTool({
    name: "get_daily_overview",
    label: "Собираю сводку дня",
    description:
      "Everything relevant for a day: overdue tasks, tasks due that day, upcoming tasks, active projects, project deadlines and scheduled reminders. Use for 'что у меня сегодня', 'план на завтра', daily planning.",
    schema: z.object({ day: z.enum(["today", "tomorrow"]).default("today") }),
    async run(input, ctx) {
      const tz = ctx.profile.timezone;
      const ov = await dailyOverview(ctx, input.day === "today" ? 0 : 1);
      const automations = await ctx.db.asUser(ctx.userId, (q) => listAutomations(q, ctx.userId));
      const day = dayBounds(tz, input.day === "today" ? 0 : 1);
      const reminders = automations.filter((a) => a.enabled && a.nextRunAt && a.nextRunAt >= day.start && a.nextRunAt < day.end);
      const payload = {
        date: ov.date,
        overdue: ov.overdue.map((t) => taskForModel(t, tz)),
        due_that_day: ov.today.map((t) => taskForModel(t, tz)),
        upcoming_week: ov.upcoming.map((t) => taskForModel(t, tz)),
        active_projects: ov.activeProjects.map((p: Project) => ({ title: p.title, progress: `${p.doneCount ?? 0}/${p.taskCount ?? 0}`, deadline: p.deadline ? formatLocal(p.deadline, tz) : null })),
        project_deadlines_soon: ov.projectsDue.map((p) => ({ title: p.title, deadline: formatLocal(p.deadline, tz) })),
        scheduled: reminders.map((a) => ({ name: a.name, at: formatLocal(a.nextRunAt, tz), rule: describeTrigger(a.trigger, tz) })),
      };
      return ok(JSON.stringify(payload), `Сводка: ${ov.today.length} на ${input.day === "today" ? "сегодня" : "завтра"}, просрочено ${ov.overdue.length}`);
    },
  }),
];

export { TASK_STATUS_LABEL };
