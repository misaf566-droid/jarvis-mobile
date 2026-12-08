// Provider adapters tested against recorded-shape HTTP streams (no real network).
import { afterEach, describe, expect, it, vi } from "vitest";
import { createChatProvider } from "../src/server/ai";
import { geminiSchema } from "../src/server/ai/openai";
import type { Config } from "../src/server/config";
import { createTts } from "../src/server/services/voice";
import { Client, makeApp } from "./helpers";

type Captured = { url: string; body: Record<string, unknown> };

function sseResponse(chunks: string[]): Response {
  return new Response(chunks.join(""), { status: 200, headers: { "content-type": "text/event-stream" } });
}

/** A fake fetch that answers each call with the next scripted response and records the requests. */
function scriptedFetch(responses: (() => Response)[]) {
  const calls: Captured[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : {} });
    const next = responses.shift();
    if (!next) throw new Error("unexpected request " + url);
    return next();
  }) as typeof fetch;
  return { fn, calls };
}

// ---- OpenAI-compatible (Gemini) stream chunks ----
const oaChunk = (delta: object, finish: string | null = null) => `data: ${JSON.stringify({ id: "c1", object: "chat.completion.chunk", created: 1, model: "gemini-flash-latest", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;

// ---- Anthropic stream events ----
const an = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
const anStart = an("message_start", { message: { id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0 } } });

const cfg = (ai: Partial<Config["ai"]>) => ({ ai: { provider: "none", model: "", effort: "low", anthropicKey: "", anthropicFallbacks: false, openaiKey: "", openaiBaseUrl: "", openaiVision: true, geminiKey: "", ...ai } }) as unknown as Config;

describe("Gemini (free tier) through the OpenAI-compatible endpoint", () => {
  it("runs a tool call and answers; request is shaped for Gemini", async () => {
    const { fn, calls } = scriptedFetch([
      // 1st turn: Gemini sends a whole tool call without an index field.
      () => sseResponse([oaChunk({ role: "assistant", tool_calls: [{ id: "call_a", type: "function", function: { name: "create_task", arguments: JSON.stringify({ title: "Купить хлеб" }) } }] }), oaChunk({}, "tool_calls"), "data: [DONE]\n\n"]),
      // 2nd turn: final text.
      () => sseResponse([oaChunk({ content: "Готово, добавил задачу " }), oaChunk({ content: "«Купить хлеб»." }), oaChunk({}, "stop"), "data: [DONE]\n\n"]),
    ]);
    const provider = createChatProvider(cfg({ provider: "gemini", geminiKey: "test-key" }), fn)!;
    expect(provider.id).toBe("gemini");
    expect(provider.model).toBe("gemini-flash-latest");
    const t = await makeApp({ provider });
    const c = new Client(t.app);
    await c.guest();
    const r = await c.chat("Добавь задачу купить хлеб");
    expect(r.text).toBe("Готово, добавил задачу «Купить хлеб».");
    const tasks = (await c.req<{ title: string }[]>("GET", "/api/tasks")).json;
    expect(tasks.map((x) => x.title)).toContain("Купить хлеб");

    expect(calls[0].url).toBe("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
    const body = calls[0].body as { reasoning_effort: string; max_tokens: number; tools: { function: { parameters: object } }[] };
    expect(body.reasoning_effort).toBe("low");
    expect(body.max_tokens).toBeGreaterThan(0);
    const schemas = JSON.stringify(body.tools.map((x) => x.function.parameters));
    expect(schemas).not.toContain("$schema");
    expect(schemas).not.toContain("additionalProperties");
    // The second request carries the tool result back.
    expect(JSON.stringify(calls[1].body)).toContain('"role":"tool"');
    await t.app.close();
  });

  it("sanitizes JSON Schema keywords Gemini rejects", () => {
    const s = geminiSchema({ $schema: "x", type: "object", additionalProperties: false, properties: { n: { type: "integer", exclusiveMinimum: 0 }, k: { const: "a" }, u: { type: "string", format: "uri" } } });
    expect(s).toEqual({ type: "object", properties: { n: { type: "integer", minimum: 0 }, k: { enum: ["a"] }, u: { type: "string" } } });
  });

  it("maps an invalid key to a clear message and falls back to basic mode", async () => {
    const { fn } = scriptedFetch([() => new Response(JSON.stringify({ error: { message: "API key not valid" } }), { status: 401, headers: { "content-type": "application/json" } })]);
    const provider = createChatProvider(cfg({ provider: "gemini", geminiKey: "bad" }), fn)!;
    const t = await makeApp({ provider });
    const c = new Client(t.app);
    await c.guest();
    const r = await c.chat("Добавь задачу проверить ключ");
    // No model output → the same request is served by the built-in command interpreter.
    expect((await c.req<{ title: string }[]>("GET", "/api/tasks")).json.map((x) => x.title).join()).toMatch(/проверить ключ/i);
    expect(r.done?.message.meta.mode).toBe("basic");
    await t.app.close();
  });
});

describe("Anthropic (Claude) adapter", () => {
  it("streams text, runs tools and sends cache-friendly requests", async () => {
    const { fn, calls } = scriptedFetch([
      () =>
        sseResponse([
          anStart,
          an("content_block_start", { index: 0, content_block: { type: "tool_use", id: "toolu_1", name: "save_memory", input: {} } }),
          an("content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify({ content: "Занимается веб-разработкой", category: "work" }) } }),
          an("content_block_stop", { index: 0 }),
          an("message_delta", { delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { output_tokens: 20 } }),
          an("message_stop", {}),
        ]),
      () =>
        sseResponse([
          anStart,
          an("content_block_start", { index: 0, content_block: { type: "text", text: "" } }),
          an("content_block_delta", { index: 0, delta: { type: "text_delta", text: "Запомнил." } }),
          an("content_block_stop", { index: 0 }),
          an("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 3 } }),
          an("message_stop", {}),
        ]),
    ]);
    const provider = createChatProvider(cfg({ provider: "anthropic", anthropicKey: "sk-ant-test", model: "claude-opus-5-5" }), fn)!;
    const t = await makeApp({ provider });
    const c = new Client(t.app);
    await c.guest();
    const r = await c.chat("Запомни, что я занимаюсь веб-разработкой");
    expect(r.text).toBe("Запомнил.");
    const mem = (await c.req<{ content: string }[]>("GET", "/api/memory")).json;
    expect(mem.some((m) => m.content.includes("веб-разработкой"))).toBe(true);
    const body = calls[0].body as { system: { cache_control?: object }[]; tools: { eager_input_streaming?: boolean }[]; output_config: { effort: string } };
    expect(body.system[0].cache_control).toEqual({ type: "ephemeral" });
    expect(body.tools.every((x) => x.eager_input_streaming)).toBe(true);
    expect(body.output_config.effort).toBe("low");
    await t.app.close();
  });
});

describe("voice styles (server TTS)", () => {
  afterEach(() => vi.unstubAllGlobals());
  const ttsCfg = (provider: "elevenlabs" | "openai") => ({ tts: { provider, model: provider === "elevenlabs" ? "eleven_flash_v2_5" : "gpt-4o-mini-tts", defaultVoice: "" }, keys: { openai: "k", elevenlabs: "k", deepgram: "" } }) as unknown as Config;

  it("velvet style picks a sultry voice and expressive settings on ElevenLabs", async () => {
    const { fn, calls } = scriptedFetch([() => new Response(new Uint8Array([1, 2, 3]), { status: 200 }), () => new Response(new Uint8Array([1]), { status: 200 })]);
    vi.stubGlobal("fetch", fn);
    const tts = createTts(ttsCfg("elevenlabs"))!;
    await tts.synthesize("Привет", { voice: null, style: "velvet", speed: 1, language: "ru" });
    expect(calls[0].url).toContain("/text-to-speech/XB0fDUnXU5powFLqnjbZ/");
    const vs = (calls[0].body as { voice_settings: { stability: number; style: number; speed: number } }).voice_settings;
    expect(vs.stability).toBeLessThan(0.4);
    expect(vs.style).toBeGreaterThan(0.3);
    expect(vs.speed).toBeLessThan(1);
    await tts.synthesize("Привет", { voice: null, style: "butler", speed: 1, language: "ru" });
    expect(calls[1].url).toContain("/text-to-speech/onwK4e9ZLuTAKqWW03F9/");
  });

  it("velvet style sends delivery instructions to OpenAI TTS", async () => {
    const { fn, calls } = scriptedFetch([() => new Response(new Uint8Array([1]), { status: 200 })]);
    vi.stubGlobal("fetch", fn);
    await createTts(ttsCfg("openai"))!.synthesize("Привет", { voice: null, style: "velvet", speed: 1, language: "ru" });
    const b = calls[0].body as { voice: string; instructions: string };
    expect(b.voice).toBe("coral");
    expect(b.instructions).toMatch(/velvety/);
  });
});
