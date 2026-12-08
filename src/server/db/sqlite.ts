import fs from "node:fs";
import path from "node:path";
import type { Db, Param, Queryable, Row } from "./index";
import { INDEXES, TABLES } from "./schema";

// node:sqlite ships with Node 22.13+; silence its one-time experimental warning.
const origEmit = process.emitWarning;
process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
  const msg = typeof warning === "string" ? warning : warning?.message;
  if (msg && msg.includes("SQLite is an experimental feature")) return;
  return (origEmit as (...a: unknown[]) => void).call(process, warning, ...rest);
}) as typeof process.emitWarning;

export async function openSqlite(dirOrFile: string): Promise<Db> {
  const { DatabaseSync } = await import("node:sqlite");
  let file = dirOrFile;
  if (file !== ":memory:") {
    if (!file.endsWith(".db")) {
      fs.mkdirSync(file, { recursive: true });
      file = path.join(file, "jarvis.db");
    } else {
      fs.mkdirSync(path.dirname(file), { recursive: true });
    }
  }
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  for (const s of [...TABLES, ...INDEXES]) db.exec(s);

  const q: Queryable = {
    async all<T>(sql: string, params: Param[] = []) {
      return db.prepare(sql).all(...params) as T[];
    },
    async get<T>(sql: string, params: Param[] = []) {
      return db.prepare(sql).get(...params) as T | undefined;
    },
    async run(sql: string, params: Param[] = []) {
      const r = db.prepare(sql).run(...params);
      return { changes: Number(r.changes) };
    },
  };

  // SQLite is single-writer and our calls are synchronous underneath, so a simple
  // async mutex keeps BEGIN/COMMIT blocks from interleaving with other requests.
  let chain: Promise<unknown> = Promise.resolve();
  async function transaction<T>(fn: (q: Queryable) => Promise<T>): Promise<T> {
    const run = async () => {
      db.exec("BEGIN");
      try {
        const out = await fn(q);
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    };
    const p = chain.then(run, run);
    chain = p.catch(() => undefined);
    return p;
  }

  return {
    dialect: "sqlite",
    ...q,
    asUser: (_userId, fn) => fn(q),
    asSystem: (fn) => fn(q),
    transaction,
    async close() {
      db.close();
    },
  } as Db & Row;
}
