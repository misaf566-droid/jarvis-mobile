import type { z } from "zod";
import type { Config } from "../config";
import type { Db } from "../db";
import type { SearchProvider } from "../services/search";
import type { Notifier } from "../services/push";
import type { Platform } from "../../shared/apps";
import type { ClientAction, Profile, Source, Task } from "../../shared/types";

export interface Services {
  search: SearchProvider | null;
  notifier: Notifier;
  onTaskCompleted(userId: string, task: Task): Promise<void>;
}

export interface ToolContext {
  db: Db;
  userId: string;
  config: Config;
  profile: Profile;
  setProfile(p: Profile): void;
  services: Services;
  conversationId: string | null;
  /** ISO time the current user message was received; used to guard confirmations. */
  turnStartedAt: string;
  platform: Platform;
  mode: "ai" | "basic";
}

export interface ToolResult {
  ok: boolean;
  /** What the model sees. */
  content: string;
  /** Short human summary for the UI / action log. */
  summary: string;
  actions?: ClientAction[];
  sources?: Source[];
  invalidate?: string[];
  profileChanged?: boolean;
}

export interface Confirmation {
  title: string;
  details: string[];
}

export interface ToolDef<S extends z.ZodType = z.ZodType> {
  name: string;
  /** Present-tense Russian label shown while the tool runs ("Создаю задачу"). */
  label: string;
  description: string;
  schema: S;
  /** When it returns a confirmation, the call is held until the user approves it. */
  confirm?: (input: z.infer<S>, ctx: ToolContext) => Promise<Confirmation | null>;
  run: (input: z.infer<S>, ctx: ToolContext) => Promise<ToolResult>;
}

export function defineTool<S extends z.ZodType>(def: ToolDef<S>): ToolDef<S> {
  return def;
}

export const ok = (content: string, summary: string, extra: Partial<ToolResult> = {}): ToolResult => ({ ok: true, content, summary, ...extra });
export const fail = (content: string, summary = content): ToolResult => ({ ok: false, content, summary });
