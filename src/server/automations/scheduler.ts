// Server-side scheduler: fires time-based automations, task reminders and
// event-driven automations, with retries and a run history.
import type { Automation, Task } from "../../shared/types";
import type { Db } from "../db";
import * as autos from "../repos/automations";
import { getProfile } from "../repos/users";
import { createTask, dueTaskReminders, listTasks, markReminded } from "../repos/work";
import type { Notifier } from "../services/push";
import type { ToolContext } from "../tools/types";
import { dailyOverview, taskLine } from "../tools/work";
import { formatLocal, nowIso, redact } from "../util";
import { computeNextRun } from "./schedule";

const MAX_ATTEMPTS = 3;

export interface Scheduler {
  tick(now?: Date): Promise<void>;
  onTaskCompleted(userId: string, task: Task): Promise<void>;
  runNow(userId: string, automationId: string): Promise<{ ok: boolean; detail: string }>;
  start(intervalMs?: number): void;
  stop(): void;
}

export function createScheduler(deps: { db: Db; notifier: Notifier }): Scheduler {
  const { db, notifier } = deps;
  let timer: NodeJS.Timeout | null = null;
  let running = false;

  async function perform(a: Automation & { userId: string }, extra?: { task?: Task }): Promise<{ ok: boolean; detail: string; transient: boolean }> {
    const profile = await db.asUser(a.userId, (q) => getProfile(q, a.userId));
    const tz = profile.timezone;
    switch (a.action.type) {
      case "notify": {
        const body = extra?.task ? `${a.action.body}${a.action.body ? " " : ""}«${extra.task.title}»`.trim() : a.action.body;
        const r = await notifier.notify(a.userId, { title: a.action.title, body, url: a.action.url ?? "/", source: `automation:${a.id}`, tag: a.id });
        if (r.transientError && r.pushed === 0) return { ok: false, detail: `Push не доставлен: ${r.transientError}. Уведомление сохранено во входящих.`, transient: true };
        return { ok: true, detail: r.pushed ? `Отправлено на устройств: ${r.pushed}` : "Сохранено во входящих (push не подключён)", transient: false };
      }
      case "briefing": {
        const ctx = { db, userId: a.userId, profile } as unknown as ToolContext;
        const ov = await dailyOverview(ctx, a.action.scope === "today" ? 0 : 1);
        const items = [...ov.overdue, ...ov.today];
        const when = a.action.scope === "today" ? "сегодня" : "завтра";
        const body = items.length
          ? `${items.length} ${plural(items.length, "задача", "задачи", "задач")} на ${when}${ov.overdue.length ? `, просрочено: ${ov.overdue.length}` : ""}. ${items
              .slice(0, 4)
              .map((t) => t.title)
              .join(" · ")}`
          : `На ${when} задач с дедлайнами нет.`;
        const r = await notifier.notify(a.userId, { title: a.action.scope === "today" ? "План на сегодня" : "План на завтра", body, url: "/tasks", source: `automation:${a.id}`, tag: a.id });
        if (r.transientError && r.pushed === 0) return { ok: false, detail: `Push не доставлен: ${r.transientError}`, transient: true };
        return { ok: true, detail: `Сводка отправлена (${items.length} задач)`, transient: false };
      }
      case "create_task": {
        const due = a.action.dueInHours ? new Date(Date.now() + a.action.dueInHours * 3600_000).toISOString() : null;
        const t = await db.asUser(a.userId, (q) => createTask(q, a.userId, { title: (a.action as { title: string }).title, projectId: (a.action as { projectId?: string | null }).projectId ?? null, dueAt: due }));
        return { ok: true, detail: `Создана задача ${taskLine(t, tz)}`, transient: false };
      }
    }
  }

  async function runOne(a: Automation & { userId: string }, now: Date, extra?: { task?: Task }): Promise<{ ok: boolean; detail: string }> {
    const startedAt = now.toISOString();
    const attempt = a.failCount + 1;
    let res: { ok: boolean; detail: string; transient: boolean };
    try {
      res = await perform(a, extra);
    } catch (e) {
      res = { ok: false, detail: `Ошибка: ${redact((e as Error).message)}`, transient: true };
    }
    const profile = await db.asUser(a.userId, (q) => getProfile(q, a.userId));
    const isEvent = a.trigger.type === "task_completed" || a.trigger.type === "task_due";
    let nextRunAt = isEvent ? null : computeNextRun(a.trigger, profile.timezone, now);
    let failCount = 0;
    let status: "success" | "error" | "retrying" = res.ok ? "success" : "error";
    if (!res.ok && res.transient && attempt < MAX_ATTEMPTS && !isEvent) {
      status = "retrying";
      failCount = attempt;
      nextRunAt = new Date(now.getTime() + 2 ** attempt * 60_000).toISOString();
    }
    const enabled = a.trigger.type === "once" ? status === "retrying" : true;
    await db.asSystem(async (q) => {
      await autos.recordRunState(q, a.id, { lastRunAt: startedAt, lastStatus: res.ok ? "success" : "error", nextRunAt: isEvent ? a.nextRunAt : nextRunAt, failCount, enabled });
      await autos.addRun(q, a.userId, { automationId: a.id, startedAt, finishedAt: nowIso(), status, detail: res.detail, attempt });
    });
    return res;
  }

  async function processTaskDue(now: Date) {
    const all = await db.asSystem((q) => q.all<{ id: string; user_id: string }>(`SELECT id, user_id FROM automations WHERE enabled = 1`));
    for (const row of all) {
      const a = await db.asUser(row.user_id, (q) => autos.getAutomation(q, row.user_id, row.id));
      if (!a || a.trigger.type !== "task_due") continue;
      const before = a.trigger.minutesBefore * 60_000;
      const since = new Date(a.lastRunAt ?? a.createdAt).getTime();
      const tasks = await db.asUser(row.user_id, (q) => listTasks(q, row.user_id, { status: "open", limit: 500 }));
      const due = tasks.filter((t) => t.dueAt && new Date(t.dueAt).getTime() - before > since && new Date(t.dueAt).getTime() - before <= now.getTime());
      for (const t of due) await runOne({ ...a, userId: row.user_id }, now, { task: t });
      if (!due.length) continue;
    }
  }

  async function tick(now = new Date()) {
    if (running) return;
    running = true;
    try {
      const due = await db.asSystem((q) => autos.dueAutomations(q, now.toISOString()));
      for (const a of due) await runOne(a, now).catch((e) => console.error("[scheduler] automation", a.id, redact(String(e))));

      const reminders = await db.asSystem((q) => dueTaskReminders(q, now.toISOString()));
      for (const t of reminders) {
        try {
          const profile = await db.asUser(t.userId, (q) => getProfile(q, t.userId));
          if (!profile.notifications.taskReminders) {
            await db.asSystem((q) => markReminded(q, t.id));
            continue;
          }
          await db.asSystem((q) => markReminded(q, t.id));
          await notifier.notify(t.userId, {
            title: "Напоминание о задаче",
            body: `${t.title}${t.dueAt ? ` — срок ${formatLocal(t.dueAt, profile.timezone)}` : ""}`,
            url: "/tasks",
            source: `task:${t.id}`,
            tag: t.id,
          });
        } catch (e) {
          console.error("[scheduler] reminder", t.id, redact(String(e)));
        }
      }
      await processTaskDue(now).catch((e) => console.error("[scheduler] task_due", redact(String(e))));
    } finally {
      running = false;
    }
  }

  return {
    tick,
    async onTaskCompleted(userId, task) {
      const list = await db.asUser(userId, (q) => autos.eventAutomations(q, userId, "task_completed"));
      for (const a of list) {
        if (a.trigger.type === "task_completed" && a.trigger.projectId && a.trigger.projectId !== task.projectId) continue;
        await runOne(a, new Date(), { task });
      }
    },
    async runNow(userId, automationId) {
      const a = await db.asUser(userId, (q) => autos.getAutomation(q, userId, automationId));
      if (!a) return { ok: false, detail: "Автоматизация не найдена" };
      const res = await perform({ ...a, userId });
      await db.asUser(userId, (q) => autos.addRun(q, userId, { automationId, startedAt: nowIso(), finishedAt: nowIso(), status: res.ok ? "success" : "error", detail: `Тестовый запуск: ${res.detail}`, attempt: 1 }));
      return res;
    },
    start(intervalMs = 20_000) {
      if (timer) return;
      timer = setInterval(() => void tick().catch((e) => console.error("[scheduler]", redact(String(e)))), intervalMs);
      timer.unref();
      void tick().catch(() => undefined);
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}

function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}
