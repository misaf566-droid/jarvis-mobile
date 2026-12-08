import crypto from "node:crypto";
import { DateTime } from "luxon";

export function id(prefix = ""): string {
  return prefix + crypto.randomUUID().replace(/-/g, "").slice(0, 20);
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function parseJson<T>(s: unknown, fallback: T): T {
  if (typeof s !== "string") return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

export function truncate(s: string, n: number): string {
  return s.length <= n ? s : s.slice(0, n - 1) + "…";
}

export function isValidTimezone(tz: string): boolean {
  return DateTime.local().setZone(tz).isValid;
}

export function zoned(tz: string, at: Date | string = new Date()): DateTime {
  const d = typeof at === "string" ? DateTime.fromISO(at, { zone: "utc" }) : DateTime.fromJSDate(at);
  const z = d.setZone(tz);
  return z.isValid ? z : d.setZone("UTC");
}

/** Normalise any parseable date/time string to ISO UTC, or null. A bare local datetime is read in `tz`. */
export function toUtcIso(value: string | null | undefined, tz: string): string | null {
  if (!value) return null;
  const v = value.trim();
  let dt = DateTime.fromISO(v, { zone: tz, setZone: true });
  if (!dt.isValid) dt = DateTime.fromSQL(v, { zone: tz });
  if (!dt.isValid) return null;
  return dt.toUTC().toISO();
}

export function formatLocal(iso: string | null, tz: string, lang = "ru"): string {
  if (!iso) return "";
  const dt = zoned(tz, iso).setLocale(lang);
  const now = zoned(tz);
  const days = Math.round(dt.startOf("day").diff(now.startOf("day"), "days").days);
  const time = dt.toFormat("HH:mm");
  const showTime = !(dt.hour === 23 && dt.minute === 59) && !(dt.hour === 0 && dt.minute === 0);
  const rel =
    lang === "ru"
      ? days === 0
        ? "сегодня"
        : days === 1
          ? "завтра"
          : days === -1
            ? "вчера"
            : dt.toFormat("d MMMM")
      : days === 0
        ? "today"
        : days === 1
          ? "tomorrow"
          : days === -1
            ? "yesterday"
            : dt.toFormat("MMM d");
  return showTime ? `${rel} ${lang === "ru" ? "в" : "at"} ${time}` : rel;
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code = "error",
  ) {
    super(message);
  }
}

/** Redact anything that looks like a secret before it reaches logs. */
export function redact(s: string): string {
  return s
    .replace(/(sk-[A-Za-z0-9_-]{8})[A-Za-z0-9_-]+/g, "$1…")
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, "$1…")
    .replace(/(api[_-]?key["'=:\s]+)[A-Za-z0-9._-]+/gi, "$1…");
}
