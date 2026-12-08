import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { computeNextRun } from "../automations/schedule";
import { platformFrom, toolContext, type Deps } from "../deps";
import { requireUser } from "../http";
import * as autos from "../repos/automations";
import { recentUserCommands } from "../repos/conversations";
import * as inbox from "../repos/inbox";
import * as mem from "../repos/memory";
import { getProfile } from "../repos/users";
import * as work from "../repos/work";
import { normalizeTrigger } from "../tools/automation";
import { parseWhen } from "../tools/when";
import { dailyOverview } from "../tools/work";
import { HttpError } from "../util";
import { actionSchema, memoryCategory, priority, projectStatus, taskStatus, triggerSchema } from "../validation";

const p = (req: { params: unknown }) => (req.params as { id: string }).id;
const dateField = z.string().max(80).nullable().optional();

export function dataRoutes(app: FastifyInstance, d: Deps) {
  const as = <T>(userId: string, fn: Parameters<typeof d.db.asUser<T>>[1]) => d.db.asUser(userId, fn);
  const tzOf = async (userId: string) => (await as(userId, (q) => getProfile(q, userId))).timezone;
  const toUtc = (v: string | null | undefined, tz: string, endOfDay = false) => {
    if (v === undefined) return undefined;
    if (v === null || v === "") return null;
    const w = parseWhen(v, tz, { dateOnlyEndOfDay: endOfDay });
    if (!w) throw new HttpError(400, `Не удалось понять дату «${v}»`, "bad_date");
    return w.iso;
  };

  // ---- Home ----------------------------------------------------------------
  app.get("/api/home", async (req) => {
    const user = requireUser(req);
    const profile = await as(user.id, (q) => getProfile(q, user.id));
    const ctx = toolContext(d, { userId: user.id, profile, conversationId: null, platform: platformFrom(req.headers["user-agent"]), mode: "basic" });
    const [overview, recent, notif] = await Promise.all([
      dailyOverview(ctx, 0),
      as(user.id, (q) => recentUserCommands(q, user.id, 5)),
      as(user.id, (q) => inbox.listNotifications(q, user.id, 1)),
    ]);
    return { overview, recent, unread: notif.unread };
  });

  // ---- Memory ----------------------------------------------------------------
  app.get("/api/memory", async (req) => {
    const user = requireUser(req);
    const { q: search, category } = z.object({ q: z.string().max(200).optional(), category: memoryCategory.optional() }).parse(req.query);
    return as(user.id, (q) => mem.listMemories(q, user.id, { search, category }));
  });
  app.post("/api/memory", async (req) => {
    const user = requireUser(req);
    const body = z.object({ content: z.string().trim().min(2).max(600), category: memoryCategory }).parse(req.body);
    return (await as(user.id, (q) => mem.createMemory(q, user.id, { ...body, source: "user" }))).memory;
  });
  app.patch("/api/memory/:id", async (req) => {
    const user = requireUser(req);
    const body = z.object({ content: z.string().trim().min(2).max(600).optional(), category: memoryCategory.optional() }).parse(req.body);
    const m = await as(user.id, (q) => mem.updateMemory(q, user.id, p(req), body));
    if (!m) throw new HttpError(404, "Запись не найдена", "not_found");
    return m;
  });
  app.delete("/api/memory/:id", async (req) => {
    const user = requireUser(req);
    return { ok: await as(user.id, (q) => mem.deleteMemory(q, user.id, p(req))) };
  });
  app.delete("/api/memory", async (req) => {
    const user = requireUser(req);
    await as(user.id, (q) => q.run(`DELETE FROM memories WHERE user_id = ?`, [user.id]));
    return { ok: true };
  });

  // ---- Projects ----------------------------------------------------------------
  app.get("/api/projects", async (req) => {
    const user = requireUser(req);
    const { status, includeDone } = z.object({ status: projectStatus.optional(), includeDone: z.enum(["true", "false"]).optional() }).parse(req.query);
    return as(user.id, (q) => work.listProjects(q, user.id, { status, includeDone: includeDone !== "false" }));
  });
  app.post("/api/projects", async (req) => {
    const user = requireUser(req);
    const b = z.object({ title: z.string().trim().min(1).max(200), description: z.string().max(4000).optional(), status: projectStatus.optional(), priority: priority.optional(), deadline: dateField, notes: z.string().max(10000).optional() }).parse(req.body);
    const tz = await tzOf(user.id);
    return as(user.id, (q) => work.createProject(q, user.id, { ...b, deadline: toUtc(b.deadline, tz, true) ?? null }));
  });
  app.get("/api/projects/:id", async (req) => {
    const user = requireUser(req);
    const out = await as(user.id, async (q) => {
      const project = await work.getProject(q, user.id, p(req));
      if (!project) return null;
      return { project, tasks: await work.listTasks(q, user.id, { projectId: project.id }), events: await work.projectEvents(q, user.id, project.id) };
    });
    if (!out) throw new HttpError(404, "Проект не найден", "not_found");
    return out;
  });
  app.patch("/api/projects/:id", async (req) => {
    const user = requireUser(req);
    const b = z.object({ title: z.string().trim().min(1).max(200).optional(), description: z.string().max(4000).optional(), status: projectStatus.optional(), priority: priority.optional(), deadline: dateField, notes: z.string().max(10000).optional() }).parse(req.body);
    const tz = await tzOf(user.id);
    const up = await as(user.id, (q) => work.updateProject(q, user.id, p(req), { ...b, deadline: toUtc(b.deadline, tz, true) }));
    if (!up) throw new HttpError(404, "Проект не найден", "not_found");
    return up;
  });
  app.delete("/api/projects/:id", async (req) => {
    const user = requireUser(req);
    const { withTasks } = z.object({ withTasks: z.enum(["true", "false"]).optional() }).parse(req.query);
    return { ok: await as(user.id, (q) => work.deleteProject(q, user.id, p(req), withTasks === "true")) };
  });

  // ---- Tasks ----------------------------------------------------------------------
  app.get("/api/tasks", async (req) => {
    const user = requireUser(req);
    const { status, projectId, search } = z.object({ status: z.enum(["todo", "in_progress", "done", "open"]).optional(), projectId: z.string().max(64).optional(), search: z.string().max(200).optional() }).parse(req.query);
    return as(user.id, (q) => work.listTasks(q, user.id, { status, projectId, search, limit: 500 }));
  });
  const taskBody = z.object({
    title: z.string().trim().min(1).max(200),
    description: z.string().max(4000).optional(),
    projectId: z.string().max(64).nullable().optional(),
    priority: priority.optional(),
    status: taskStatus.optional(),
    dueAt: dateField,
    remindAt: dateField,
  });
  app.post("/api/tasks", async (req) => {
    const user = requireUser(req);
    const b = taskBody.parse(req.body);
    const tz = await tzOf(user.id);
    if (b.projectId && !(await as(user.id, (q) => work.getProject(q, user.id, b.projectId!)))) throw new HttpError(404, "Проект не найден", "not_found");
    return as(user.id, (q) => work.createTask(q, user.id, { ...b, dueAt: toUtc(b.dueAt, tz, true) ?? null, remindAt: toUtc(b.remindAt, tz) ?? null }));
  });
  app.patch("/api/tasks/:id", async (req) => {
    const user = requireUser(req);
    const b = taskBody.partial().parse(req.body);
    const tz = await tzOf(user.id);
    if (b.projectId && !(await as(user.id, (q) => work.getProject(q, user.id, b.projectId!)))) throw new HttpError(404, "Проект не найден", "not_found");
    const res = await as(user.id, (q) => work.updateTask(q, user.id, p(req), { ...b, dueAt: toUtc(b.dueAt, tz, true), remindAt: toUtc(b.remindAt, tz) }));
    if (!res) throw new HttpError(404, "Задача не найдена", "not_found");
    if (res.completedNow) await d.scheduler.onTaskCompleted(user.id, res.task).catch(() => undefined);
    return res.task;
  });
  app.delete("/api/tasks/:id", async (req) => {
    const user = requireUser(req);
    return { ok: await as(user.id, (q) => work.deleteTask(q, user.id, p(req))) };
  });

  // ---- Automations ----------------------------------------------------------------------
  app.get("/api/automations", async (req) => {
    const user = requireUser(req);
    return as(user.id, (q) => autos.listAutomations(q, user.id));
  });
  app.post("/api/automations", async (req) => {
    const user = requireUser(req);
    const b = z.object({ name: z.string().trim().min(1).max(120), trigger: triggerSchema, action: actionSchema, enabled: z.boolean().optional() }).parse(req.body);
    const tz = await tzOf(user.id);
    const trigger = normalizeTrigger(b.trigger, tz);
    const nextRunAt = computeNextRun(trigger, tz);
    if (trigger.type === "once" && !nextRunAt) throw new HttpError(400, "Время уже прошло", "past");
    return as(user.id, (q) => autos.createAutomation(q, user.id, { ...b, trigger, nextRunAt }));
  });
  app.patch("/api/automations/:id", async (req) => {
    const user = requireUser(req);
    const b = z.object({ name: z.string().trim().min(1).max(120).optional(), trigger: triggerSchema.optional(), action: actionSchema.optional(), enabled: z.boolean().optional() }).parse(req.body);
    const tz = await tzOf(user.id);
    const cur = await as(user.id, (q) => autos.getAutomation(q, user.id, p(req)));
    if (!cur) throw new HttpError(404, "Автоматизация не найдена", "not_found");
    const trigger = b.trigger ? normalizeTrigger(b.trigger, tz) : cur.trigger;
    const nextRunAt = b.trigger || b.enabled === true ? computeNextRun(trigger, tz) : undefined;
    return as(user.id, (q) => autos.updateAutomation(q, user.id, cur.id, { ...b, trigger, nextRunAt }));
  });
  app.delete("/api/automations/:id", async (req) => {
    const user = requireUser(req);
    return { ok: await as(user.id, (q) => autos.deleteAutomation(q, user.id, p(req))) };
  });
  app.get("/api/automations/:id/runs", async (req) => {
    const user = requireUser(req);
    return as(user.id, (q) => autos.listRuns(q, user.id, p(req)));
  });
  app.post("/api/automations/:id/run", async (req) => {
    const user = requireUser(req);
    d.limiter.check(`autorun:${user.id}`, 10, 60_000);
    return d.scheduler.runNow(user.id, p(req));
  });

  // ---- Notifications & push ---------------------------------------------------------------------
  app.get("/api/notifications", async (req) => {
    const user = requireUser(req);
    return as(user.id, (q) => inbox.listNotifications(q, user.id));
  });
  app.post("/api/notifications/read", async (req) => {
    const user = requireUser(req);
    await as(user.id, (q) => inbox.markNotificationsRead(q, user.id));
    return { ok: true };
  });
  app.delete("/api/notifications", async (req) => {
    const user = requireUser(req);
    await as(user.id, (q) => inbox.clearNotifications(q, user.id));
    return { ok: true };
  });
  app.post("/api/push/subscribe", async (req) => {
    const user = requireUser(req);
    const b = z.object({ endpoint: z.string().url().max(1000), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }) }).parse(req.body);
    if (!/^https:\/\//.test(b.endpoint)) throw new HttpError(400, "Некорректная подписка", "bad_subscription");
    await as(user.id, (q) => inbox.savePushSubscription(q, user.id, { endpoint: b.endpoint, p256dh: b.keys.p256dh, auth: b.keys.auth, userAgent: req.headers["user-agent"] }));
    return { ok: true };
  });
  app.post("/api/push/unsubscribe", async (req) => {
    const user = requireUser(req);
    const b = z.object({ endpoint: z.string().max(1000) }).parse(req.body);
    await as(user.id, (q) => inbox.deletePushSubscription(q, user.id, b.endpoint));
    return { ok: true };
  });
  app.post("/api/push/test", async (req) => {
    const user = requireUser(req);
    d.limiter.check(`pushtest:${user.id}`, 5, 60_000);
    const r = await d.notifier.notify(user.id, { title: "Проверка уведомлений", body: "Если вы это видите — push работает.", url: "/settings", source: "test" });
    return r;
  });

  // ---- Web search (direct, for the Search screen) ---------------------------------
  app.get("/api/search", async (req) => {
    const user = requireUser(req);
    if (!d.search) throw new HttpError(501, "Веб-поиск не настроен", "search_unavailable");
    d.limiter.check(`search:${user.id}`, 20, 60_000);
    const b = z.object({ q: z.string().trim().min(1).max(300), type: z.enum(["general", "news"]).default("general"), freshness: z.enum(["day", "week", "month", "any"]).default("any") }).parse(req.query);
    const profile = await as(user.id, (q) => getProfile(q, user.id));
    try {
      const results = await d.search.search(b.q, { maxResults: 8, type: b.type, freshness: b.freshness, language: profile.language });
      return { provider: d.search.id, results };
    } catch (e) {
      req.log.warn({ err: String((e as Error).message).slice(0, 200) }, "search failed");
      throw new HttpError(502, "Поиск сейчас недоступен. Попробуйте позже.", "search_failed");
    }
  });

  // ---- Activity log -------------------------------------------------------------------------------
  app.get("/api/actions", async (req) => {
    const user = requireUser(req);
    return as(user.id, (q) => inbox.listActions(q, user.id, 200));
  });
}
