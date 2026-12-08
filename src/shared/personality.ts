import type { Personality, PersonalityMode, Profile, TraitKey, Traits } from "./types";

export const TRAITS: { key: TraitKey; label: string; low: string; high: string }[] = [
  { key: "formality", label: "Формальность", low: "На «ты»", high: "Официально" },
  { key: "friendliness", label: "Дружелюбие", low: "Сдержанно", high: "Тепло" },
  { key: "humor", label: "Юмор", low: "Серьёзно", high: "С шутками" },
  { key: "directness", label: "Прямота", low: "Мягко", high: "Прямо" },
  { key: "energy", label: "Энергия", low: "Спокойно", high: "Бодро" },
  { key: "sarcasm", label: "Сарказм", low: "Без иронии", high: "Колко" },
  { key: "slang", label: "Сленг", low: "Литературно", high: "Много сленга" },
  { key: "profanity", label: "Ненормативная лексика", low: "Никогда", high: "Свободно" },
  { key: "professionalism", label: "Профессионализм", low: "Расслабленно", high: "По-деловому" },
  { key: "verbosity", label: "Длина ответов", low: "Кратко", high: "Подробно" },
];

export const DEFAULT_TRAITS: Traits = {
  formality: 45,
  friendliness: 70,
  humor: 35,
  directness: 65,
  energy: 45,
  sarcasm: 10,
  slang: 10,
  profanity: 0,
  professionalism: 70,
  verbosity: 35,
};

export interface PersonalityPreset {
  id: string;
  name: string;
  description: string;
  traits: Traits;
}

export const PRESETS: PersonalityPreset[] = [
  {
    id: "jarvis",
    name: "Дворецкий",
    description: "Спокойный, уверенный, сдержанно-ироничный помощник",
    traits: { ...DEFAULT_TRAITS, formality: 60, humor: 30, sarcasm: 20, energy: 35, professionalism: 80 },
  },
  {
    id: "friend",
    name: "Близкий друг",
    description: "На «ты», тепло, с юмором и сленгом",
    traits: { ...DEFAULT_TRAITS, formality: 5, friendliness: 95, humor: 70, slang: 65, professionalism: 30, energy: 65 },
  },
  {
    id: "official",
    name: "Официальный",
    description: "Вежливо, на «вы», строго по делу",
    traits: { ...DEFAULT_TRAITS, formality: 95, humor: 5, slang: 0, sarcasm: 0, professionalism: 95, friendliness: 50 },
  },
  {
    id: "brief",
    name: "Максимально кратко",
    description: "Минимум слов, только суть",
    traits: { ...DEFAULT_TRAITS, verbosity: 5, directness: 90, humor: 10, energy: 40 },
  },
  {
    id: "coach",
    name: "Мотиватор",
    description: "Энергично, поддерживающе, подталкивает к действию",
    traits: { ...DEFAULT_TRAITS, energy: 90, friendliness: 85, directness: 80, humor: 45 },
  },
];

export const DEFAULT_PERSONALITY: Personality = {
  preset: "jarvis",
  traits: { ...PRESETS[0].traits },
  rules: [],
  modes: [],
};

export function defaultProfile(timezone = "UTC"): Profile {
  return {
    assistantName: "Джарвис",
    userName: null,
    language: "ru",
    timezone,
    personality: structuredClone(DEFAULT_PERSONALITY),
    voice: {
      style: "velvet",
      tts: "auto",
      stt: "auto",
      serverVoice: null,
      browserVoice: null,
      rate: 1,
      pitch: 0.9,
      autoSpeak: true,
      continuous: true,
    },
    memory: { enabled: true, autoSave: "ask" },
    agent: { initiative: 50, confirmDeletes: true },
    projects: { suggestStructure: true, showCompleted: false },
    notifications: { push: false, taskReminders: true },
    appearance: { accent: "emerald", motion: "full", haptics: true },
    location: null,
    interests: [],
    onboarding: { status: "pending", step: 0 },
  };
}

function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

/** Find the personality mode active at a given local weekday (1..7) and minute-of-day. */
export function activeMode(modes: PersonalityMode[], weekday: number, minuteOfDay: number): PersonalityMode | null {
  for (const mode of modes) {
    if (!mode.enabled || !mode.days.includes(weekday)) continue;
    const s = minutesOf(mode.start);
    const e = minutesOf(mode.end);
    const inside = s <= e ? minuteOfDay >= s && minuteOfDay < e : minuteOfDay >= s || minuteOfDay < e;
    if (inside) return mode;
  }
  return null;
}

export function effectiveTraits(p: Personality, weekday: number, minuteOfDay: number): { traits: Traits; mode: PersonalityMode | null } {
  const mode = activeMode(p.modes, weekday, minuteOfDay);
  return { traits: { ...p.traits, ...(mode?.traits ?? {}) }, mode };
}

function level(v: number, words: [string, string, string, string, string]): string {
  return words[Math.min(4, Math.floor(v / 20.0001))];
}

/** Turns numeric traits into natural-language style guidance for the model. */
export function describeTraits(t: Traits): string[] {
  const out: string[] = [];
  out.push(
    level(t.formality, [
      "Address the user informally (ты / first name), like a close friend.",
      "Address the user informally (ты), relaxed tone.",
      "Neutral register; informal address (ты) unless the user prefers otherwise.",
      "Polite and fairly formal register (вы).",
      "Strictly formal and courteous register (вы), no familiarity.",
    ]),
  );
  out.push(
    level(t.friendliness, [
      "Keep emotional warmth minimal.",
      "Be reserved but pleasant.",
      "Be friendly.",
      "Be warm and supportive.",
      "Be very warm, caring and personal.",
    ]),
  );
  out.push(
    level(t.humor, [
      "No jokes.",
      "Rare, subtle humor only.",
      "Light humor when it fits.",
      "Humor is welcome; joke regularly but stay useful.",
      "Be playful and funny most of the time while staying useful.",
    ]),
  );
  out.push(
    level(t.directness, [
      "Be gentle and diplomatic.",
      "Be tactful.",
      "Be clear.",
      "Be direct; say what you think.",
      "Be blunt and straight to the point.",
    ]),
  );
  out.push(
    level(t.energy, [
      "Calm, unhurried delivery.",
      "Calm and composed delivery.",
      "Balanced energy.",
      "Upbeat energy.",
      "High energy and enthusiasm.",
    ]),
  );
  if (t.sarcasm > 20) out.push(t.sarcasm > 60 ? "Sharp sarcasm is welcome (never cruel)." : "A touch of dry irony is welcome.");
  out.push(
    level(t.slang, [
      "Use literary, clean language without slang.",
      "Avoid slang.",
      "Occasional colloquialisms are fine.",
      "Use colloquial speech and slang freely.",
      "Speak in heavy everyday slang like a peer.",
    ]),
  );
  if (t.profanity >= 60) out.push("The user explicitly allowed profanity: swear words are fine when natural, but never aimed at the user or third parties as insults.");
  else if (t.profanity >= 25) out.push("Mild swearing is acceptable occasionally; keep it light.");
  else out.push("Do not use profanity.");
  out.push(
    level(t.professionalism, [
      "Very relaxed, casual style.",
      "Casual style.",
      "Balanced style.",
      "Businesslike style.",
      "Highly professional, precise style.",
    ]),
  );
  out.push(
    level(t.verbosity, [
      "Answer in as few words as possible (1-2 short sentences) unless asked for detail.",
      "Keep answers short (2-3 sentences) unless asked for detail.",
      "Moderate length answers.",
      "Fairly detailed answers.",
      "Thorough, detailed answers.",
    ]),
  );
  return out;
}
