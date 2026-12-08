import type { Queryable } from "../db";
import type { Memory, MemoryCategory } from "../../shared/types";
import { id, nowIso } from "../util";

interface Row {
  id: string;
  category: string;
  content: string;
  source: string;
  created_at: string;
  updated_at: string;
}

const map = (r: Row): Memory => ({
  id: r.id,
  category: r.category as MemoryCategory,
  content: r.content,
  source: r.source as Memory["source"],
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export async function listMemories(q: Queryable, userId: string, opts: { category?: string; search?: string; limit?: number } = {}): Promise<Memory[]> {
  const where = ["user_id = ?"];
  const params: (string | number)[] = [userId];
  if (opts.category) {
    where.push("category = ?");
    params.push(opts.category);
  }
  const rows = await q.all<Row>(`SELECT * FROM memories WHERE ${where.join(" AND ")} ORDER BY updated_at DESC LIMIT ?`, [...params, opts.limit ?? 500]);
  const all = rows.map(map);
  return opts.search ? rankMemories(all, opts.search) : all;
}

function tokens(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/ё/g, "е")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length > 2)
    .map((t) => (t.length > 5 ? t.slice(0, t.length - 2) : t)); // crude stemming for Russian endings
}

/** Keyword relevance search (works the same on SQLite and Postgres). */
export function rankMemories(items: Memory[], query: string): Memory[] {
  const qt = tokens(query);
  if (qt.length === 0) return items;
  return items
    .map((m) => {
      const mt = tokens(m.content + " " + m.category);
      let score = 0;
      for (const t of qt) if (mt.some((x) => x.startsWith(t) || t.startsWith(x))) score++;
      return { m, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.m);
}

export async function createMemory(q: Queryable, userId: string, input: { category: MemoryCategory; content: string; source: Memory["source"] }): Promise<{ memory: Memory; duplicate: boolean }> {
  const content = input.content.trim();
  const existing = await q.get<Row>(`SELECT * FROM memories WHERE user_id = ? AND lower(content) = lower(?)`, [userId, content]);
  if (existing) return { memory: map(existing), duplicate: true };
  const now = nowIso();
  const row: Row = { id: id("m_"), category: input.category, content, source: input.source, created_at: now, updated_at: now };
  await q.run(`INSERT INTO memories (id, user_id, category, content, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`, [
    row.id,
    userId,
    row.category,
    row.content,
    row.source,
    now,
    now,
  ]);
  return { memory: map(row), duplicate: false };
}

export async function updateMemory(q: Queryable, userId: string, memoryId: string, patch: { content?: string; category?: MemoryCategory }): Promise<Memory | null> {
  const cur = await q.get<Row>(`SELECT * FROM memories WHERE id = ? AND user_id = ?`, [memoryId, userId]);
  if (!cur) return null;
  const next = { ...cur, content: patch.content?.trim() || cur.content, category: patch.category ?? cur.category, updated_at: nowIso() };
  await q.run(`UPDATE memories SET content = ?, category = ?, updated_at = ? WHERE id = ? AND user_id = ?`, [next.content, next.category, next.updated_at, memoryId, userId]);
  return map(next);
}

export async function deleteMemory(q: Queryable, userId: string, memoryId: string): Promise<boolean> {
  return (await q.run(`DELETE FROM memories WHERE id = ? AND user_id = ?`, [memoryId, userId])).changes > 0;
}

export async function getMemory(q: Queryable, userId: string, memoryId: string): Promise<Memory | null> {
  const r = await q.get<Row>(`SELECT * FROM memories WHERE id = ? AND user_id = ?`, [memoryId, userId]);
  return r ? map(r) : null;
}
