import { createHash } from "node:crypto";
import pg from "pg";
import type { Db, Param, Queryable } from "./index";
import { INDEXES, TABLES, postgresRlsStatements } from "./schema";

function toPg(sql: string): string {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

/**
 * Idempotent migrations. They are skipped entirely when the stored schema version
 * matches, so a new instance starting next to a live one does not take table locks
 * (DDL under traffic can deadlock); a deadlock during real migration is retried.
 */
async function migrate(pool: pg.Pool) {
  const rls = process.env.PG_RLS !== "off";
  const statements = [...TABLES, ...INDEXES, ...(rls ? postgresRlsStatements() : [])];
  const version = createHash("sha256").update(statements.join(";\n")).digest("hex").slice(0, 16);
  for (let attempt = 1; ; attempt++) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(424242)");
      await client.query("CREATE TABLE IF NOT EXISTS jarvis_schema (id INTEGER PRIMARY KEY, version TEXT NOT NULL)");
      const cur = await client.query<{ version: string }>("SELECT version FROM jarvis_schema WHERE id = 1");
      if (cur.rows[0]?.version !== version) {
        for (const s of statements) await client.query(s);
        await client.query("INSERT INTO jarvis_schema (id, version) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET version = EXCLUDED.version", [version]);
      }
      await client.query("COMMIT");
      return;
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      if ((e as { code?: string }).code === "40P01" && attempt < 5) {
        await new Promise((r) => setTimeout(r, 200 * attempt));
        continue;
      }
      throw e;
    } finally {
      client.release();
    }
  }
}

export async function openPostgres(url: string): Promise<Db> {
  const ssl = /sslmode=require|supabase\.(co|com)/.test(url) ? { rejectUnauthorized: false } : undefined;
  const pool = new pg.Pool({ connectionString: url, max: 10, ssl });

  await migrate(pool);

  function wrap(c: pg.PoolClient): Queryable {
    return {
      async all<T>(sql: string, params: Param[] = []) {
        return (await c.query(toPg(sql), params)).rows as T[];
      },
      async get<T>(sql: string, params: Param[] = []) {
        return (await c.query(toPg(sql), params)).rows[0] as T | undefined;
      },
      async run(sql: string, params: Param[] = []) {
        return { changes: (await c.query(toPg(sql), params)).rowCount ?? 0 };
      },
    };
  }

  async function scoped<T>(setting: [string, string][], fn: (q: Queryable) => Promise<T>): Promise<T> {
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      for (const [k, v] of setting) await c.query("SELECT set_config($1, $2, true)", [k, v]);
      const out = await fn(wrap(c));
      await c.query("COMMIT");
      return out;
    } catch (e) {
      await c.query("ROLLBACK").catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }

  // Unscoped calls (auth lookups, kv) run in system scope; per-user work goes through asUser.
  const sys: Queryable = {
    all: (sql, params) => scoped([["app.system", "on"]], (q) => q.all(sql, params)),
    get: (sql, params) => scoped([["app.system", "on"]], (q) => q.get(sql, params)),
    run: (sql, params) => scoped([["app.system", "on"]], (q) => q.run(sql, params)),
  };

  return {
    dialect: "postgres",
    ...sys,
    asUser: (userId, fn) => scoped([["app.user_id", userId]], fn),
    asSystem: (fn) => scoped([["app.system", "on"]], fn),
    transaction: (fn) => scoped([["app.system", "on"]], fn),
    async close() {
      await pool.end();
    },
  };
}
