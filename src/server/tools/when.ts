import * as chrono from "chrono-node";
import { DateTime } from "luxon";

export interface When {
  iso: string; // UTC
  hasTime: boolean;
}

/**
 * Parse a date/time given either as ISO ("2026-12-09T15:00", "2026-12-09") or in natural
 * language ("завтра в 15:00", "в пятницу", "через 2 часа"), relative to the user's timezone.
 */
export function parseWhen(input: string | null | undefined, tz: string, opts: { now?: Date; defaultHour?: number; dateOnlyEndOfDay?: boolean } = {}): When | null {
  if (!input) return null;
  const raw = input.trim();
  if (!raw) return null;
  const now = opts.now ?? new Date();

  // ISO forms first.
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
    const hasTime = /T\d{2}:\d{2}|\s\d{2}:\d{2}/.test(raw);
    let dt = DateTime.fromISO(raw.replace(" ", "T"), { zone: tz, setZone: true });
    if (!dt.isValid) return null;
    if (!hasTime) dt = opts.dateOnlyEndOfDay ? dt.set({ hour: 23, minute: 59 }) : dt.set({ hour: opts.defaultHour ?? 9, minute: 0 });
    return { iso: dt.toUTC().toISO()!, hasTime };
  }

  const zoneNow = DateTime.fromJSDate(now).setZone(tz);
  const offset = zoneNow.isValid ? zoneNow.offset : 0;
  const ref = { instant: now, timezone: offset };
  const text = normalizeRu(raw);
  const results = [...chrono.ru.parse(text, ref, { forwardDate: true }), ...chrono.en.parse(raw, ref, { forwardDate: true })];
  const r = results.sort((a, b) => b.text.length - a.text.length)[0];
  if (!r) return null;
  const hasTime = r.start.isCertain("hour");
  let dt = DateTime.fromJSDate(r.start.date()).setZone(tz);
  if (!hasTime) dt = opts.dateOnlyEndOfDay ? dt.set({ hour: 23, minute: 59, second: 0, millisecond: 0 }) : dt.set({ hour: opts.defaultHour ?? 9, minute: 0, second: 0, millisecond: 0 });
  // "в 9" said at 10:00 means tomorrow when no date was given.
  if (hasTime && dt.toMillis() < now.getTime() && !r.start.isCertain("day") && !r.start.isCertain("weekday")) dt = dt.plus({ days: 1 });
  return { iso: dt.toUTC().toISO()!, hasTime };
}

/** chrono's Russian parser misses a few colloquial forms; rewrite them to ones it knows. */
function normalizeRu(s: string): string {
  return s
    .toLowerCase()
    .replace(/(\d{1,2})\s*ч(ас(а|ов)?)?\s+утра/g, "$1:00")
    .replace(/(\d{1,2})\s*(?:ч(?:ас(?:а|ов)?)?\s+)?(вечера|дня)/g, (_m, h: string) => `${(Number(h) % 12) + 12}:00`)
    .replace(/в\s+(\d{1,2})\s+(\d{2})(?!\d)/g, "в $1:$2")
    .replace(/(\d{1,2})\s*час(а|ов)?(?!\s*(утра|вечера|дня|ночи))/g, "$1:00");
}

export function weekdayNumber(tz: string, at: Date = new Date()): { weekday: number; minuteOfDay: number } {
  const z = DateTime.fromJSDate(at).setZone(tz);
  const d = z.isValid ? z : DateTime.fromJSDate(at).toUTC();
  return { weekday: d.weekday, minuteOfDay: d.hour * 60 + d.minute };
}

export function dayBounds(tz: string, offsetDays = 0, at: Date = new Date()): { start: string; end: string; date: string } {
  const z = DateTime.fromJSDate(at).setZone(tz);
  const d = (z.isValid ? z : DateTime.fromJSDate(at).toUTC()).plus({ days: offsetDays }).startOf("day");
  return { start: d.toUTC().toISO()!, end: d.plus({ days: 1 }).toUTC().toISO()!, date: d.toISODate()! };
}
