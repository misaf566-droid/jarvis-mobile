import { z } from "zod";

const trait = z.number().min(0).max(100);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const traitsSchema = z.object({
  formality: trait,
  humor: trait,
  friendliness: trait,
  directness: trait,
  energy: trait,
  sarcasm: trait,
  slang: trait,
  profanity: trait,
  professionalism: trait,
  verbosity: trait,
});

export const personalityModeSchema = z.object({
  id: z.string().min(1).max(40),
  name: z.string().min(1).max(60),
  days: z.array(z.number().int().min(1).max(7)).max(7),
  start: hhmm,
  end: hhmm,
  traits: traitsSchema.partial(),
  note: z.string().max(300).optional(),
  enabled: z.boolean(),
});

export const profileSchema = z.object({
  assistantName: z.string().trim().min(1).max(40),
  userName: z.string().trim().min(1).max(60).nullable(),
  language: z.enum(["ru", "en", "uk", "de", "es", "fr"]),
  timezone: z.string().min(1).max(64),
  personality: z.object({
    preset: z.string().max(40).nullable(),
    traits: traitsSchema,
    rules: z.array(z.string().trim().min(1).max(400)).max(40),
    modes: z.array(personalityModeSchema).max(8),
  }),
  voice: z.object({
    style: z.enum(["velvet", "butler", "neutral"]),
    tts: z.enum(["auto", "server", "neural", "browser", "off"]),
    stt: z.enum(["auto", "server", "browser"]),
    serverVoice: z.string().max(80).nullable(),
    browserVoice: z.string().max(200).nullable(),
    rate: z.number().min(0.5).max(2),
    pitch: z.number().min(0).max(2),
    autoSpeak: z.boolean(),
    continuous: z.boolean(),
  }),
  memory: z.object({ enabled: z.boolean(), autoSave: z.enum(["ask", "auto", "explicit"]) }),
  agent: z.object({ initiative: trait, confirmDeletes: z.boolean() }),
  projects: z.object({ suggestStructure: z.boolean(), showCompleted: z.boolean() }),
  notifications: z.object({ push: z.boolean(), taskReminders: z.boolean() }),
  appearance: z.object({
    accent: z.enum(["emerald", "cyan", "violet", "amber", "rose"]),
    motion: z.enum(["full", "reduced"]),
    haptics: z.boolean(),
  }),
  location: z.object({ city: z.string().max(100), lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) }).nullable(),
  interests: z.array(z.string().trim().min(1).max(80)).max(30),
  onboarding: z.object({ status: z.enum(["pending", "done", "skipped"]), step: z.number().int().min(0).max(50) }),
});

export const memoryCategory = z.enum(["personal", "preferences", "projects", "work", "routines", "instructions", "important"]);
export const priority = z.enum(["low", "medium", "high", "urgent"]);
export const taskStatus = z.enum(["todo", "in_progress", "done"]);
export const projectStatus = z.enum(["planned", "active", "paused", "done"]);

export const triggerSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("once"), at: z.string().min(10) }),
  z.object({ type: z.literal("daily"), time: hhmm, days: z.array(z.number().int().min(1).max(7)).min(1).max(7).optional() }),
  z.object({ type: z.literal("weekly"), time: hhmm, days: z.array(z.number().int().min(1).max(7)).min(1).max(7) }),
  z.object({ type: z.literal("interval"), minutes: z.number().int().min(15).max(10080) }),
  z.object({ type: z.literal("task_completed"), projectId: z.string().nullable().optional() }),
  z.object({ type: z.literal("task_due"), minutesBefore: z.number().int().min(0).max(10080) }),
]);

export const actionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("notify"), title: z.string().trim().min(1).max(120), body: z.string().max(500), url: z.string().max(500).optional() }),
  z.object({ type: z.literal("briefing"), scope: z.enum(["today", "tomorrow"]) }),
  z.object({
    type: z.literal("create_task"),
    title: z.string().trim().min(1).max(200),
    projectId: z.string().nullable().optional(),
    dueInHours: z.number().min(0).max(720).optional(),
  }),
]);

export const emailSchema = z.string().trim().toLowerCase().max(200).pipe(z.email("Некорректный email"));
export const passwordSchema = z.string().min(8, "Пароль должен быть не короче 8 символов").max(200);
