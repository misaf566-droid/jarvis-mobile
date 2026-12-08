// Verifies database-level isolation (Row Level Security). Runs only against Postgres.
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { Client, makeApp } from "./helpers";

const url = process.env.JARVIS_TEST_PG_URL;

describe.skipIf(!url)("PostgreSQL row level security", () => {
  const pool = new pg.Pool({ connectionString: url, max: 2 });
  afterAll(() => pool.end());

  it("hides other users' rows even when a query forgets the user filter", async () => {
    const t = await makeApp();
    const a = new Client(t.app);
    const b = new Client(t.app);
    const ma = (await a.guest()).json as { user: { id: string } };
    const mb = (await b.guest()).json as { user: { id: string } };
    expect((await a.req("POST", "/api/tasks", { title: "Секрет A" })).status).toBe(200);
    expect((await b.req("POST", "/api/tasks", { title: "Секрет B" })).status).toBe(200);

    const c = await pool.connect();
    try {
      // No user scope at all: nothing is visible.
      expect((await c.query("SELECT * FROM tasks")).rowCount).toBe(0);
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.user_id', $1, true)", [ma.user.id]);
      const rows = (await c.query("SELECT title, user_id FROM tasks")).rows;
      expect(rows.map((r) => r.title)).toEqual(["Секрет A"]);
      // Writing a row for someone else is rejected by WITH CHECK.
      await expect(c.query("INSERT INTO memories (id, user_id, category, content, source, created_at, updated_at) VALUES ('m_x', $1, 'personal', 'x', 'user', 'now', 'now')", [mb.user.id])).rejects.toThrow(/row-level security/);
      await c.query("ROLLBACK");
    } finally {
      c.release();
    }
    await t.app.close();
  });
});
