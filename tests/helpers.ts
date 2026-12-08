import { buildApp } from "../src/server/app";
import { loadConfig } from "../src/server/config";
import { openSqlite } from "../src/server/db/sqlite";
import { openPostgres } from "../src/server/db/postgres";
import type { ChatProvider } from "../src/server/ai/types";
import type { SearchProvider } from "../src/server/services/search";
import type { ChatStreamEvent } from "../src/shared/types";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";

export async function makeApp(opts: { provider?: ChatProvider | null; search?: SearchProvider | null } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-test-"));
  const config = loadConfig({ dataDir, webDist: path.join(dataDir, "no-web") } as never);
  config.weather.enabled = false;
  // Set by scripts/test-pg.mjs to run the same suite against PostgreSQL + RLS.
  const db = process.env.JARVIS_TEST_PG_URL ? await openPostgres(process.env.JARVIS_TEST_PG_URL) : await openSqlite(":memory:");
  const { app, deps } = await buildApp({ config, db, provider: opts.provider ?? null, search: opts.search ?? null, stt: null, tts: null, logger: false });
  return { app, deps, db, dataDir };
}

export class Client {
  cookie = "";
  constructor(private app: Awaited<ReturnType<typeof makeApp>>["app"]) {}

  async req<T = unknown>(method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; json: T; raw: string }> {
    const res = await this.app.inject({
      method: method as "GET",
      url,
      payload: body === undefined ? undefined : (body as object),
      headers: { "x-requested-with": "jarvis", cookie: this.cookie, "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)", ...headers },
    });
    const set = res.headers["set-cookie"];
    if (set) {
      const c = (Array.isArray(set) ? set : [set]).map((s) => s.split(";")[0]).find((s) => s.startsWith("jm_sid="));
      if (c) this.cookie = c.endsWith("=") ? "" : c;
    }
    let json: unknown = null;
    try {
      json = JSON.parse(res.body);
    } catch {
      json = null;
    }
    return { status: res.statusCode, json: json as T, raw: res.body };
  }

  async guest(timezone = "Europe/Moscow") {
    return this.req("POST", "/api/auth/guest", { timezone });
  }

  async chat(text: string, conversationId?: string, fileIds: string[] = []): Promise<{ events: ChatStreamEvent[]; text: string; done: Extract<ChatStreamEvent, { type: "done" }> | undefined }> {
    const res = await this.req("POST", "/api/chat", { text, conversationId, fileIds });
    const events = res.raw
      .split("\n\n")
      .filter((l) => l.startsWith("data: "))
      .map((l) => JSON.parse(l.slice(6)) as ChatStreamEvent);
    const done = events.find((e) => e.type === "done") as Extract<ChatStreamEvent, { type: "done" }> | undefined;
    return { events, text: done?.message.text ?? "", done };
  }
}
