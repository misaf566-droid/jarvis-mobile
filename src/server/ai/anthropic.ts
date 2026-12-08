import Anthropic from "@anthropic-ai/sdk";
import type { ChatProvider, ProviderEvent, ProviderRequest, ResolvedMessage } from "./types";
import { ProviderError } from "./types";

type Block = Anthropic.Beta.BetaContentBlockParam;

function toAnthropicMessages(messages: ResolvedMessage[]): Anthropic.Beta.BetaMessageParam[] {
  const out: Anthropic.Beta.BetaMessageParam[] = [];
  for (const m of messages) {
    if (m.role === "assistant" && m.native) {
      // Turns produced earlier in this same exchange: send the content back unchanged
      // (keeps thinking blocks valid for the rest of the tool loop).
      out.push({ role: "assistant", content: m.native as Anthropic.Beta.BetaContentBlockParam[] });
      continue;
    }
    const blocks: Block[] = [];
    // Images and documents go before the text that refers to them.
    for (const p of m.parts) if (p.type === "image") blocks.push({ type: "image", source: { type: "base64", media_type: p.mime as "image/png", data: p.data } });
    for (const p of m.parts) {
      if (p.type === "text" && p.text.trim()) blocks.push({ type: "text", text: p.text });
      else if (p.type === "tool_call") blocks.push({ type: "tool_use", id: p.id, name: p.name, input: (p.input ?? {}) as Record<string, unknown> });
      else if (p.type === "tool_result") blocks.push({ type: "tool_result", tool_use_id: p.id, content: p.content, is_error: p.isError || undefined });
    }
    if (blocks.length === 0) blocks.push({ type: "text", text: "…" });
    // Tool results must lead a user turn.
    blocks.sort((a, b) => Number(b.type === "tool_result") - Number(a.type === "tool_result"));
    const prev = out[out.length - 1];
    if (prev && prev.role === m.role && Array.isArray(prev.content)) (prev.content as Block[]).push(...blocks);
    else out.push({ role: m.role, content: blocks });
  }
  return out;
}

export function createAnthropicProvider(opts: {
  apiKey: string;
  model: string;
  effort: "low" | "medium" | "high" | "xhigh" | "max";
  fallbacks: boolean;
  baseURL?: string;
  fetch?: typeof fetch;
}): ChatProvider {
  const client = new Anthropic({ apiKey: opts.apiKey, baseURL: opts.baseURL, fetch: opts.fetch, maxRetries: 2 });
  return {
    id: "anthropic",
    model: opts.model,
    vision: true,
    async *stream(req: ProviderRequest): AsyncIterable<ProviderEvent> {
      const params: Anthropic.Beta.MessageCreateParamsStreaming = {
        model: opts.model,
        max_tokens: req.maxTokens ?? 16000,
        stream: true,
        system: [
          { type: "text", text: req.system, cache_control: { type: "ephemeral" } },
          { type: "text", text: req.context },
        ],
        messages: toAnthropicMessages(req.messages),
        tools: req.tools.map((t) => ({
          name: t.name,
          description: t.description,
          input_schema: t.inputSchema as Anthropic.Beta.BetaTool.InputSchema,
          eager_input_streaming: true,
        })),
        output_config: { effort: opts.effort },
        ...(opts.fallbacks ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      };
      const { stream: _s, ...streamParams } = params;
      let message: Anthropic.Beta.BetaMessage;
      try {
        const stream = client.beta.messages.stream(streamParams, { signal: req.signal });
        for await (const event of stream) {
          if (event.type === "content_block_delta" && event.delta.type === "text_delta") yield { type: "text", delta: event.delta.text };
        }
        message = await stream.finalMessage();
      } catch (err) {
        if (req.signal?.aborted) throw err;
        if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError)
          throw new ProviderError(`anthropic auth: ${err.status}`, false, "AI-ключ Anthropic недействителен или не имеет доступа.");
        if (err instanceof Anthropic.RateLimitError) throw new ProviderError("anthropic rate limit", true, "AI-сервис перегружен. Попробуй через минуту.");
        if (err instanceof Anthropic.BadRequestError) throw new ProviderError(`anthropic bad request: ${err.message}`, false, "AI-сервис отклонил запрос.");
        if (err instanceof Anthropic.APIError) throw new ProviderError(`anthropic api ${err.status}`, true, "AI-сервис временно недоступен.");
        throw new ProviderError(`anthropic network: ${(err as Error).message}`, true, "Нет связи с AI-сервисом.");
      }

      const toolCalls: { id: string; name: string; input: unknown }[] = [];
      let text = "";
      for (const b of message.content) {
        if (b.type === "text") text += b.text;
        else if (b.type === "tool_use") toolCalls.push({ id: b.id, name: b.name, input: b.input });
      }
      const sr = message.stop_reason;
      const stopReason = sr === "refusal" ? "refusal" : sr === "max_tokens" ? "max_tokens" : toolCalls.length ? "tool_use" : sr === "end_turn" ? "end" : "other";
      yield { type: "turn_end", stopReason, text, toolCalls, native: message.content };
    },
  };
}
