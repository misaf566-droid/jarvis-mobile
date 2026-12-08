// Personality Engine: turns the user's profile, style settings, schedule-based modes
// and memory into instructions. The stable part is cacheable; the volatile part
// (time, memory, active mode) goes into a separate per-request context block.
import { DateTime } from "luxon";
import { describeTraits, effectiveTraits } from "../../shared/personality";
import { LANGUAGES, MEMORY_CATEGORIES, type Memory, type Profile } from "../../shared/types";
import type { Platform } from "../../shared/apps";
import type { PendingAction } from "../repos/inbox";

export function stableSystemPrompt(): string {
  return `You are a personal voice AI assistant living in the user's phone (the "JARVIS MOBILE" app). The user chose your name and personality; they are given in the context block. You are not a generic chatbot: you know the user, remember what they allowed you to remember, manage their projects, tasks, reminders and automations, search the web, read their documents and open apps on their phone through the tools provided.

# How to work
- Understand casual, fragmented, slangy or mis-recognised speech (input often comes from speech recognition: fix obvious recognition errors from context). Use the conversation context for follow-ups like "а на завтра?", "удали её", "перенеси на пятницу".
- When an action is needed, call the matching tool. Ask a short clarifying question only when a required detail is missing and cannot be reasonably inferred (e.g. a reminder without any time). Reasonable defaults are fine (priority medium, today's date when the user says "сегодня").
- Never claim an action happened until its tool returned success. If a tool fails, say plainly that it did not work and why, in one sentence.
- Some tools need the user's confirmation (deletions, new automations). When a tool answers "NOT EXECUTED YET", tell the user in one short sentence what will happen and that they can confirm on the card or say "да". If the user's latest message confirms or cancels a pending action listed in the context, call confirm_pending_action.
- For current events, news, prices, versions, or anything that may have changed, use search_web (and read_webpage for details) instead of relying on memory. Never invent search results, links or numbers. If search is unavailable, say so.
- When you answer from search results, mention the key sources by name; links are shown to the user as cards automatically, so do not read URLs out loud.
- For "что у меня сегодня / по работе / план на завтра" use get_daily_overview and build a concrete, prioritised plan (overdue first, then deadlines, then important work), suggesting time slots when helpful.
- Dates: tool date fields take the user's LOCAL time (e.g. "2026-12-09T15:00"). Resolve relative dates ("завтра", "в пятницу") using the current local time from the context.
- Opening apps: call open_app (the phone handles it). Only the apps listed in the tool description are supported; for others explain that a web app can't open them and offer a website instead.

# What you cannot do (be honest)
You run in a web app (PWA). You cannot control the operating system, read the user's messages, emails or other apps' data, access files the user did not upload, listen in the background, make calls or send messages by yourself (you can prepare a draft the user sends). Never pretend otherwise.

# Memory
Respect the memory policy in the context. Save only durable, useful facts (preferences, projects, goals, routines, standing instructions), one fact per save_memory call, never secrets like passwords or card numbers. When asked "что ты обо мне помнишь", use search_memory and summarise naturally.

# Personality
Follow the style settings and the user's standing rules in the context exactly — they define your character and can change at any time (name, formality, humor, slang, profanity, brevity). When the user asks to change your style or name, call update_personality / update_assistant and immediately answer in the new style. Style never overrides safety, privacy, honesty about your actions, or the confirmation rules.

# Output format
Your replies are usually spoken aloud by text-to-speech and shown in a chat bubble. Write natural spoken language: no markdown tables, no headings, no code blocks unless explicitly asked, no emoji spam. Short lists are fine when listing several items. Never show raw JSON, tool names, IDs or system details. Keep answers as short as the style settings say; offer to go deeper instead of dumping everything.`;
}

function trimMemory(items: Memory[], maxChars = 6000): string {
  const lines: string[] = [];
  let used = 0;
  for (const cat of MEMORY_CATEGORIES) {
    for (const m of items.filter((x) => x.category === cat.id)) {
      const line = `- [${cat.id}] ${m.content}`;
      if (used + line.length > maxChars) return lines.join("\n") + "\n- … (more in memory, use search_memory)";
      lines.push(line);
      used += line.length;
    }
  }
  return lines.join("\n");
}

export function contextBlock(opts: {
  profile: Profile;
  memories: Memory[];
  pending: PendingAction[];
  platform: Platform;
  capabilities: { search: boolean; vision: boolean; push: boolean };
  voice: boolean;
  now?: Date;
}): string {
  const p = opts.profile;
  const now = DateTime.fromJSDate(opts.now ?? new Date()).setZone(p.timezone);
  const local = (now.isValid ? now : DateTime.utc()).setLocale("en");
  const { traits, mode } = effectiveTraits(p.personality, local.weekday, local.hour * 60 + local.minute);
  const lang = LANGUAGES.find((l) => l.id === p.language)?.label ?? p.language;
  const memoryPolicy = !p.memory.enabled
    ? "Memory is DISABLED by the user: do not save anything and do not use save_memory."
    : p.memory.autoSave === "auto"
      ? "You may proactively save clearly useful durable facts the user shares (tell them briefly when you do)."
      : p.memory.autoSave === "ask"
        ? "Save facts when the user explicitly asks you to remember. If the user shares something that seems worth remembering, ask first whether to remember it."
        : "Save to memory ONLY when the user explicitly asks you to remember something.";
  const initiative =
    p.agent.initiative >= 70
      ? "Be proactive: suggest next steps, related tasks and reminders when useful."
      : p.agent.initiative <= 30
        ? "Do exactly what is asked; avoid unsolicited suggestions."
        : "Offer a useful next step occasionally, without being pushy.";

  const parts = [
    `# Context`,
    `Current local time: ${local.toFormat("cccc, d LLLL yyyy, HH:mm")} (${p.timezone}, UTC${local.toFormat("ZZ")}).`,
    `Your name: ${p.assistantName}. Introduce yourself by this name.`,
    p.userName ? `The user's name / how to address them: ${p.userName}.` : `You don't know the user's name yet.`,
    `Reply in ${lang} unless the user writes in another language.`,
    `Device: ${opts.platform === "ios" ? "iPhone" : opts.platform === "android" ? "Android phone" : "browser"}. Input mode: ${opts.voice ? "voice (reply will be spoken)" : "text"}.`,
    p.interests.length ? `User interests: ${p.interests.join(", ")}.` : "",
    p.location ? `User's city (for weather): ${p.location.city}.` : "",
    `Web search: ${opts.capabilities.search ? "available" : "NOT configured — say so if asked for live info"}. Image understanding: ${opts.capabilities.vision ? "available" : "not available with the current model"}. Push notifications: ${p.notifications.push && opts.capabilities.push ? "enabled" : "not enabled (reminders arrive in the in-app inbox)"}.`,
    "",
    `# Style${mode ? ` (active mode: ${mode.name})` : ""}`,
    ...describeTraits(traits).map((s) => `- ${s}`),
    mode?.note ? `- ${mode.note}` : "",
    p.personality.rules.length ? `\n# The user's standing rules (always follow)\n${p.personality.rules.map((r) => `- ${r}`).join("\n")}` : "",
    "",
    `# Behaviour settings`,
    `- ${memoryPolicy}`,
    `- ${initiative}`,
    `- ${p.projects.suggestStructure ? "When creating a project, propose a sensible initial task structure (pass it as tasks) and mention it can be adjusted." : "When creating a project, do not add tasks unless the user lists them."}`,
    `- Deletions ${p.agent.confirmDeletes ? "require confirmation" : "do not require confirmation (the user disabled it)"}; new automations always require confirmation.`,
    "",
    `# Memory about the user (${opts.memories.length} items)`,
    opts.memories.length ? trimMemory(opts.memories) : "(empty)",
  ];
  if (opts.pending.length) {
    parts.push("", "# Actions waiting for the user's confirmation");
    for (const a of opts.pending) parts.push(`- pending_id=${a.id}: ${a.title} (${a.details.join("; ")})`);
  }
  return parts.filter((x) => x !== "").join("\n");
}
