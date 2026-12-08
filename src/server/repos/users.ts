import crypto from "node:crypto";
import { promisify } from "node:util";
import type { Queryable } from "../db";
import { defaultProfile } from "../../shared/personality";
import type { Profile, User } from "../../shared/types";
import { id, nowIso, parseJson } from "../util";
import { profileSchema } from "../validation";

const scrypt = promisify(crypto.scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password.normalize("NFKC"), salt, 64);
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algo, saltB64, keyB64] = stored.split("$");
  if (algo !== "scrypt" || !saltB64 || !keyB64) return false;
  const key = await scrypt(password.normalize("NFKC"), Buffer.from(saltB64, "base64"), 64);
  const expected = Buffer.from(keyB64, "base64");
  return expected.length === key.length && crypto.timingSafeEqual(expected, key);
}

interface UserRow {
  id: string;
  email: string | null;
  password_hash: string | null;
  is_guest: number;
  created_at: string;
}

export function toUser(r: UserRow): User {
  return { id: r.id, email: r.email, isGuest: Number(r.is_guest) === 1, createdAt: r.created_at };
}

export async function createUser(q: Queryable, opts: { email?: string; passwordHash?: string; timezone?: string }): Promise<User> {
  const uid = id("u_");
  const now = nowIso();
  await q.run(`INSERT INTO users (id, email, password_hash, is_guest, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)`, [
    uid,
    opts.email ?? null,
    opts.passwordHash ?? null,
    opts.email ? 0 : 1,
    now,
    now,
  ]);
  await q.run(`INSERT INTO profiles (user_id, data, updated_at) VALUES (?, ?, ?)`, [uid, JSON.stringify(defaultProfile(opts.timezone ?? "UTC")), now]);
  return { id: uid, email: opts.email ?? null, isGuest: !opts.email, createdAt: now };
}

export async function getUser(q: Queryable, userId: string): Promise<User | null> {
  const r = await q.get<UserRow>(`SELECT * FROM users WHERE id = ?`, [userId]);
  return r ? toUser(r) : null;
}

export async function getUserByEmail(q: Queryable, email: string): Promise<UserRow | undefined> {
  return q.get<UserRow>(`SELECT * FROM users WHERE email = ?`, [email.toLowerCase()]);
}

export async function upgradeGuest(q: Queryable, userId: string, email: string, passwordHash: string): Promise<void> {
  await q.run(`UPDATE users SET email = ?, password_hash = ?, is_guest = 0 WHERE id = ?`, [email.toLowerCase(), passwordHash, userId]);
}

export async function deleteUser(q: Queryable, userId: string): Promise<void> {
  await q.run(`DELETE FROM users WHERE id = ?`, [userId]);
}

// ---- Sessions -------------------------------------------------------------

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export async function createSession(q: Queryable, userId: string, userAgent: string | undefined): Promise<{ token: string; expiresAt: string }> {
  const token = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString();
  await q.run(`INSERT INTO sessions (id, user_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)`, [
    hashToken(token),
    userId,
    nowIso(),
    expiresAt,
    (userAgent ?? "").slice(0, 200),
  ]);
  return { token, expiresAt };
}

export async function userForToken(q: Queryable, token: string): Promise<User | null> {
  const r = await q.get<UserRow & { expires_at: string }>(
    `SELECT u.*, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`,
    [hashToken(token)],
  );
  if (!r || r.expires_at < nowIso()) return null;
  return toUser(r);
}

export async function touchUser(q: Queryable, userId: string): Promise<void> {
  await q.run(`UPDATE users SET last_seen_at = ? WHERE id = ?`, [nowIso(), userId]);
}

export async function deleteSession(q: Queryable, token: string): Promise<void> {
  await q.run(`DELETE FROM sessions WHERE id = ?`, [hashToken(token)]);
}

// ---- Profile --------------------------------------------------------------

export async function getProfile(q: Queryable, userId: string): Promise<Profile> {
  const r = await q.get<{ data: string }>(`SELECT data FROM profiles WHERE user_id = ?`, [userId]);
  const base = defaultProfile();
  const stored = parseJson<Partial<Profile>>(r?.data, {});
  // Merge with defaults so older stored profiles gain new fields.
  const merged = deepMerge(base, stored) as Profile;
  const parsed = profileSchema.safeParse(merged);
  return parsed.success ? (parsed.data as Profile) : base;
}

export async function saveProfile(q: Queryable, userId: string, profile: Profile): Promise<Profile> {
  const valid = profileSchema.parse(profile) as Profile;
  const res = await q.run(`UPDATE profiles SET data = ?, updated_at = ? WHERE user_id = ?`, [JSON.stringify(valid), nowIso(), userId]);
  if (res.changes === 0) await q.run(`INSERT INTO profiles (user_id, data, updated_at) VALUES (?, ?, ?)`, [userId, JSON.stringify(valid), nowIso()]);
  return valid;
}

export async function patchProfile(q: Queryable, userId: string, patch: unknown): Promise<Profile> {
  const current = await getProfile(q, userId);
  const next = deepMerge(current, patch) as Profile;
  return saveProfile(q, userId, next);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Deep merge where arrays and primitives in `patch` replace values in `base`. */
export function deepMerge(base: unknown, patch: unknown): unknown {
  if (!isPlainObject(base) || !isPlainObject(patch)) return patch === undefined ? base : patch;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
    out[k] = isPlainObject(v) && isPlainObject(base[k]) ? deepMerge(base[k], v) : v;
  }
  return out;
}

// ---- KV -------------------------------------------------------------------

export async function kvGet(q: Queryable, key: string): Promise<string | null> {
  const r = await q.get<{ value: string }>(`SELECT value FROM kv WHERE key = ?`, [key]);
  return r?.value ?? null;
}

export async function kvSet(q: Queryable, key: string, value: string): Promise<void> {
  await q.run(`INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, [key, value]);
}
