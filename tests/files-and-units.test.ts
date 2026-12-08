import fs from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { ChatProvider, ProviderRequest } from "../src/server/ai/types";
import { computeNextRun } from "../src/server/automations/schedule";
import { assertPublicUrl, isPrivateIp } from "../src/server/services/net";
import { parseWhen } from "../src/server/tools/when";
import { SentenceChunker, speakable } from "../src/client/voice/text";
import { Client, makeApp } from "./helpers";

const pdf = fs.readFileSync(path.join(import.meta.dirname, "fixtures/contract.pdf"));

function multipart(name: string, mime: string, data: Buffer) {
  const boundary = "----jarvistest" + Date.now();
  const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${mime}\r\n\r\n`);
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return { body: Buffer.concat([head, data, tail]), contentType: `multipart/form-data; boundary=${boundary}` };
}

async function uploadPdf(app: Awaited<ReturnType<typeof makeApp>>["app"], c: Client) {
  const mp = multipart("Договор.pdf", "application/pdf", pdf);
  const res = await app.inject({ method: "POST", url: "/api/files", payload: mp.body, headers: { "content-type": mp.contentType, "x-requested-with": "jarvis", cookie: c.cookie } });
  expect(res.statusCode).toBe(200);
  return JSON.parse(res.body) as { id: string; kind: string; pages: number };
}

describe("Scenario 7: PDF question answering", () => {
  const apps: Awaited<ReturnType<typeof makeApp>>[] = [];
  afterAll(async () => Promise.all(apps.map((a) => a.app.close())));

  it("basic mode finds the relevant passage", async () => {
    const t = await makeApp();
    apps.push(t);
    const c = new Client(t.app);
    await c.guest();
    const f = await uploadPdf(t.app, c);
    expect(f.kind).toBe("pdf");
    expect(f.pages).toBe(2);
    const r = await c.chat("Какой срок оплаты по договору?", undefined, [f.id]);
    expect(r.text).toContain("15 марта 2027");
  });

  it("AI mode gives the model the document text", async () => {
    let seen: ProviderRequest | null = null;
    const provider: ChatProvider = {
      id: "mock",
      model: "mock",
      vision: true,
      async *stream(req) {
        seen = req;
        yield { type: "text", delta: "Оплата до 15 марта 2027 года." };
        yield { type: "turn_end", stopReason: "end", text: "Оплата до 15 марта 2027 года.", toolCalls: [] };
      },
    };
    const t = await makeApp({ provider });
    apps.push(t);
    const c = new Client(t.app);
    await c.guest();
    const f = await uploadPdf(t.app, c);
    const r = await c.chat("Какой срок оплаты?", undefined, [f.id]);
    expect(r.text).toContain("15 марта");
    const dump = JSON.stringify(seen!.messages);
    expect(dump).toContain("250 000");
    expect(dump).toContain("пеню 0,1%");
  });

  it("rejects files whose content does not match an allowed type", async () => {
    const t = await makeApp();
    apps.push(t);
    const c = new Client(t.app);
    await c.guest();
    const mp = multipart("evil.pdf", "application/pdf", Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00, 0xff, 0xfe, 0x00, 0x01]));
    const res = await t.app.inject({ method: "POST", url: "/api/files", payload: mp.body, headers: { "content-type": mp.contentType, "x-requested-with": "jarvis", cookie: c.cookie } });
    expect(res.statusCode).toBe(415);
  });

  it("files are isolated between users", async () => {
    const t = await makeApp();
    apps.push(t);
    const a = new Client(t.app);
    const b = new Client(t.app);
    await a.guest();
    await b.guest();
    const f = await uploadPdf(t.app, a);
    expect((await b.req("GET", `/api/files/${f.id}/content`)).status).toBe(404);
    const r = await b.req("POST", "/api/chat", { text: "что тут?", fileIds: [f.id] });
    expect(r.status).toBe(404);
  });
});

describe("security helpers", () => {
  it("detects private addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.0.10", "172.16.5.4", "169.254.169.254", "::1", "fd00::1", "0.0.0.0"]) expect(isPrivateIp(ip)).toBe(true);
    for (const ip of ["8.8.8.8", "1.1.1.1", "2606:4700::1111"]) expect(isPrivateIp(ip)).toBe(false);
  });
  it("blocks fetching internal URLs (SSRF)", async () => {
    await expect(assertPublicUrl("http://127.0.0.1:8787/api/me")).rejects.toThrow();
    await expect(assertPublicUrl("http://169.254.169.254/latest/meta-data")).rejects.toThrow();
    await expect(assertPublicUrl("file:///etc/passwd")).rejects.toThrow();
  });
  it("rejects mutating requests without the CSRF header", async () => {
    const t = await makeApp();
    const res = await t.app.inject({ method: "POST", url: "/api/auth/guest", payload: {} });
    expect(res.statusCode).toBe(403);
    await t.app.close();
  });
});

describe("time parsing and schedules", () => {
  const now = new Date("2026-12-08T10:00:00Z"); // 13:00 in Moscow
  it("parses Russian relative dates in the user's timezone", () => {
    const w = parseWhen("завтра в 10:00", "Europe/Moscow", { now })!;
    expect(w.iso).toBe("2026-12-09T07:00:00.000Z");
    expect(w.hasTime).toBe(true);
  });
  it("computes the next daily run at 20:00 local time", () => {
    expect(computeNextRun({ type: "daily", time: "20:00" }, "Europe/Moscow", now)).toBe("2026-12-08T17:00:00.000Z");
    const late = new Date("2026-12-08T18:00:00Z");
    expect(computeNextRun({ type: "daily", time: "20:00" }, "Europe/Moscow", late)).toBe("2026-12-09T17:00:00.000Z");
  });
  it("respects weekdays", () => {
    // 2026-12-08 is a Tuesday; next Monday is the 14th.
    expect(computeNextRun({ type: "weekly", time: "09:00", days: [1] }, "Europe/Moscow", now)).toBe("2026-12-14T06:00:00.000Z");
  });
});

describe("voice text chunking", () => {
  it("strips markdown and links for speech", () => {
    expect(speakable("**Готово.** Смотрите [тут](https://x.y) и https://a.b/c")).toBe("Готово. Смотрите тут и");
  });
  it("emits a short first sentence quickly, then sentence-sized chunks", () => {
    const out: string[] = [];
    const c = new SentenceChunker((t) => out.push(t));
    c.push("Хорошо, сделаю. ");
    expect(out).toEqual(["Хорошо, сделаю."]);
    c.push("Создал проект «Разработка сайта» с пятью задачами. Первая — собрать требования");
    c.end();
    // Later chunks are merged up to ~60 chars to keep TTS requests few.
    expect(out).toEqual(["Хорошо, сделаю.", "Создал проект «Разработка сайта» с пятью задачами. Первая — собрать требования"]);
  });
});
