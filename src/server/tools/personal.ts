// Memory, assistant identity and the Personality Engine.
import { z } from "zod";
import { PRESETS } from "../../shared/personality";
import { MEMORY_CATEGORIES, type Profile } from "../../shared/types";
import * as mem from "../repos/memory";
import { patchProfile } from "../repos/users";
import { memoryCategory, traitsSchema } from "../validation";
import { defineTool, fail, ok, type ToolContext } from "./types";

async function applyProfilePatch(ctx: ToolContext, patch: Partial<Profile> | Record<string, unknown>): Promise<Profile> {
  const next = await ctx.db.asUser(ctx.userId, (q) => patchProfile(q, ctx.userId, patch));
  ctx.setProfile(next);
  return next;
}

const catLabel = (c: string) => MEMORY_CATEGORIES.find((x) => x.id === c)?.label ?? c;

export const personalTools = [
  defineTool({
    name: "save_memory",
    label: "Запоминаю",
    description:
      "Save a durable fact about the user to long-term memory (only things the user wants remembered: preferences, projects, goals, routines, rules, important info). One concise fact per call, written in the third person about the user (e.g. 'Занимается разработкой сайтов').",
    schema: z.object({ content: z.string().trim().min(2).max(600), category: memoryCategory }),
    async run(input, ctx) {
      if (!ctx.profile.memory.enabled) return fail("Память отключена пользователем в настройках — ничего не сохранено.", "Память отключена");
      const { memory, duplicate } = await ctx.db.asUser(ctx.userId, (q) => mem.createMemory(q, ctx.userId, { category: input.category, content: input.content, source: "assistant" }));
      return ok(
        duplicate ? `Already remembered: "${memory.content}".` : `Saved to memory (${memory.category}): "${memory.content}".`,
        duplicate ? `Уже было в памяти: «${memory.content}»` : `Запомнил (${catLabel(memory.category)}): «${memory.content}»`,
        { invalidate: ["memory"] },
      );
    },
  }),
  defineTool({
    name: "search_memory",
    label: "Вспоминаю",
    description: "Search long-term memory. Leave query empty to list everything remembered (for 'что ты обо мне помнишь').",
    schema: z.object({ query: z.string().max(200).optional(), category: memoryCategory.optional() }),
    async run(input, ctx) {
      if (!ctx.profile.memory.enabled) return fail("Память отключена пользователем.", "Память отключена");
      const items = await ctx.db.asUser(ctx.userId, (q) => mem.listMemories(q, ctx.userId, { search: input.query || undefined, category: input.category, limit: 200 }));
      return ok(JSON.stringify(items.slice(0, 80).map((m) => ({ id: m.id, category: m.category, content: m.content }))), `Найдено в памяти: ${items.length}`);
    },
  }),
  defineTool({
    name: "update_memory",
    label: "Исправляю память",
    description: "Correct or recategorise one memory entry (by id from search_memory).",
    schema: z.object({ memory_id: z.string().min(1), content: z.string().trim().min(2).max(600).optional(), category: memoryCategory.optional() }),
    async run(input, ctx) {
      const m = await ctx.db.asUser(ctx.userId, (q) => mem.updateMemory(q, ctx.userId, input.memory_id, { content: input.content, category: input.category }));
      if (!m) return fail("Запись памяти не найдена.");
      return ok(`Memory updated: "${m.content}".`, `Обновил память: «${m.content}»`, { invalidate: ["memory"] });
    },
  }),
  defineTool({
    name: "delete_memory",
    label: "Забываю",
    description: "Delete one memory entry by id (from search_memory) when the user asks to forget something.",
    schema: z.object({ memory_id: z.string().min(1) }),
    async confirm(input, ctx) {
      if (!ctx.profile.agent.confirmDeletes) return null;
      const m = await ctx.db.asUser(ctx.userId, (q) => mem.getMemory(q, ctx.userId, input.memory_id));
      return m ? { title: "Удалить из памяти?", details: [`«${m.content}»`] } : null;
    },
    async run(input, ctx) {
      const m = await ctx.db.asUser(ctx.userId, (q) => mem.getMemory(q, ctx.userId, input.memory_id));
      if (!m) return fail("Запись памяти не найдена.");
      await ctx.db.asUser(ctx.userId, (q) => mem.deleteMemory(q, ctx.userId, m.id));
      return ok(`Forgot: "${m.content}".`, `Забыл: «${m.content}»`, { invalidate: ["memory"] });
    },
  }),
  defineTool({
    name: "update_assistant",
    label: "Меняю настройки помощника",
    description:
      "Change the assistant's identity: its name (when the user renames you, e.g. 'называй себя Людмила'), how to address the user, conversation language (ru, en, uk, de, es, fr), the user's city (for weather), and the user's interests.",
    schema: z.object({
      assistant_name: z.string().trim().min(1).max(40).optional(),
      user_name: z.string().trim().min(1).max(60).optional(),
      language: z.enum(["ru", "en", "uk", "de", "es", "fr"]).optional(),
      city: z.string().trim().min(2).max(100).optional(),
      add_interests: z.array(z.string().trim().min(1).max(80)).max(10).optional(),
    }),
    async run(input, ctx) {
      const patch: Record<string, unknown> = {};
      const changes: string[] = [];
      if (input.assistant_name) {
        patch.assistantName = input.assistant_name;
        changes.push(`имя помощника: ${input.assistant_name}`);
      }
      if (input.user_name) {
        patch.userName = input.user_name;
        changes.push(`обращение: ${input.user_name}`);
      }
      if (input.language) {
        patch.language = input.language;
        changes.push(`язык: ${input.language}`);
      }
      if (input.add_interests?.length) {
        patch.interests = [...new Set([...ctx.profile.interests, ...input.add_interests])].slice(0, 30);
        changes.push(`интересы: ${input.add_interests.join(", ")}`);
      }
      if (input.city) {
        try {
          const { geocode } = await import("../services/weather");
          const place = await geocode(input.city, ctx.profile.language);
          if (!place) return fail(`Город «${input.city}» не найден.`);
          patch.location = { city: place.name, lat: place.lat, lon: place.lon };
          changes.push(`город: ${place.name}`);
        } catch {
          return fail("Сервис геокодинга недоступен — город не сохранён.");
        }
      }
      if (!changes.length) return fail("Нечего менять.");
      const next = await applyProfilePatch(ctx, patch);
      return ok(`Profile updated. Assistant name is now "${next.assistantName}".`, `Настройки обновлены — ${changes.join(", ")}`, { profileChanged: true, invalidate: ["me"] });
    },
  }),
  defineTool({
    name: "update_personality",
    label: "Настраиваю характер",
    description: `Adapt your communication style when the user asks (e.g. 'общайся как друг', 'можешь материться', 'отвечай короче', 'будь серьёзным когда мы о работе').
- preset: ${PRESETS.map((p) => `${p.id} (${p.name})`).join(", ")}
- traits: 0..100 values for formality, humor, friendliness, directness, energy, sarcasm, slang, profanity, professionalism, verbosity (only the ones that change)
- add_rules / remove_rules: free-form standing instructions, e.g. 'Будь серьёзным и кратким, когда обсуждаем работу'
- work_mode: set a schedule-based style (e.g. businesslike during work hours).`,
    schema: z.object({
      preset: z.enum(PRESETS.map((p) => p.id) as [string, ...string[]]).optional(),
      traits: traitsSchema.partial().optional(),
      add_rules: z.array(z.string().trim().min(3).max(400)).max(5).optional(),
      remove_rules: z.array(z.string().max(400)).max(10).optional(),
      work_mode: z
        .object({
          enabled: z.boolean(),
          start: z.string().regex(/^\d{2}:\d{2}$/).default("09:00"),
          end: z.string().regex(/^\d{2}:\d{2}$/).default("18:00"),
          days: z.array(z.number().int().min(1).max(7)).default([1, 2, 3, 4, 5]),
          traits: traitsSchema.partial().default({ professionalism: 90, verbosity: 20, humor: 15, slang: 5, profanity: 0 }),
        })
        .optional(),
    }),
    async run(input, ctx) {
      const cur = ctx.profile.personality;
      let traits = { ...cur.traits };
      let preset = cur.preset;
      if (input.preset) {
        const p = PRESETS.find((x) => x.id === input.preset)!;
        traits = { ...p.traits };
        preset = p.id;
      }
      if (input.traits && Object.keys(input.traits).length) {
        traits = { ...traits, ...input.traits };
        preset = input.preset ?? null;
      }
      let rules = [...cur.rules];
      if (input.remove_rules?.length) {
        const rm = input.remove_rules.map((r) => r.toLowerCase());
        rules = rules.filter((r) => !rm.some((x) => r.toLowerCase().includes(x) || x.includes(r.toLowerCase())));
      }
      for (const r of input.add_rules ?? []) if (!rules.some((x) => x.toLowerCase() === r.toLowerCase())) rules.push(r);
      let modes = cur.modes;
      if (input.work_mode) {
        const others = modes.filter((m) => m.id !== "work");
        modes = input.work_mode.enabled
          ? [...others, { id: "work", name: "Рабочее время", days: input.work_mode.days, start: input.work_mode.start, end: input.work_mode.end, traits: input.work_mode.traits, enabled: true }]
          : others;
      }
      const next = await applyProfilePatch(ctx, { personality: { preset, traits, rules: rules.slice(0, 40), modes } });
      const changed = [
        input.preset ? `стиль «${PRESETS.find((p) => p.id === input.preset)?.name}»` : null,
        input.traits ? `параметры: ${Object.keys(input.traits).join(", ")}` : null,
        input.add_rules?.length ? `правила +${input.add_rules.length}` : null,
        input.remove_rules?.length ? `правила −${input.remove_rules.length}` : null,
        input.work_mode ? (input.work_mode.enabled ? `рабочий режим ${input.work_mode.start}–${input.work_mode.end}` : "рабочий режим выключен") : null,
      ].filter(Boolean);
      return ok(
        `Personality updated: ${JSON.stringify({ traits: next.personality.traits, rules: next.personality.rules })}. Use the new style starting with this reply.`,
        `Характер обновлён: ${changed.join(", ") || "без изменений"}`,
        { profileChanged: true, invalidate: ["me"] },
      );
    },
  }),
];
