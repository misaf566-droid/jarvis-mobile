// Minimal portable SQL layer: the same queries run on SQLite (default, zero-config)
// and on PostgreSQL / Supabase (DATABASE_URL). Queries use `?` placeholders.

export type Row = Record<string, unknown>;
export type Param = string | number | null;

export interface Queryable {
  all<T = Row>(sql: string, params?: Param[]): Promise<T[]>;
  get<T = Row>(sql: string, params?: Param[]): Promise<T | undefined>;
  run(sql: string, params?: Param[]): Promise<{ changes: number }>;
}

export interface Db extends Queryable {
  dialect: "sqlite" | "postgres";
  /**
   * Run queries on behalf of one user. On PostgreSQL this sets `app.user_id` for
   * row-level security; every repository query also filters by user_id explicitly.
   */
  asUser<T>(userId: string, fn: (q: Queryable) => Promise<T>): Promise<T>;
  /** Run queries as the background system (scheduler), bypassing per-user RLS scoping. */
  asSystem<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  transaction<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export async function openDb(opts: { dataDir: string; databaseUrl: string | null }): Promise<Db> {
  if (opts.databaseUrl && /^postgres(ql)?:\/\//.test(opts.databaseUrl)) {
    const { openPostgres } = await import("./postgres");
    return openPostgres(opts.databaseUrl);
  }
  const { openSqlite } = await import("./sqlite");
  return openSqlite(opts.databaseUrl?.startsWith("sqlite:") ? opts.databaseUrl.slice(7) : opts.dataDir);
}
