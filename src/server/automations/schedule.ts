import { DateTime } from "luxon";
import type { AutomationAction, AutomationTrigger } from "../../shared/types";

/** Next fire time (ISO UTC) for a time-based trigger, strictly after `from`. Null for event triggers or past one-offs. */
export function computeNextRun(trigger: AutomationTrigger, tz: string, from: Date = new Date()): string | null {
  const now = DateTime.fromJSDate(from).setZone(tz);
  const zone = now.isValid ? now : DateTime.fromJSDate(from).toUTC();
  switch (trigger.type) {
    case "once": {
      const at = DateTime.fromISO(trigger.at, { zone: tz, setZone: true });
      if (!at.isValid) return null;
      return at.toMillis() > from.getTime() ? at.toUTC().toISO() : null;
    }
    case "interval":
      return zone.plus({ minutes: trigger.minutes }).toUTC().toISO();
    case "daily":
    case "weekly": {
      const [h, m] = trigger.time.split(":").map(Number);
      const days = trigger.days && trigger.days.length ? trigger.days : [1, 2, 3, 4, 5, 6, 7];
      for (let i = 0; i < 8; i++) {
        const cand = zone.plus({ days: i }).set({ hour: h, minute: m, second: 0, millisecond: 0 });
        if (cand.toMillis() > from.getTime() && days.includes(cand.weekday)) return cand.toUTC().toISO();
      }
      return null;
    }
    default:
      return null;
  }
}

const DAY_SHORT = ["", "пн", "вт", "ср", "чт", "пт", "сб", "вс"];

export function describeTrigger(t: AutomationTrigger, tz: string): string {
  switch (t.type) {
    case "once": {
      const d = DateTime.fromISO(t.at, { zone: tz, setZone: true }).setZone(tz).setLocale("ru");
      return d.isValid ? `Один раз: ${d.toFormat("d MMMM, HH:mm")}` : "Один раз";
    }
    case "daily": {
      const days = t.days && t.days.length && t.days.length < 7 ? ` (${t.days.map((d) => DAY_SHORT[d]).join(", ")})` : "";
      return `Каждый день в ${t.time}${days}`;
    }
    case "weekly":
      return `Каждую неделю: ${t.days.map((d) => DAY_SHORT[d]).join(", ")} в ${t.time}`;
    case "interval":
      return t.minutes % 60 === 0 ? `Каждые ${t.minutes / 60} ч` : `Каждые ${t.minutes} мин`;
    case "task_completed":
      return "Когда задача отмечена выполненной";
    case "task_due":
      return t.minutesBefore ? `За ${t.minutesBefore} мин до дедлайна задачи` : "В момент дедлайна задачи";
  }
}

export function describeAction(a: AutomationAction): string {
  switch (a.type) {
    case "notify":
      return `Уведомление: «${a.title}»${a.body ? ` — ${a.body}` : ""}`;
    case "briefing":
      return a.scope === "today" ? "Сводка задач на сегодня" : "Сводка задач на завтра";
    case "create_task":
      return `Создать задачу «${a.title}»`;
  }
}
