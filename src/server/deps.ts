import type { Config } from "./config";
import type { Db } from "./db";
import type { ChatProvider } from "./ai/types";
import type { SearchProvider } from "./services/search";
import type { Notifier } from "./services/push";
import type { SttProvider, TtsProvider } from "./services/voice";
import type { Scheduler } from "./automations/scheduler";
import type { RateLimiter } from "./http";
import type { Capabilities, Profile } from "../shared/types";
import type { ToolContext } from "./tools/types";
import type { Platform } from "../shared/apps";

export interface Deps {
  config: Config;
  db: Db;
  provider: ChatProvider | null;
  search: SearchProvider | null;
  notifier: Notifier;
  stt: SttProvider | null;
  tts: TtsProvider | null;
  scheduler: Scheduler;
  limiter: RateLimiter;
}

export function capabilities(d: Deps): Capabilities {
  return {
    ai: { available: !!d.provider, provider: d.provider?.id ?? null, model: d.provider?.model ?? null, vision: !!d.provider?.vision },
    search: { available: !!d.search, provider: d.search?.id ?? null },
    stt: { available: !!d.stt, provider: d.stt?.id ?? null },
    tts: { available: !!d.tts, provider: d.tts?.id ?? null, voices: d.tts?.voices ?? [] },
    push: { available: !!d.notifier.publicKey, publicKey: d.notifier.publicKey },
    weather: { available: d.config.weather.enabled },
    maxUploadMb: d.config.maxUploadMb,
  };
}

export function platformFrom(ua: string | undefined, hint?: string): Platform {
  if (hint === "ios" || hint === "android" || hint === "other") return hint;
  const u = ua ?? "";
  if (/iPhone|iPad|iPod/i.test(u) || (/Macintosh/.test(u) && /Mobile/.test(u))) return "ios";
  if (/Android/i.test(u)) return "android";
  return "other";
}

export function toolContext(d: Deps, opts: { userId: string; profile: Profile; conversationId: string | null; platform: Platform; mode: "ai" | "basic"; turnStartedAt?: string }): ToolContext {
  const ctx: ToolContext = {
    db: d.db,
    userId: opts.userId,
    config: d.config,
    profile: opts.profile,
    setProfile(p) {
      ctx.profile = p;
    },
    services: { search: d.search, notifier: d.notifier, onTaskCompleted: (uid, task) => d.scheduler.onTaskCompleted(uid, task) },
    conversationId: opts.conversationId,
    turnStartedAt: opts.turnStartedAt ?? new Date().toISOString(),
    platform: opts.platform,
    mode: opts.mode,
  };
  return ctx;
}
