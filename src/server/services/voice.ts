// Voice Engine (server side): pluggable speech-to-text and text-to-speech providers.
// Browser-native speech APIs are used by the client when no server provider is configured.
import type { Config } from "../config";
import { fetchWithTimeout, FetchError } from "./net";

export interface SttProvider {
  id: string;
  transcribe(audio: Buffer, mime: string, language: string): Promise<string>;
}

export type VoiceStyle = "velvet" | "butler" | "neutral";

export interface TtsProvider {
  id: string;
  voices: { id: string; label: string; note?: string }[];
  /** Returns an audio stream (mp3). */
  synthesize(text: string, opts: { voice: string | null; style?: VoiceStyle; speed: number; language: string; signal?: AbortSignal }): Promise<{ body: ReadableStream<Uint8Array>; mime: string }>;
}

/** Delivery instructions per style (used by models that accept them). Tasteful, never explicit. */
export const STYLE_INSTRUCTIONS: Record<VoiceStyle, string> = {
  velvet:
    "Speak in a low, warm, velvety and intimate voice: soft, unhurried and slightly breathy, with a hint of a playful smile. Alluring and confident, but tasteful and never explicit. Relaxed pace with gentle pauses.",
  butler: "Speak in a calm, deep, confident and articulate manner, like a composed, intelligent personal assistant. Measured pace, subtle warmth, no theatrics.",
  neutral: "Speak clearly and naturally at a comfortable pace.",
};

/** Velvet is delivered a touch slower. */
const STYLE_SPEED: Record<VoiceStyle, number> = { velvet: 0.94, butler: 1, neutral: 1 };

function extFor(mime: string): string {
  if (mime.includes("webm")) return "webm";
  if (mime.includes("mp4") || mime.includes("m4a") || mime.includes("aac")) return "mp4";
  if (mime.includes("ogg")) return "ogg";
  if (mime.includes("wav")) return "wav";
  if (mime.includes("mpeg") || mime.includes("mp3")) return "mp3";
  return "webm";
}

const openaiStt = (key: string, model: string): SttProvider => ({
  id: "openai",
  async transcribe(audio, mime, language) {
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(audio)], { type: mime }), `speech.${extFor(mime)}`);
    form.append("model", model);
    form.append("language", language);
    form.append("response_format", "json");
    const res = await fetchWithTimeout("https://api.openai.com/v1/audio/transcriptions", { method: "POST", headers: { Authorization: `Bearer ${key}` }, body: form, timeoutMs: 30000 });
    if (!res.ok) throw new FetchError(`openai stt ${res.status}`, res.status);
    return ((await res.json()) as { text?: string }).text?.trim() ?? "";
  },
});

const deepgramStt = (key: string, model: string): SttProvider => ({
  id: "deepgram",
  async transcribe(audio, mime, language) {
    const params = new URLSearchParams({ model, language, smart_format: "true", punctuate: "true" });
    const res = await fetchWithTimeout(`https://api.deepgram.com/v1/listen?${params}`, {
      method: "POST",
      headers: { Authorization: `Token ${key}`, "Content-Type": mime },
      body: new Uint8Array(audio),
      timeoutMs: 30000,
    });
    if (!res.ok) throw new FetchError(`deepgram ${res.status}`, res.status);
    const data = (await res.json()) as { results?: { channels?: { alternatives?: { transcript?: string }[] }[] } };
    return data.results?.channels?.[0]?.alternatives?.[0]?.transcript?.trim() ?? "";
  },
});

// Licensed stock voices. None of them imitates a specific actor or film character.
const OPENAI_VOICES = [
  { id: "coral", label: "Coral", note: "тёплый, бархатный женский — по умолчанию для «Бархатного»" },
  { id: "shimmer", label: "Shimmer", note: "мягкий, нежный женский" },
  { id: "sage", label: "Sage", note: "спокойный, низкий женский" },
  { id: "nova", label: "Nova", note: "яркий женский" },
  { id: "onyx", label: "Onyx", note: "глубокий спокойный мужской — по умолчанию для «Дворецкого»" },
  { id: "ash", label: "Ash", note: "уверенный мужской" },
  { id: "echo", label: "Echo", note: "мягкий мужской" },
  { id: "fable", label: "Fable", note: "выразительный, британский оттенок" },
  { id: "alloy", label: "Alloy", note: "нейтральный" },
];
const OPENAI_DEFAULT: Record<VoiceStyle, string> = { velvet: "coral", butler: "onyx", neutral: "alloy" };

const openaiTts = (key: string, model: string, envVoice: string): TtsProvider => ({
  id: "openai",
  voices: OPENAI_VOICES,
  async synthesize(text, opts) {
    const style = opts.style ?? "velvet";
    const voice = OPENAI_VOICES.some((v) => v.id === opts.voice) ? opts.voice! : envVoice || OPENAI_DEFAULT[style];
    const speed = Math.min(2, Math.max(0.5, opts.speed * STYLE_SPEED[style]));
    const res = await fetchWithTimeout("https://api.openai.com/v1/audio/speech", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model, voice, input: text, response_format: "mp3", speed, ...(model.includes("gpt-4o") ? { instructions: STYLE_INSTRUCTIONS[style] } : {}) }),
      timeoutMs: 30000,
      signal: opts.signal,
    });
    if (!res.ok || !res.body) throw new FetchError(`openai tts ${res.status}`, res.status);
    return { body: res.body, mime: "audio/mpeg" };
  },
});

// ElevenLabs premade voices (available on every account under ElevenLabs' license).
const ELEVEN_VOICES = [
  { id: "XB0fDUnXU5powFLqnjbZ", label: "Charlotte", note: "обольстительный, бархатный женский — по умолчанию для «Бархатного»" },
  { id: "pFZP5JQG7iQjIQuC4Bku", label: "Lily", note: "тёплый, бархатистый британский женский" },
  { id: "EXAVITQu4vr4xnSDxMaL", label: "Sarah", note: "мягкий женский" },
  { id: "XrExE9yKIg1WjnnlVkGX", label: "Matilda", note: "дружелюбный женский" },
  { id: "onwK4e9ZLuTAKqWW03F9", label: "Daniel", note: "глубокий британский мужской — по умолчанию для «Дворецкого»" },
  { id: "JBFqnCBsd6RMkjVDRZzb", label: "George", note: "тёплый британский мужской" },
  { id: "nPczCjzI2devNBz1zQrb", label: "Brian", note: "глубокий спокойный мужской" },
  { id: "pqHfZKP75CvOlQylNhV4", label: "Bill", note: "уверенный мужской" },
];
const ELEVEN_DEFAULT: Record<VoiceStyle, string> = { velvet: "XB0fDUnXU5powFLqnjbZ", butler: "onwK4e9ZLuTAKqWW03F9", neutral: "EXAVITQu4vr4xnSDxMaL" };
/** Lower stability + more style = more expressive, breathier delivery. */
const ELEVEN_SETTINGS: Record<VoiceStyle, { stability: number; similarity_boost: number; style: number }> = {
  velvet: { stability: 0.32, similarity_boost: 0.8, style: 0.45 },
  butler: { stability: 0.55, similarity_boost: 0.75, style: 0.15 },
  neutral: { stability: 0.6, similarity_boost: 0.75, style: 0 },
};

const elevenTts = (key: string, model: string, envVoice: string): TtsProvider => ({
  id: "elevenlabs",
  voices: ELEVEN_VOICES,
  async synthesize(text, opts) {
    const style = opts.style ?? "velvet";
    const voice = opts.voice && /^[A-Za-z0-9]{10,40}$/.test(opts.voice) ? opts.voice : envVoice || ELEVEN_DEFAULT[style];
    const speed = Math.min(1.2, Math.max(0.7, opts.speed * STYLE_SPEED[style]));
    const res = await fetchWithTimeout(`https://api.elevenlabs.io/v1/text-to-speech/${voice}/stream?output_format=mp3_44100_64&optimize_streaming_latency=3`, {
      method: "POST",
      headers: { "xi-api-key": key, "Content-Type": "application/json", Accept: "audio/mpeg" },
      body: JSON.stringify({ text, model_id: model, ...(model.includes("v2_5") ? { language_code: opts.language } : {}), voice_settings: { ...ELEVEN_SETTINGS[style], speed } }),
      timeoutMs: 30000,
      signal: opts.signal,
    });
    if (!res.ok || !res.body) throw new FetchError(`elevenlabs ${res.status}`, res.status);
    return { body: res.body, mime: "audio/mpeg" };
  },
});

export function createStt(cfg: Config): SttProvider | null {
  if (cfg.stt.provider === "openai" && cfg.keys.openai) return openaiStt(cfg.keys.openai, cfg.stt.model);
  if (cfg.stt.provider === "deepgram" && cfg.keys.deepgram) return deepgramStt(cfg.keys.deepgram, cfg.stt.model);
  return null;
}

export function createTts(cfg: Config): TtsProvider | null {
  if (cfg.tts.provider === "elevenlabs" && cfg.keys.elevenlabs) return elevenTts(cfg.keys.elevenlabs, cfg.tts.model, cfg.tts.defaultVoice);
  if (cfg.tts.provider === "openai" && cfg.keys.openai) return openaiTts(cfg.keys.openai, cfg.tts.model, cfg.tts.defaultVoice);
  return null;
}
