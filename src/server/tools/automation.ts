// Reminders and user-defined automations (executed by the server scheduler + Web Push).
import { z } from "zod";
import type { AutomationAction, AutomationTrigger } from "../../shared/types";
import * as autos from "../repos/automations";
import { listTasks } from "../repos/work";
import { computeNextRun, describeAction, describeTrigger } from "../automations/schedule";
import { formatLocal } from "../util";
import { actionSchema, triggerSchema } from "../validation";
import { defineTool, fail, ok, type ToolContext } from "./types";
import { parseWhen } from "./when";

function deliveryNote(ctx: ToolContext): string {
  return ctx.profile.notifications.push
    ? "Уведомление придёт push-сообщением и появится во входящих приложения."
    : "Push-уведомления пока не включены — напоминание появится во входящих приложения. Включить push можно в Настройках → Уведомления.";
}

async function findAutomation(ctx: ToolContext, ref: string) {
  const list = await ctx.db.asUser(ctx.userId, (q) => autos.listAutomations(q, ctx.userId));
  const n = ref.toLowerCase();
  return list.find((a) => a.id === ref) ?? list.find((a) => a.name.toLowerCase() === n) ?? list.find((a) => a.name.toLowerCase().includes(n)) ?? null;
}

export const automationTools = [
  defineTool({
    name: "create_reminder",
    label: "Ставлю напоминание",
    description: "One-time reminder at a specific moment ('напомни завтра в 9 позвонить маме'). For recurring reminders use create_automation.",
    schema: z.object({ text: z.string().trim().min(1).max(300), at: z.string().min(2).max(80).describe("Local date/time, ISO or natural language") }),
    async run(input, ctx) {
      const tz = ctx.profile.timezone;
      const when = parseWhen(input.at, tz);
      if (!when) return fail(`Не удалось понять время «${input.at}».`);
      if (new Date(when.iso).getTime() < Date.now() - 60_000) return fail("Это время уже прошло. Уточни время напоминания.");
      const trigger: AutomationTrigger = { type: "once", at: when.iso };
      const action: AutomationAction = { type: "notify", title: "Напоминание", body: input.text };
      const a = await ctx.db.asUser(ctx.userId, (q) => autos.createAutomation(q, ctx.userId, { name: input.text, trigger, action, nextRunAt: when.iso }));
      return ok(`Reminder scheduled for ${formatLocal(when.iso, tz)}. ${deliveryNote(ctx)}`, `Напоминание ${formatLocal(a.nextRunAt, tz)}: «${input.text}»`, { invalidate: ["automations"] });
    },
  }),
  defineTool({
    name: "list_reminders",
    label: "Смотрю напоминания",
    description: "List upcoming reminders: one-time reminders, recurring automations and task reminders.",
    schema: z.object({}),
    async run(_input, ctx) {
      const tz = ctx.profile.timezone;
      const [list, tasks] = await ctx.db.asUser(ctx.userId, async (q) => [await autos.listAutomations(q, ctx.userId), await listTasks(q, ctx.userId, { status: "open", limit: 500 })] as const);
      const upcoming = list.filter((a) => a.enabled).map((a) => ({ name: a.name, rule: describeTrigger(a.trigger, tz), next: a.nextRunAt ? formatLocal(a.nextRunAt, tz) : null }));
      const taskReminders = tasks.filter((t) => t.remindAt && t.remindAt > new Date().toISOString()).map((t) => ({ task: t.title, at: formatLocal(t.remindAt, tz) }));
      return ok(JSON.stringify({ automations: upcoming, task_reminders: taskReminders }), `Активных напоминаний: ${upcoming.length + taskReminders.length}`);
    },
  }),
  defineTool({
    name: "create_automation",
    label: "Создаю автоматизацию",
    description: `Create a recurring or event-driven automation. The user sees a summary and must approve it before it is saved.
Triggers: {type:"daily", time:"HH:MM", days?:[1..7]} | {type:"weekly", time:"HH:MM", days:[1..7]} (1=Mon) | {type:"interval", minutes>=15} | {type:"once", at:"<local ISO>"} | {type:"task_completed"} | {type:"task_due", minutesBefore}.
Actions: {type:"notify", title, body} | {type:"briefing", scope:"today"|"tomorrow"} (sends a digest of tasks) | {type:"create_task", title, dueInHours?}.
Example: 'напоминай каждый вечер в 21:00 проверить задачи на завтра' -> daily 21:00 + briefing tomorrow.`,
    schema: z.object({ name: z.string().trim().min(2).max(120), trigger: triggerSchema, action: actionSchema }),
    async confirm(input, ctx) {
      const tz = ctx.profile.timezone;
      const next = computeNextRun(normalizeTrigger(input.trigger, tz), tz);
      return {
        title: `Создать автоматизацию «${input.name}»?`,
        details: [describeTrigger(normalizeTrigger(input.trigger, tz), tz), describeAction(input.action), next ? `Первый запуск: ${formatLocal(next, tz)}` : "Срабатывает по событию", deliveryNote(ctx)],
      };
    },
    async run(input, ctx) {
      const tz = ctx.profile.timezone;
      const trigger = normalizeTrigger(input.trigger, tz);
      const nextRunAt = computeNextRun(trigger, tz);
      if (trigger.type === "once" && !nextRunAt) return fail("Время однократного запуска уже прошло.");
      const a = await ctx.db.asUser(ctx.userId, (q) => autos.createAutomation(q, ctx.userId, { name: input.name, trigger, action: input.action, nextRunAt }));
      return ok(
        `Automation saved: ${describeTrigger(trigger, tz)} → ${describeAction(input.action)}. Next run: ${nextRunAt ? formatLocal(nextRunAt, tz) : "on event"}. ${deliveryNote(ctx)}`,
        `Автоматизация «${a.name}» создана`,
        { invalidate: ["automations"] },
      );
    },
  }),
  defineTool({
    name: "list_automations",
    label: "Смотрю автоматизации",
    description: "List the user's automations with their status, next run and last result.",
    schema: z.object({}),
    async run(_input, ctx) {
      const tz = ctx.profile.timezone;
      const list = await ctx.db.asUser(ctx.userId, (q) => autos.listAutomations(q, ctx.userId));
      return ok(
        JSON.stringify(list.map((a) => ({ id: a.id, name: a.name, enabled: a.enabled, rule: describeTrigger(a.trigger, tz), action: describeAction(a.action), next: a.nextRunAt ? formatLocal(a.nextRunAt, tz) : null, last_status: a.lastStatus }))),
        `Автоматизаций: ${list.length}`,
      );
    },
  }),
  defineTool({
    name: "set_automation_enabled",
    label: "Переключаю автоматизацию",
    description: "Pause or resume an automation (by id or name).",
    schema: z.object({ automation: z.string().min(1).max(120), enabled: z.boolean() }),
    async run(input, ctx) {
      const a = await findAutomation(ctx, input.automation);
      if (!a) return fail(`Автоматизация «${input.automation}» не найдена.`);
      const tz = ctx.profile.timezone;
      const nextRunAt = input.enabled ? computeNextRun(a.trigger, tz) : a.nextRunAt;
      await ctx.db.asUser(ctx.userId, (q) => autos.updateAutomation(q, ctx.userId, a.id, { enabled: input.enabled, nextRunAt }));
      return ok(`Automation "${a.name}" ${input.enabled ? "enabled" : "paused"}.`, `«${a.name}» ${input.enabled ? "включена" : "на паузе"}`, { invalidate: ["automations"] });
    },
  }),
  defineTool({
    name: "delete_automation",
    label: "Удаляю автоматизацию",
    description: "Delete an automation or reminder (by id or name). Asks the user to confirm.",
    schema: z.object({ automation: z.string().min(1).max(120) }),
    async confirm(input, ctx) {
      if (!ctx.profile.agent.confirmDeletes) return null;
      const a = await findAutomation(ctx, input.automation);
      return a ? { title: `Удалить «${a.name}»?`, details: [describeTrigger(a.trigger, ctx.profile.timezone)] } : null;
    },
    async run(input, ctx) {
      const a = await findAutomation(ctx, input.automation);
      if (!a) return fail(`Автоматизация «${input.automation}» не найдена.`);
      await ctx.db.asUser(ctx.userId, (q) => autos.deleteAutomation(q, ctx.userId, a.id));
      return ok(`Deleted automation "${a.name}".`, `Удалена автоматизация «${a.name}»`, { invalidate: ["automations"] });
    },
  }),
];

/** Make `once` triggers absolute UTC and accept natural language for them. */
export function normalizeTrigger(t: AutomationTrigger, tz: string): AutomationTrigger {
  if (t.type === "once") {
    const w = parseWhen(t.at, tz);
    return { type: "once", at: w?.iso ?? t.at };
  }
  return t;
}
