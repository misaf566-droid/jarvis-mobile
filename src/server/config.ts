import path from "node:path";

function str(name: string, fallback = ""): string {
  const v = process.env[name];
  return v === undefined || v === "" ? fallback : v;
}
function num(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && process.env[name] !== "" && process.env[name] !== undefined ? v : fallback;
}

export interface Config {
  env: "development" | "production" | "test";
  port: number;
  host: string;
  publicUrl: string;
  dataDir: string;
  databaseUrl: string | null;
  webDist: string;
  maxUploadMb: number;
  ai: {
    provider: "anthropic" | "openai" | "gemini" | "none";
    model: string;
    effort: "low" | "medium" | "high" | "xhigh" | "max";
    anthropicKey: string;
    anthropicFallbacks: boolean;
    openaiKey: string;
    openaiBaseUrl: string;
    openaiVision: boolean;
    geminiKey: string;
  };
  search: { provider: "tavily" | "brave" | "searxng" | "duckduckgo" | "none"; tavilyKey: string; braveKey: string; searxngUrl: string };
  stt: { provider: "openai" | "deepgram" | "none"; model: string };
  tts: { provider: "openai" | "elevenlabs" | "none"; model: string; defaultVoice: string };
  keys: { openai: string; deepgram: string; elevenlabs: string };
  vapid: { publicKey: string; privateKey: string; subject: string };
  weather: { enabled: boolean };
}

export function loadConfig(overrides: Partial<Config> = {}): Config {
  const env = (str("NODE_ENV", "development") as Config["env"]) ?? "development";
  const anthropicKey = str("ANTHROPIC_API_KEY");
  const openaiKey = str("OPENAI_API_KEY");
  const openaiBaseUrl = str("OPENAI_BASE_URL");
  // Google Gemini: free tier with a key from https://aistudio.google.com/apikey
  const geminiKey = str("GEMINI_API_KEY") || str("GOOGLE_API_KEY");
  const requested = str("AI_PROVIDER").toLowerCase();
  let provider: Config["ai"]["provider"] = "none";
  if (requested === "anthropic" || requested === "openai" || requested === "gemini" || requested === "none") provider = requested;
  else if (anthropicKey) provider = "anthropic";
  else if (openaiKey || openaiBaseUrl) provider = "openai";
  else if (geminiKey) provider = "gemini";

  const defaultModel = provider === "anthropic" ? "claude-opus-5-5" : provider === "openai" ? "gpt-4.1-mini" : provider === "gemini" ? "gemini-flash-latest" : "";

  const tavilyKey = str("TAVILY_API_KEY");
  const braveKey = str("BRAVE_SEARCH_API_KEY");
  const searxngUrl = str("SEARXNG_URL");
  const reqSearch = str("SEARCH_PROVIDER").toLowerCase();
  let search: Config["search"]["provider"] = tavilyKey ? "tavily" : braveKey ? "brave" : searxngUrl ? "searxng" : "duckduckgo";
  if (["tavily", "brave", "searxng", "duckduckgo", "none"].includes(reqSearch)) search = reqSearch as Config["search"]["provider"];

  const deepgram = str("DEEPGRAM_API_KEY");
  const elevenlabs = str("ELEVENLABS_API_KEY");
  const sttOpenaiKey = str("STT_OPENAI_API_KEY", openaiKey);
  const reqStt = str("STT_PROVIDER").toLowerCase();
  let stt: Config["stt"]["provider"] = sttOpenaiKey ? "openai" : deepgram ? "deepgram" : "none";
  if (["openai", "deepgram", "none"].includes(reqStt)) stt = reqStt as Config["stt"]["provider"];

  const reqTts = str("TTS_PROVIDER").toLowerCase();
  let tts: Config["tts"]["provider"] = elevenlabs ? "elevenlabs" : openaiKey ? "openai" : "none";
  if (["openai", "elevenlabs", "none"].includes(reqTts)) tts = reqTts as Config["tts"]["provider"];

  const dataDir = path.resolve(str("DATA_DIR", "./data"));
  const cfg: Config = {
    env,
    port: num("PORT", 8787),
    host: str("HOST", "0.0.0.0"),
    publicUrl: str("PUBLIC_URL", ""),
    dataDir,
    databaseUrl: str("DATABASE_URL") || null,
    webDist: path.resolve(str("WEB_DIST", "./dist/web")),
    maxUploadMb: num("MAX_UPLOAD_MB", 15),
    ai: {
      provider,
      model: str("AI_MODEL", defaultModel),
      effort: (str("AI_EFFORT", "low") as Config["ai"]["effort"]),
      anthropicKey,
      anthropicFallbacks: str("ANTHROPIC_FALLBACKS", "default") !== "off",
      openaiKey,
      openaiBaseUrl,
      openaiVision: str("OPENAI_VISION", "true") !== "false",
      geminiKey,
    },
    search: { provider: search, tavilyKey, braveKey, searxngUrl },
    stt: {
      provider: stt,
      model: str("STT_MODEL", stt === "deepgram" ? "nova-3" : "gpt-4o-mini-transcribe"),
    },
    tts: {
      provider: tts,
      model: str("TTS_MODEL", tts === "elevenlabs" ? "eleven_flash_v2_5" : "gpt-4o-mini-tts"),
      // Empty = pick the voice from the user's voice style (Settings → Voice).
      defaultVoice: str("TTS_VOICE", ""),
    },
    keys: { openai: sttOpenaiKey || openaiKey, deepgram, elevenlabs },
    vapid: {
      publicKey: str("VAPID_PUBLIC_KEY"),
      privateKey: str("VAPID_PRIVATE_KEY"),
      subject: str("VAPID_SUBJECT", "mailto:admin@example.com"),
    },
    weather: { enabled: str("WEATHER_ENABLED", "true") !== "false" },
    ...overrides,
  };
  return cfg;
}
