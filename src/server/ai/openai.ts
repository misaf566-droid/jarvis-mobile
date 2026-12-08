// OpenAI-compatible Chat Completions adapter: OpenAI, OpenRouter, Groq, Together,
// Mistral, Google Gemini, local Ollama / LM Studio — anything that speaks the same protocol.
import OpenAI from "openai";
import type { ChatProvider, ProviderEvent, ProviderRequest, ResolvedMessage } from "./types";
import { ProviderError } from "./types";

type Msg = OpenAI.Chat.Completions.ChatCompletionMessageParam;

function toOpenAIMessages(system: string, messages: ResolvedMessage[], vision: boolean): Msg[] {
  const out: Msg[] = [{ role: "system", content: system }];
  for (const m of messages) {
    if (m.role === "assistant") {
      const text = m.parts.filter((p) => p.type === "text").map((p) => (p as { text: string }).text).join("");
      const calls = m.parts.filter((p) => p.type === "tool_call") as { id: string; name: string; input: unknown }[];
      out.push({
        role: "assistant",
        content: text || null,
        ...(calls.length ? { tool_calls: calls.map((c) => ({ id: c.id, type: "function" as const, function: { name: c.name, arguments: JSON.stringify(c.input ?? {}) } })) } : {}),
      });
      continue;
    }
    for (const p of m.parts) if (p.type === "tool_result") out.push({ role: "tool", tool_call_id: p.id, content: p.content });
    const content: OpenAI.Chat.Completions.ChatCompletionContentPart[] = [];
    for (const p of m.parts) {
      if (p.type === "image") {
        if (vision) content.push({ type: "image_url", image_url: { url: `data:${p.mime};base64,${p.data}` } });
        else content.push({ type: "text", text: "[Изображение приложено, но текущая модель не поддерживает анализ изображений]" });
      } else if (p.type === "text" && p.text.trim()) content.push({ type: "text", text: p.text });
    }
    if (content.length) out.push({ role: "user", content });
  }
  return out;
}

/**
 * Gemini accepts an OpenAPI-style subset of JSON Schema for function parameters.
 * Drop keywords it rejects and rewrite the ones it has equivalents for.
 */
export function geminiSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(geminiSchema);
  if (!schema || typeof schema !== "object") return schema;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema as Record<string, unknown>)) {
    if (k === "$schema" || k === "additionalProperties" || k === "$id" || k === "$ref" || k === "$defs" || k === "examples") continue;
    if (k === "exclusiveMinimum" && typeof v === "number") out.minimum = v;
    else if (k === "exclusiveMaximum" && typeof v === "number") out.maximum = v;
    else if (k === "const") out.enum = [v];
    else if (k === "format" && v !== "date-time" && v !== "enum") continue;
    else if (k === "properties" && v && typeof v === "object") out.properties = Object.fromEntries(Object.entries(v).map(([pk, pv]) => [pk, geminiSchema(pv)]));
    else out[k] = geminiSchema(v);
  }
  return out;
}

export function createOpenAIProvider(opts: { apiKey: string; baseURL?: string; model: string; vision: boolean; fetch?: typeof fetch; id?: string; dialect?: "openai" | "gemini" }): ChatProvider {
  const client = new OpenAI({ apiKey: opts.apiKey || "not-needed", baseURL: opts.baseURL || undefined, fetch: opts.fetch, maxRetries: 2 });
  const gemini = opts.dialect === "gemini";
  return {
    id: opts.id ?? (opts.baseURL ? "openai-compatible" : "openai"),
    model: opts.model,
    vision: opts.vision,
    async *stream(req: ProviderRequest): AsyncIterable<ProviderEvent> {
      let text = "";
      // Keyed by stream index; some compatible servers (Gemini) omit the index and send whole calls.
      const calls = new Map<string, { id: string; name: string; args: string }>();
      let finish: string | null = null;
      try {
        const stream = await client.chat.completions.create(
          {
            model: opts.model,
            stream: true,
            // Official OpenAI wants max_completion_tokens; compatible servers know max_tokens.
            ...(opts.baseURL ? { max_tokens: req.maxTokens ?? 4000 } : { max_completion_tokens: req.maxTokens ?? 4000 }),
            // Keep "thinking" short on Gemini so voice replies start fast.
            ...(gemini ? { reasoning_effort: "low" as const } : {}),
            messages: toOpenAIMessages(`${req.system}\n\n${req.context}`, req.messages, opts.vision),
            tools: req.tools.map((t) => ({ type: "function" as const, function: { name: t.name, description: t.description, parameters: (gemini ? geminiSchema(t.inputSchema) : t.inputSchema) as Record<string, unknown> } })),
          },
          { signal: req.signal },
        );
        for await (const chunk of stream) {
          const choice = chunk.choices[0];
          if (!choice) continue;
          const d = choice.delta;
          if (d?.content) {
            text += d.content;
            yield { type: "text", delta: d.content };
          }
          for (const tc of d?.tool_calls ?? []) {
            const key = typeof tc.index === "number" ? `i${tc.index}` : tc.id ? `id:${tc.id}` : `n${calls.size}`;
            const cur = calls.get(key) ?? { id: "", name: "", args: "" };
            if (tc.id) cur.id = tc.id;
            if (tc.function?.name) cur.name = cur.name && cur.name === tc.function.name ? cur.name : cur.name + tc.function.name;
            if (tc.function?.arguments) cur.args += tc.function.arguments;
            calls.set(key, cur);
          }
          if (choice.finish_reason) finish = choice.finish_reason;
        }
      } catch (err) {
        if (req.signal?.aborted) throw err;
        if (err instanceof OpenAI.AuthenticationError || err instanceof OpenAI.PermissionDeniedError)
          throw new ProviderError("openai auth", false, "AI-ключ недействителен или не имеет доступа.");
        if (err instanceof OpenAI.RateLimitError) throw new ProviderError("openai rate limit", true, "AI-сервис перегружен. Попробуй через минуту.");
        if (err instanceof OpenAI.BadRequestError) throw new ProviderError(`openai bad request: ${err.message}`, false, "AI-сервис отклонил запрос.");
        if (err instanceof OpenAI.APIError) throw new ProviderError(`openai api ${err.status}`, true, "AI-сервис временно недоступен.");
        throw new ProviderError(`openai network: ${(err as Error).message}`, true, "Нет связи с AI-сервисом.");
      }
      const toolCalls = [...calls.values()].map((c, i) => {
        let input: unknown = {};
        try {
          input = c.args ? JSON.parse(c.args) : {};
        } catch {
          input = { __invalid_json: c.args };
        }
        return { id: c.id || `call_${i}`, name: c.name, input };
      });
      const stopReason = finish === "length" ? "max_tokens" : finish === "content_filter" ? "refusal" : toolCalls.length ? "tool_use" : "end";
      yield { type: "turn_end", stopReason, text, toolCalls };
    },
  };
}
