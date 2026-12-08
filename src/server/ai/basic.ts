// Basic mode: a deterministic command interpreter used when no AI provider is configured
// (or as a fallback when it is unreachable). It runs the very same tools as the AI agent,
// so every action is real; it just understands a fixed set of phrasings.
import { DateTime } from "luxon";
import * as chrono from "chrono-node";
import { findApp } from "../../shared/apps";
import { PRESETS } from "../../shared/personality";
import type { ChatStreamEvent, ClientAction, MemoryCategory, PendingConfirmation, Source, Task, ToolEvent } from "../../shared/types";
import { extractiveSummary, relevantPassages } from "../files/parse";
import type { FileRecord } from "../repos/inbox";
import { openPendingForConversation } from "../repos/inbox";
import { listMemories, rankMemories } from "../repos/memory";
import { listTasks } from "../repos/work";
import { executeTool, getTool, resolvePendingAction } from "../tools";
import type { ToolContext, ToolResult } from "../tools/types";
import { formatLocal } from "../util";
import type { AgentRunResult } from "./agent";
import { parseWhen } from "../tools/when";
import { taskLine } from "../tools/work";

interface Runner {
  call(name: string, input: unknown): Promise<ToolResult & { pendingTitle?: string }>;
  say(text: string): void;
}

const lc = (s: string) => s.toLowerCase().replace(/ё/g, "е").trim();
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const clean = (s: string) => s.replace(/^[\s,.:;—-]+|[\s,.!?;—-]+$/g, "").replace(/^[«"]|[»"]$/g, "").trim();

/** Remove a leading wake word: "Джарвис, ..." / "<assistant name>, ...". */
export function stripWakeWord(text: string, assistantName: string): string {
  const names = [assistantName, "джарвис", "jarvis", "эй", "слушай", "окей"].map((n) => lc(n)).filter(Boolean);
  let t = text.trim();
  for (let i = 0; i < 2; i++) {
    const l = lc(t);
    const hit = names.find((n) => l.startsWith(n + ",") || l.startsWith(n + " ") || l === n);
    if (!hit) break;
    t = t.slice(hit.length).replace(/^[\s,!.]+/, "");
  }
  return t;
}

function guessCategory(text: string): MemoryCategory {
  const t = lc(text);
  if (/проект/.test(t)) return "projects";
  if (/работ|клиент|офис|должност|компани|занимаюсь|профессi|профессия/.test(t)) return "work";
  if (/каждый день|каждое утро|по утрам|по вечерам|обычно|встаю|ложусь|тренировк/.test(t)) return "routines";
  if (/всегда|никогда|не надо|не нужно|называй|обращайся|отвечай/.test(t)) return "instructions";
  if (/люблю|нравится|предпочитаю|не люблю|любимый|любимая|любимое/.test(t)) return "preferences";
  if (/зовут|родил|день рождения|живу|жена|муж|дети|сын|доч|возраст|лет(?!\p{L})/u.test(t)) return "personal";
  return "important";
}

/** Strip the date/time expression chrono found from a phrase, returning the remainder. */
function withoutDate(text: string, tz: string): { rest: string; when: string | null } {
  const ref = { instant: new Date(), timezone: DateTime.now().setZone(tz).offset };
  const r = chrono.ru.parse(text, ref, { forwardDate: true })[0] ?? chrono.en.parse(text, ref, { forwardDate: true })[0];
  if (!r) return { rest: text, when: null };
  const rest = (text.slice(0, r.index) + " " + text.slice(r.index + r.text.length)).replace(/\s+/g, " ");
  return { rest: clean(rest.replace(/\s(на|к|до|в|во)\s*$/i, "")), when: r.text };
}

const DAY_WORDS: [RegExp, number[]][] = [
  [/будн/, [1, 2, 3, 4, 5]],
  [/выходн/, [6, 7]],
  [/понедельник/, [1]],
  [/вторник/, [2]],
  [/сред/, [3]],
  [/четверг/, [4]],
  [/пятниц/, [5]],
  [/суббот/, [6]],
  [/воскресень/, [7]],
];

const PROJECT_TEMPLATES: [RegExp, string[]][] = [
  [/сайт|лендинг|интернет-магазин|веб/, ["Определить цели и аудиторию сайта", "Собрать требования и структуру страниц", "Подготовить дизайн-макеты", "Сверстать и разработать сайт", "Наполнить контентом", "Протестировать на телефонах и компьютерах", "Запустить и подключить аналитику"]],
  [/youtube|ютуб|канал|блог|видео/, ["Определить нишу и целевую аудиторию", "Проанализировать конкурентов", "Оформить канал: название, аватар, шапка", "Составить контент-план на месяц", "Снять и смонтировать первые 3 видео", "Подготовить обложки и описания", "Опубликовать и проанализировать статистику"]],
  [/приложени|app|мобильн/, ["Сформулировать проблему и ключевые функции", "Спроектировать экраны", "Выбрать технологии", "Разработать MVP", "Провести тестирование", "Опубликовать и собрать отзывы"]],
  [/ремонт/, ["Составить план работ и бюджет", "Выбрать материалы", "Найти исполнителей", "Провести черновые работы", "Провести чистовую отделку", "Принять работы"]],
  [/курс|обучени|изучить|выучить|учеб/, ["Определить цель обучения", "Подобрать материалы и курс", "Составить расписание занятий", "Пройти первый модуль", "Сделать практический проект", "Подвести итоги"]],
  [/запуск|бизнес|стартап|продукт/, ["Описать продукт и ценность", "Исследовать рынок и конкурентов", "Подготовить MVP", "Спланировать маркетинг", "Запустить продажи", "Собрать обратную связь"]],
];

function projectTemplate(title: string): string[] {
  const t = lc(title);
  return PROJECT_TEMPLATES.find(([re]) => re.test(t))?.[1] ?? ["Определить цель и критерии успеха", "Разбить работу на этапы", "Сделать первый шаг", "Проверить результат и скорректировать план"];
}

function projectTitleFrom(raw: string): string {
  let t = clean(raw.replace(/^(по|для|под|о)\s+/i, ""));
  // "разработке сайта" -> "Разработка сайта"; "запуску канала" -> "Запуск канала"
  t = t.replace(/^(\p{L}+?)(е|у|ю)(\s|$)/u, (m, stem: string, end: string, sp: string) => {
    if (/(к|ц|ш|щ|ж|ч)$/.test(stem) && end === "е") return `${stem}а${sp}`;
    if (end === "у" && /к$|ск$/.test(stem)) return `${stem}${sp}`;
    return m;
  });
  return cap(t);
}

function planForDay(open: Task[], dayTasks: Task[], overdue: Task[], tz: string): string {
  const order = (t: Task) => ({ urgent: 0, high: 1, medium: 2, low: 3 })[t.priority];
  const list = [...overdue.sort((a, b) => order(a) - order(b)), ...dayTasks.sort((a, b) => order(a) - order(b))];
  const extra = open.filter((t) => !t.dueAt && !list.includes(t)).sort((a, b) => order(a) - order(b)).slice(0, 2);
  const all = [...list, ...extra];
  if (!all.length) return "Задач с дедлайнами нет — день свободен. Хочешь, добавим задачи?";
  let slot = DateTime.now().setZone(tz).set({ hour: 9, minute: 0 });
  const lines = all.slice(0, 8).map((t) => {
    const fixed = t.dueAt && t.dueAt.length && dayTasks.includes(t) && !/T(20|21|22|23):59/.test(DateTime.fromISO(t.dueAt).setZone(tz).toISO() ?? "");
    const at = fixed ? DateTime.fromISO(t.dueAt!).setZone(tz).toFormat("HH:mm") : slot.toFormat("HH:mm");
    if (!fixed) slot = slot.plus({ minutes: t.priority === "urgent" || t.priority === "high" ? 90 : 60 });
    const tag = overdue.includes(t) ? " (просрочено)" : extra.includes(t) ? " (без срока)" : "";
    return `• ${at} — ${t.title}${tag}`;
  });
  return lines.join("\n");
}

export async function runBasic(opts: {
  ctx: ToolContext;
  text: string;
  attachments: FileRecord[];
  assistantMessageId: string;
  emit: (e: ChatStreamEvent) => void;
  reason: "no_provider" | "provider_error";
}): Promise<AgentRunResult> {
  const { ctx, emit } = opts;
  const tz = ctx.profile.timezone;
  const toolEvents: ToolEvent[] = [];
  const actions: ClientAction[] = [];
  const confirmations: PendingConfirmation[] = [];
  const sources: Source[] = [];
  let out = "";

  const r: Runner = {
    async call(name, input) {
      const label = getTool(name)?.label ?? "Выполняю";
      const id = `basic_${toolEvents.length}_${name}`;
      emit({ type: "state", state: "executing" });
      emit({ type: "tool", tool: { id, name, label, status: "running" } });
      const outcome = await executeTool(name, input, ctx, { messageId: opts.assistantMessageId });
      const res = outcome.result;
      const ev: ToolEvent = { id, name, label, status: outcome.kind === "confirm" ? "pending" : res.ok ? "success" : "error", summary: res.summary };
      toolEvents.push(ev);
      emit({ type: "tool", tool: ev });
      if (outcome.kind === "confirm") {
        const c: PendingConfirmation = { id: outcome.pending.id, title: outcome.pending.title, details: outcome.pending.details, status: "pending" };
        confirmations.push(c);
        emit({ type: "confirm", confirmation: c });
      }
      for (const a of res.actions ?? []) {
        actions.push(a);
        emit({ type: "action", action: a });
      }
      if (res.sources?.length) {
        for (const s of res.sources) if (!sources.some((x) => x.url === s.url)) sources.push(s);
        emit({ type: "sources", sources: [...sources] });
      }
      if (res.invalidate?.length) emit({ type: "invalidate", keys: res.invalidate });
      if (res.profileChanged) emit({ type: "profile", profile: ctx.profile });
      return { ...res, pendingTitle: outcome.kind === "confirm" ? outcome.pending.title : undefined };
    },
    say(text) {
      const piece = (out ? " " : "") + text;
      out += piece;
      emit({ type: "text", delta: piece });
    },
  };

  emit({ type: "state", state: "thinking" });
  await interpret(r, ctx, stripWakeWord(opts.text, ctx.profile.assistantName), opts.attachments, tz);
  if (!out) r.say("Готово.");
  return {
    text: out.trim(),
    turns: [{ role: "assistant", parts: [{ type: "text", text: out.trim() }] }],
    meta: {
      tools: toolEvents.length ? toolEvents : undefined,
      actions: actions.length ? actions : undefined,
      confirmations: confirmations.length ? confirmations : undefined,
      sources: sources.length ? sources : undefined,
      mode: "basic",
    },
  };
}

async function interpret(r: Runner, ctx: ToolContext, raw: string, files: FileRecord[], tz: string): Promise<void> {
  const text = raw.trim();
  const t = lc(text);
  const name = ctx.profile.userName;

  // ---- Files -------------------------------------------------------------
  if (files.length) {
    for (const f of files) {
      if (f.kind === "image") {
        r.say(`Изображение «${f.name}» сохранено. Для распознавания и анализа изображений нужно подключить AI-провайдера с поддержкой зрения (см. Настройки → Интеграции).`);
        continue;
      }
      if (!f.text.trim()) {
        r.say(`В «${f.name}» нет текстового слоя — похоже на скан. В базовом режиме распознавание сканов недоступно.`);
        continue;
      }
      const question = t.replace(/^(что|о чем|о чём)\s+(тут|здесь|в нем|в нём)\??$/, "");
      if (question.length > 8 && !/кратк|резюм|о ч[её]м|содержан|перескаж|summar/.test(question)) {
        const passages = relevantPassages(f.text, question, 1500);
        r.say(passages ? `Вот что нашёл в «${f.name}» по вашему вопросу:\n${passages}` : `В «${f.name}» не нашёл ничего про «${text}».`);
      } else {
        const head = f.kind === "csv" || f.kind === "xlsx" ? f.text.split("\n").slice(0, 8).join("\n") : extractiveSummary(f.text, 5);
        r.say(`«${f.name}»${f.pages ? `, ${f.pages} стр.` : ""}. Кратко: ${head}\n\nЗадайте вопрос по документу — найду нужные места. Полноценный анализ доступен после подключения AI-провайдера.`);
      }
    }
    return;
  }

  if (!t) {
    r.say("Я тебя слушаю.");
    return;
  }

  // ---- Answer to a pending confirmation ------------------------------------
  if (ctx.conversationId && /^(да|ага|угу|подтверждаю|подтвердить|давай|ок|окей|хорошо|конечно|yes|ok|нет|отмена|отмени|не надо|no|cancel)[\s!.,]*$/.test(t)) {
    const pend = await ctx.db.asUser(ctx.userId, (q) => openPendingForConversation(q, ctx.userId, ctx.conversationId!));
    if (pend.length) {
      const p = pend[pend.length - 1];
      const decision = /^(нет|отмена|отмени|не надо|no|cancel)/.test(t) ? "cancel" : "confirm";
      emitTool(r);
      const res = await resolvePendingAction(ctx, p.id, decision, "voice");
      r.say(res.ok ? (decision === "cancel" ? "Хорошо, отменил." : `Готово: ${res.summary}.`) : res.content);
      return;
    }
  }

  // ---- Greetings / small talk ------------------------------------------------
  if (/^(привет|здравствуй|здравствуйте|добрый (день|вечер)|доброе утро|хай|hello|hi|hey)[\s!.,]*$/.test(t)) {
    r.say(`Привет${name ? `, ${name}` : ""}! Чем займёмся?`);
    return;
  }
  if (/^(спасибо|благодарю|thanks|thank you)/.test(t)) {
    r.say("Всегда пожалуйста.");
    return;
  }
  if (/^(как тебя зовут|кто ты|ты кто)/.test(t)) {
    r.say(`Я ${ctx.profile.assistantName}, твой персональный помощник. Могу вести задачи и проекты, напоминать, искать в интернете, запоминать важное и открывать приложения.`);
    return;
  }

  // ---- Rename the assistant ---------------------------------------------------
  let m = text.match(/(?:называй себя|теперь тебя зовут|тебя (?:теперь )?зовут|я буду (?:называть|звать) тебя|твое имя|твоё имя|теперь ты)\s*[—-]?\s*([\p{L}][\p{L}-]*(?:\s[\p{L}][\p{L}-]*)?)/iu);
  if (m) {
    const newName = cap(clean(m[1]));
    const res = await r.call("update_assistant", { assistant_name: newName });
    r.say(res.ok ? `Отлично. Можешь называть меня ${newName}.` : res.summary);
    return;
  }
  // ---- User's name -------------------------------------------------------------
  m = text.match(/(?:меня зовут|зови меня|называй меня|мое имя|моё имя)\s+([\p{L}][\p{L}-]*(?:\s[\p{L}][\p{L}-]*)?)/iu);
  if (m) {
    const userName = cap(clean(m[1]));
    const res = await r.call("update_assistant", { user_name: userName });
    r.say(res.ok ? `Приятно познакомиться, ${userName}!` : res.summary);
    return;
  }

  // ---- Personality -----------------------------------------------------------------
  const styleCue = /(общайся|говори|разговаривай|отвечай|будь|можешь|стиль|обращайся|не матерись|без мата|без шуток|шути)/.test(t);
  if (styleCue) {
    const traits: Record<string, number> = {};
    let preset: string | undefined;
    const rules: string[] = [];
    if (/как (мой )?(близкий |лучший )?друг|по-дружески|дружелюбн/.test(t)) preset = "friend";
    if (/официальн|на вы|формальн/.test(t)) preset = "official";
    if (/(как )?(дворецкий|джарвис)/.test(t)) preset = "jarvis";
    if (/мотивир|подбадрива/.test(t)) preset = "coach";
    if (/кратк|короче|покороче|лаконичн/.test(t) && !/работ/.test(t)) traits.verbosity = 5;
    if (/подробн|развернут/.test(t)) traits.verbosity = 85;
    if (/сленг/.test(t)) traits.slang = /без сленга|не используй сленг/.test(t) ? 0 : /много сленга/.test(t) ? 90 : 70;
    if (/не матерись|без мата|не ругайся/.test(t)) traits.profanity = 0;
    else if (/(^|[^\p{L}])мат(ом|ериться|ерись|ерно)?(?!\p{L})|ругаться|нецензурн/u.test(t)) traits.profanity = 80;
    if (/без шуток|не шути/.test(t)) traits.humor = 5;
    else if (/с юмором|шути|юмор/.test(t)) traits.humor = 75;
    if (/серьезн/.test(t) && /(когда|если).*(работ|дел)/.test(t)) rules.push(cap(clean(text)));
    else if (/серьезн/.test(t)) {
      traits.humor = 10;
      traits.professionalism = 85;
    }
    if (preset || Object.keys(traits).length || rules.length) {
      const res = await r.call("update_personality", { preset, traits: Object.keys(traits).length ? traits : undefined, add_rules: rules.length ? rules : undefined });
      const p = PRESETS.find((x) => x.id === preset);
      if (!res.ok) r.say(res.summary);
      else if (traits.profanity === 80 || preset === "friend") r.say("Договорились, братан, теперь общаемся по-свойски. Без церемоний.");
      else if (preset === "official") r.say("Принято. Буду общаться с вами официально.");
      else if (traits.verbosity === 5) r.say("Понял. Коротко.");
      else r.say(`Готово, стиль обновлён${p ? `: «${p.name}»` : ""}.`);
      return;
    }
  }

  // ---- Memory: recall ----------------------------------------------------------------------
  if (/(что ты (обо мне )?(помнишь|знаешь обо мне|запомнил)|что ты знаешь обо мне|что у тебя в памяти)/.test(t)) {
    if (!ctx.profile.memory.enabled) {
      r.say("Память сейчас отключена в настройках.");
      return;
    }
    const items = await ctx.db.asUser(ctx.userId, (q) => listMemories(q, ctx.userId, { limit: 50 }));
    emitTool(r);
    r.say(items.length ? `Вот что я помню:\n${items.slice(0, 15).map((x) => `• ${x.content}`).join("\n")}${items.length > 15 ? `\n…и ещё ${items.length - 15}` : ""}` : "Пока я ничего о тебе не запомнил. Скажи «запомни, что…».");
    return;
  }
  // ---- Memory: forget --------------------------------------------------------------------------
  m = text.match(/^(?:забудь|удали из памяти)(?:,)?\s*(?:что|про|о)?\s*(.+)$/i);
  if (m) {
    const all = await ctx.db.asUser(ctx.userId, (q) => listMemories(q, ctx.userId, { limit: 500 }));
    const hit = rankMemories(all, m[1])[0];
    if (!hit) {
      r.say("Не нашёл такого в памяти.");
      return;
    }
    const res = await r.call("delete_memory", { memory_id: hit.id });
    r.say(res.pendingTitle ? `Удалить из памяти «${hit.content}»? Подтверди на карточке или скажи «да».` : res.ok ? `Забыл: «${hit.content}».` : res.summary);
    return;
  }
  // ---- Memory: save -------------------------------------------------------------------------------
  m = text.match(/^(?:запомни|запиши в память|помни|remember)(?:,|:)?\s*(?:что|that)?\s*(.+)$/i);
  if (m) {
    const fact = cap(clean(m[1]));
    if (fact.length < 3) {
      r.say("Что именно запомнить?");
      return;
    }
    const res = await r.call("save_memory", { content: fact, category: guessCategory(fact) });
    r.say(res.ok ? `Запомнил: ${fact}.` : res.summary);
    return;
  }

  // ---- Recurring automations --------------------------------------------------------------------------
  if (/(напоминай|каждый (день|вечер|утро|понедельник|вторник|четверг)|каждую|каждое|ежедневно|по (будням|выходным|понедельникам|вторникам|средам|четвергам|пятницам|субботам|воскресеньям))/.test(t) && /(напомин|присылай|сообщай|уведомляй|отправляй)/.test(t)) {
    const tm = t.match(/(?:в|к)\s*(\d{1,2})(?::|\.|\s)?(\d{2})?\s*(утра|вечера|дня|ночи)?/);
    let hour = tm ? Number(tm[1]) : /вечер/.test(t) ? 21 : /утр/.test(t) ? 9 : NaN;
    const minute = tm?.[2] ? Number(tm[2]) : 0;
    if (tm?.[3] && /вечера|дня/.test(tm[3]) && hour < 12) hour += 12;
    if (!Number.isFinite(hour) || hour > 23 || minute > 59) {
      r.say("Во сколько напоминать? Например: «напоминай каждый день в 20:00 проверять задачи».");
      return;
    }
    let days: number[] | undefined;
    for (const [re, d] of DAY_WORDS) if (re.test(t)) days = [...new Set([...(days ?? []), ...d])].sort();
    const time = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
    const what = clean(
      text
        .replace(/.*?(напоминай|присылай|сообщай|уведомляй|отправляй)(те)?\s*(мне)?/i, "")
        .replace(/(каждый|каждую|каждое)\s+\p{L}+/giu, "")
        .replace(/ежедневно|по\s+\p{L}+(ам|ям)(?!\p{L})/giu, "")
        .replace(/(в|к)\s*\d{1,2}([:.\s]\d{2})?\s*(утра|вечера|дня|ночи)?/gi, "")
        .replace(/\s+/g, " "),
    );
    const action = /задач/.test(lc(what)) && /завтра/.test(lc(what)) ? { type: "briefing", scope: "tomorrow" } : { type: "notify", title: "Напоминание", body: cap(what) || "Напоминание" };
    const trigger = days && days.length < 7 ? { type: "weekly", time, days } : { type: "daily", time };
    const res = await r.call("create_automation", { name: cap(what) || `Напоминание в ${time}`, trigger, action });
    r.say(res.pendingTitle ? `Предлагаю автоматизацию: ${days && days.length < 7 ? "по выбранным дням" : "каждый день"} в ${time} — «${cap(what) || "напоминание"}». Подтверди на карточке или скажи «да».` : res.summary);
    return;
  }

  // ---- One-time reminder --------------------------------------------------------------------------------
  m = text.match(/^напомни(?:те)?\s+(?:мне\s+)?(.+)$/i);
  if (m) {
    const { rest, when } = withoutDate(m[1], tz);
    if (!when) {
      r.say("Когда напомнить? Например: «напомни завтра в 9 позвонить маме».");
      return;
    }
    const what = cap(clean(rest.replace(/^(о том,? что|что|про|о)\s+/i, "")));
    const res = await r.call("create_reminder", { text: what || "Напоминание", at: m[1] });
    r.say(res.ok ? `${res.summary}.` : res.summary);
    return;
  }

  // ---- Tasks: complete ------------------------------------------------------------------------------------
  m = text.match(/^(?:отметь|пометь|заверши|закрой|выполни|выполнил[аи]?|сделал[аи]?|готово)\s*(?:задачу|задание)?\s*(.*?)\s*(?:как\s+)?(?:выполненн\p{L}*|сделанн\p{L}*|готов\p{L}*|done)?$/iu);
  if (m && /(отметь|пометь|заверши|закрой|выполн|сделал|готово)/.test(t) && /(задач|выполн|сделан|готов|done)/.test(t)) {
    let ref = clean(m[1]);
    if (!ref || /^(эту|ее|её|последнюю|ее как|её как|это)$/.test(lc(ref))) {
      const recent = await ctx.db.asUser(ctx.userId, (q) => listTasks(q, ctx.userId, { status: "open", limit: 500 }));
      const latest = recent.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
      if (!latest) {
        r.say("Открытых задач нет.");
        return;
      }
      ref = latest.id;
    }
    const res = await r.call("update_task", { task: ref, status: "done" });
    r.say(res.ok ? `${res.summary}. Отличная работа!` : res.summary);
    return;
  }

  // ---- Tasks: delete ----------------------------------------------------------------------------------------
  m = text.match(/^(?:удали|убери|сотри)\s+задачу\s+(.+)$/i);
  if (m) {
    const res = await r.call("delete_task", { task: clean(m[1]) });
    r.say(res.pendingTitle ? `${res.pendingTitle} Подтверди на карточке или скажи «да».` : res.summary);
    return;
  }

  // ---- Tasks: create -----------------------------------------------------------------------------------------
  m = text.match(/^(?:создай|добавь|поставь|запиши|заведи|новая|new)\s+(?:мне\s+)?(?:новую\s+)?(?:задачу|задание|таск|дело|task)(?:\s+(.*))?$/i);
  if (m) {
    let body = m[1] ?? "";
    let project: string | undefined;
    const pm = body.match(/\s*(?:в|для)\s+проект[еа]?\s+[«"]?([^»"]+?)[»"]?(?=\s|$)(.*)$/i);
    if (pm) {
      project = clean(pm[1]);
      body = body.slice(0, pm.index) + " " + pm[2];
    }
    const urgent = /срочн|важн/.test(lc(body));
    body = body.replace(/(^|\s)(срочную|срочно|важную|важно)(?!\p{L})/giu, " ");
    const { rest, when } = withoutDate(body, tz);
    const title = cap(clean(rest.replace(/^(на|о том,? что|что|чтобы|:)\s+/i, "")));
    if (!title) {
      if (when) {
        r.say(`Как назвать задачу на ${when}? Скажи, например: «создай задачу купить продукты ${when}».`);
        return;
      }
      r.say("Как назвать задачу? Например: «создай задачу купить продукты на завтра».");
      return;
    }
    const res = await r.call("create_task", { title, due: when ?? undefined, priority: urgent ? "high" : undefined, project });
    r.say(res.ok ? `${res.summary}.` : res.summary);
    return;
  }

  // ---- Overview / planning -------------------------------------------------------------------------------------
  const tomorrowPlan = /(план|планы|что у меня|расписание|составь).*(на )?завтра/.test(t);
  if (tomorrowPlan || /(что у меня|какие у меня дела|что по работе|план на сегодня|что сегодня|мой день|сводк)/.test(t)) {
    const offset = tomorrowPlan ? 1 : 0;
    const res = await r.call("get_daily_overview", { day: offset ? "tomorrow" : "today" });
    if (!res.ok) {
      r.say(res.summary);
      return;
    }
    const data = JSON.parse(res.content) as { overdue: { title: string }[]; due_that_day: { title: string }[]; active_projects: { title: string; progress: string }[]; scheduled: { name: string; at: string }[] };
    const all = await ctx.db.asUser(ctx.userId, (q) => listTasks(q, ctx.userId, { status: "open", limit: 500 }));
    const from = DateTime.now().setZone(tz).plus({ days: offset }).startOf("day");
    const dayTasks = all.filter((x) => x.dueAt && x.dueAt >= from.toUTC().toISO()! && x.dueAt < from.plus({ days: 1 }).toUTC().toISO()!);
    const overdue = all.filter((x) => x.dueAt && x.dueAt < DateTime.now().setZone(tz).startOf("day").toUTC().toISO()!);
    const head = offset ? "План на завтра:" : "Вот что у тебя на сегодня:";
    const parts = [head, planForDay(all, dayTasks, overdue, tz)];
    if (data.active_projects.length) parts.push(`Активные проекты: ${data.active_projects.map((p) => `${p.title} (${p.progress})`).join(", ")}.`);
    if (data.scheduled.length) parts.push(`Напоминания: ${data.scheduled.map((s) => `${s.name} — ${s.at}`).join("; ")}.`);
    r.say(parts.join("\n"));
    return;
  }

  // ---- Tasks: list -------------------------------------------------------------------------------------------------
  if (/(покажи|какие|список|мои|перечисли).*(задач|дела)|^задачи$/.test(t)) {
    const scope = /просроч/.test(t) ? "overdue" : /завтра/.test(t) ? "tomorrow" : /сегодня/.test(t) ? "today" : /недел/.test(t) ? "week" : /выполненн|сделанн/.test(t) ? "done" : "open";
    const res = await r.call("list_tasks", { scope });
    const data = JSON.parse(res.content) as { tasks: { id: string }[] };
    if (!data.tasks.length) {
      r.say(scope === "open" ? "Открытых задач нет. Создать новую?" : "Таких задач нет.");
      return;
    }
    const tasks = await ctx.db.asUser(ctx.userId, async (q) => (await listTasks(q, ctx.userId, { limit: 500 })).filter((x) => data.tasks.some((d) => d.id === x.id)));
    r.say(`Задачи (${tasks.length}):\n${tasks.slice(0, 12).map((x) => `• ${taskLine(x, tz)}`).join("\n")}${tasks.length > 12 ? `\n…и ещё ${tasks.length - 12}` : ""}`);
    return;
  }

  // ---- Projects --------------------------------------------------------------------------------------------------------
  m = text.match(/^(?:создай|заведи|начни|открой|добавь|сделай)\s+(?:новый\s+)?проект\s+(.+)$/i);
  if (m) {
    const { rest, when } = withoutDate(m[1], tz);
    const title = projectTitleFrom(rest);
    const tasks = ctx.profile.projects.suggestStructure ? projectTemplate(title).map((x) => ({ title: x })) : undefined;
    const res = await r.call("create_project", { title, deadline: when ?? undefined, tasks });
    r.say(res.ok ? `${res.summary}.${tasks ? ` Я предложил стартовую структуру из ${tasks.length} шагов — их можно изменить в разделе «Проекты».` : ""} Какие сроки ставим?` : res.summary);
    return;
  }
  if (/(покажи|какие|мои|список).*(проект)/.test(t)) {
    const res = await r.call("list_projects", {});
    const list = JSON.parse(res.content) as { title: string; status: string; tasks: number; done: number }[];
    r.say(list.length ? `Проекты:\n${list.map((p) => `• ${p.title} — ${p.done}/${p.tasks} задач`).join("\n")}` : "Проектов пока нет. Скажи «создай проект…».");
    return;
  }

  // ---- Open apps / links ---------------------------------------------------------------------------------------------------
  m = text.match(/^(?:открой|запусти|включи|зайди в|перейди в|open|launch)\s+(?:мне\s+)?(?:приложение\s+)?(.+)$/i);
  if (m) {
    const target = clean(m[1]);
    const url = target.match(/https?:\/\/\S+/)?.[0] ?? (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(target) ? `https://${target}` : null);
    if (url) {
      const res = await r.call("open_url", { url });
      r.say(res.ok ? "Открываю." : res.summary);
      return;
    }
    const app = findApp(target);
    if (app) {
      const res = await r.call("open_app", { app: app.id });
      r.say(res.ok ? `Секунду, открываю ${app.name}.` : res.summary);
      return;
    }
    r.say(`Не умею открывать «${target}»: из веб-приложения доступны только приложения с официальными ссылками. Могу поискать сайт.`);
    return;
  }

  // ---- Weather / time ----------------------------------------------------------------------------------------------------------
  if (/погод|температур|прогноз|weather/.test(t)) {
    const city = text.match(/(?:в|во)\s+([А-ЯЁA-Z][\p{L}-]+(?:[\s-][А-ЯЁA-Z][\p{L}-]+)?)/u)?.[1];
    const res = await r.call("get_weather", { city, days: /завтра/.test(t) ? 2 : 1 });
    if (!res.ok) {
      r.say(res.content.replace(/Спроси пользователя.*$/, "Скажи, например: «погода в Москве»."));
      return;
    }
    const w = JSON.parse(res.content) as { place: string; current: { temperature: number; feelsLike: number; condition: string; wind: number }; days: { min: number; max: number; condition: string }[] };
    const tomorrow = /завтра/.test(t) && w.days[1];
    r.say(
      tomorrow
        ? `Завтра в ${w.place}: от ${w.days[1].min} до ${w.days[1].max}°, ${w.days[1].condition}.`
        : `Сейчас в ${w.place} ${w.current.temperature}°, ощущается как ${w.current.feelsLike}°, ${w.current.condition}, ветер ${w.current.wind} м/с.`,
    );
    return;
  }
  if (/(который час|сколько времени|какое (сегодня )?число|какой сегодня день|what time)/.test(t)) {
    const now = DateTime.now().setZone(tz).setLocale("ru");
    emitTool(r);
    r.say(/число|день/.test(t) ? `Сегодня ${now.toFormat("cccc, d MMMM")}.` : `Сейчас ${now.toFormat("HH:mm")}.`);
    return;
  }

  // ---- Message drafts ---------------------------------------------------------------------------------------------------------------
  m = text.match(/^(?:напиши|составь|подготовь|отправь)\s+(?:сообщение|смс|sms|письмо)(?:\s+(?:для\s+)?\p{L}+)?\s*[:,]?\s*(?:что\s+)?(.+)$/iu);
  if (m) {
    const res = await r.call("create_message_draft", { text: cap(clean(m[1])), channel: /письм/.test(t) ? "email" : /смс|sms/.test(t) ? "sms" : "any" });
    r.say(res.ok ? "Черновик готов — выбери, куда отправить." : res.summary);
    return;
  }

  // ---- Web search -------------------------------------------------------------------------------------------------------------------
  m = text.match(/^(?:найди|поищи|загугли|погугли|узнай|search|find)(?:\s+мне)?(?:\s+(?:информацию|инфу|инфо|данные))?\s*(?:о|об|про|по|в интернете)?\s*(.+)$/i);
  const newsLike = /(новост|что нового)/.test(t);
  if (m || newsLike) {
    const query = clean(m ? m[1] : text.replace(/^(расскажи|какие|что)\s+/i, ""));
    const res = await r.call("search_web", { query, type: newsLike ? "news" : "general", freshness: /последн|свеж|сегодня|новост/.test(t) ? "week" : "any", max_results: 5 });
    if (!res.ok) {
      r.say("Поиск сейчас недоступен — не могу проверить актуальную информацию.");
      return;
    }
    const data = JSON.parse(res.content) as { results: { title: string; snippet: string }[] };
    r.say(
      data.results.length
        ? `Вот что нашлось по запросу «${query}»:\n${data.results.slice(0, 5).map((x) => `• ${x.title}${x.snippet ? ` — ${x.snippet.slice(0, 160)}` : ""}`).join("\n")}\nСсылки на источники — ниже. Для анализа и сравнения источников подключите AI-провайдера.`
        : `По запросу «${query}» ничего не нашлось.`,
    );
    return;
  }

  // ---- Fallback ------------------------------------------------------------------------------------------------------------------------
  r.say(
    `Сейчас я работаю в базовом режиме без AI-модели и понимаю команды вроде: «создай задачу купить хлеб на завтра», «что у меня сегодня», «создай проект по разработке сайта», «запомни, что…», «напоминай каждый день в 20:00 проверять задачи», «открой Telegram», «найди новости AI». Для свободного разговора подключите AI-провайдера в настройках сервера.`,
  );
}

function emitTool(_r: Runner) {
  // Read-only lookups done inline don't need a tool event; kept for symmetry/extension.
}

export { formatLocal, parseWhen };
