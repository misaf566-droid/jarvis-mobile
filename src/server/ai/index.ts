import type { Config } from "../config";
import { createAnthropicProvider } from "./anthropic";
import { createOpenAIProvider } from "./openai";
import type { ChatProvider } from "./types";

export const GEMINI_OPENAI_BASE = "https://generativelanguage.googleapis.com/v1beta/openai/";

export function createChatProvider(cfg: Config, fetchImpl?: typeof fetch): ChatProvider | null {
  const a = cfg.ai;
  if (a.provider === "anthropic" && a.anthropicKey) {
    return createAnthropicProvider({
      apiKey: a.anthropicKey,
      model: a.model || "claude-opus-5-5",
      effort: a.effort,
      fallbacks: a.anthropicFallbacks,
      baseURL: process.env.ANTHROPIC_API_BASE_URL || undefined,
      fetch: fetchImpl,
    });
  }
  if (a.provider === "gemini" && a.geminiKey) {
    // Gemini through Google's OpenAI-compatible endpoint (free tier available).
    return createOpenAIProvider({
      id: "gemini",
      apiKey: a.geminiKey,
      baseURL: process.env.GEMINI_BASE_URL || GEMINI_OPENAI_BASE,
      model: a.model || "gemini-flash-latest",
      vision: true,
      dialect: "gemini",
      fetch: fetchImpl,
    });
  }
  if (a.provider === "openai" && (a.openaiKey || a.openaiBaseUrl)) {
    return createOpenAIProvider({ apiKey: a.openaiKey, baseURL: a.openaiBaseUrl || undefined, model: a.model, vision: a.openaiVision, fetch: fetchImpl });
  }
  return null;
}
