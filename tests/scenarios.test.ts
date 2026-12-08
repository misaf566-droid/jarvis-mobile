// End-to-end scenarios from the product spec, run against the real HTTP API and
// database in basic mode (no AI key): every action must really change the data.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, makeApp } from "./helpers";
import type { Automation, Memory, Project, Task, MeResponse } from "../src/shared/types";
import type { SearchProvider } from "../src/server/services/search";

const fakeSearch: SearchProvider = {
  id: "fake",
  async search(query) {
    return [
      { title: `Новости: ${query}`, url: "https://example.com/ai-news", snippet: "Свежие новости об искусственном интеллекте." },
      { title: "AI weekly", url: "https://example.org/weekly", snippet: "Обзор недели." },
    ];
  },
};

let ctx: Awaited<ReturnType<typeof makeApp>>;
let c: Client;

beforeAll(async () => {
  ctx = await makeApp({ search: fakeSearch });
  c = new Client(ctx.app);
  const g = await c.guest();
  expect(g.status).toBe(200);
});
afterAll(async () => {
  await ctx.app.close();
});

describe("spec scenarios (basic mode)", () => {
  it("1. opens Telegram via an app link action", async () => {
    const r = await c.chat("Джарвис, открой Telegram");
    const action = r.events.find((e) => e.type === "action");
    expect(action && action.type === "action" && action.action.type).toBe("open_app");
    if (action?.type === "action" && action.action.type === "open_app") {
      expect(action.action.urls.ios).toBe("tg://");
      expect(action.action.urls.android).toContain("org.telegram.messenger");
      expect(action.action.urls.web).toContain("telegram.org");
    }
    expect(r.text).toMatch(/открываю telegram/i);
  });

  it("2. searches the web and returns sources", async () => {
    const r = await c.chat("Джарвис, найди информацию о последних новостях AI");
    const src = r.events.find((e) => e.type === "sources");
    expect(src && src.type === "sources" && src.sources.length).toBeGreaterThan(0);
    expect(r.text).toContain("AI weekly");
  });

  it("3. creates a project in the database with a structure", async () => {
    const r = await c.chat("Создай проект по разработке сайта");
    expect(r.text).toMatch(/Создан проект «Разработка сайта»/);
    const projects = (await c.req<Project[]>("GET", "/api/projects")).json;
    const p = projects.find((x) => x.title === "Разработка сайта");
    expect(p).toBeTruthy();
    expect(p!.taskCount).toBeGreaterThan(3);
  });

  it("4. updates the personality from a natural instruction", async () => {
    await c.chat("Общайся со мной как близкий друг, можешь использовать сленг и мат");
    const me = (await c.req<MeResponse>("GET", "/api/me")).json;
    expect(me.profile.personality.traits.slang).toBeGreaterThanOrEqual(60);
    expect(me.profile.personality.traits.profanity).toBeGreaterThanOrEqual(60);
    expect(me.profile.personality.traits.formality).toBeLessThan(20);
  });

  it("5. saves a memory", async () => {
    const r = await c.chat("Запомни, что я занимаюсь разработкой сайтов");
    expect(r.text).toMatch(/Запомнил/);
    const mem = (await c.req<Memory[]>("GET", "/api/memory")).json;
    expect(mem.some((m) => /разработкой сайтов/.test(m.content))).toBe(true);
    const recall = await c.chat("Что ты обо мне помнишь?");
    expect(recall.text).toMatch(/разработкой сайтов/);
  });

  it("6. creates a daily automation after confirmation", async () => {
    const r = await c.chat("Напоминай мне каждый день в 20:00 проверять задачи");
    const conf = r.events.find((e) => e.type === "confirm");
    expect(conf?.type).toBe("confirm");
    let autos = (await c.req<Automation[]>("GET", "/api/automations")).json;
    expect(autos.length).toBe(0); // not saved before confirmation
    const id = conf!.type === "confirm" ? conf!.confirmation.id : "";
    const res = await c.req<{ ok: boolean }>("POST", `/api/confirmations/${id}`, { decision: "confirm" });
    expect(res.json.ok).toBe(true);
    autos = (await c.req<Automation[]>("GET", "/api/automations")).json;
    expect(autos).toHaveLength(1);
    expect(autos[0].trigger).toEqual({ type: "daily", time: "20:00" });
    expect(autos[0].nextRunAt).toBeTruthy();
    // Confirming twice must not run it twice.
    const again = await c.req<{ ok: boolean }>("POST", `/api/confirmations/${id}`, { decision: "confirm" });
    expect(again.json.ok).toBe(false);
  });

  it("8. renames the assistant and keeps the name", async () => {
    const r = await c.chat("Называй себя Людмила");
    expect(r.text).toBe("Отлично. Можешь называть меня Людмила.");
    const me = (await c.req<MeResponse>("GET", "/api/me")).json;
    expect(me.profile.assistantName).toBe("Людмила");
  });

  it("9-10. creates tasks and answers what's on today / plans tomorrow", async () => {
    await c.chat("Создай задачу подготовить отчёт сегодня в 18:00");
    await c.chat("Добавь задачу позвонить клиенту завтра в 11:00");
    const tasks = (await c.req<Task[]>("GET", "/api/tasks?status=open")).json;
    const report = tasks.find((t) => /отч[её]т/i.test(t.title));
    expect(report?.dueAt).toBeTruthy();
    const today = await c.chat("Что у меня сегодня по работе?");
    expect(today.text).toMatch(/отч[её]т/i);
    const plan = await c.chat("Составь мне план на завтра");
    expect(plan.text).toMatch(/План на завтра/);
    expect(plan.text).toMatch(/11:00 — Позвонить клиенту/);
  });

  it("marks a task done by voice", async () => {
    const r = await c.chat("Отметь задачу позвонить клиенту выполненной");
    expect(r.text).toMatch(/выполнена/);
    const tasks = (await c.req<Task[]>("GET", "/api/tasks?status=done")).json;
    expect(tasks.some((t) => /клиенту/.test(t.title))).toBe(true);
  });

  it("one-time reminder is scheduled", async () => {
    const r = await c.chat("Напомни мне завтра в 9 утра купить хлеб");
    expect(r.text).toMatch(/Напоминание/);
    const autos = (await c.req<Automation[]>("GET", "/api/automations")).json;
    const once = autos.find((a) => a.trigger.type === "once");
    expect(once?.name).toMatch(/хлеб/i);
  });
});
