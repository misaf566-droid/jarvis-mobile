// Time, weather, web search, reading pages, opening apps/links and message drafts.
import { z } from "zod";
import { DateTime } from "luxon";
import { APPS, appUrls, findApp } from "../../shared/apps";
import { geocode, getWeather } from "../services/weather";
import { assertPublicUrl, htmlToText, safeFetchText } from "../services/net";
import { truncate } from "../util";
import { defineTool, fail, ok } from "./types";

export const worldTools = [
  defineTool({
    name: "get_current_time",
    label: "Смотрю время",
    description: "Current local date, time and weekday for the user (or for another IANA timezone).",
    schema: z.object({ timezone: z.string().max(64).optional() }),
    async run(input, ctx) {
      const tz = input.timezone || ctx.profile.timezone;
      const dt = DateTime.now().setZone(tz);
      if (!dt.isValid) return fail(`Неизвестный часовой пояс «${tz}».`);
      const d = dt.setLocale(ctx.profile.language);
      return ok(JSON.stringify({ timezone: tz, local: d.toFormat("cccc, d MMMM yyyy, HH:mm"), iso: d.toISO() }), d.toFormat("HH:mm, cccc d MMMM"));
    },
  }),
  defineTool({
    name: "get_weather",
    label: "Узнаю погоду",
    description: "Current weather and forecast (up to 7 days) for a city, or for the user's saved city when omitted.",
    schema: z.object({ city: z.string().trim().max(100).optional(), days: z.number().int().min(1).max(7).default(2) }),
    async run(input, ctx) {
      if (!ctx.config.weather.enabled) return fail("Погодный сервис отключён на сервере.");
      try {
        let place = input.city ? await geocode(input.city, ctx.profile.language) : ctx.profile.location ? { name: ctx.profile.location.city, lat: ctx.profile.location.lat, lon: ctx.profile.location.lon } : null;
        if (!place) return fail(input.city ? `Город «${input.city}» не найден.` : "Город не указан и не сохранён в профиле. Спроси пользователя, для какого города показать погоду.");
        const w = await getWeather(place, input.days);
        return ok(JSON.stringify(w), `${w.place}: ${w.current.temperature}°, ${w.current.condition}`, { sources: [{ title: "Open-Meteo", url: "https://open-meteo.com/" }] });
      } catch (e) {
        return fail(`Погодный сервис недоступен (${(e as Error).message}).`, "Погода недоступна");
      }
    },
  }),
  defineTool({
    name: "search_web",
    label: "Ищу в интернете",
    description:
      "Real web search for current information (news, technologies, products, instructions, prices). Returns titles, URLs and snippets. Use several focused queries for comparisons. Always cite the URLs you used.",
    schema: z.object({
      query: z.string().trim().min(2).max(300),
      type: z.enum(["general", "news"]).default("general"),
      freshness: z.enum(["day", "week", "month", "any"]).default("any"),
      max_results: z.number().int().min(1).max(10).default(6),
    }),
    async run(input, ctx) {
      const provider = ctx.services.search;
      if (!provider) return fail("Интернет-поиск не настроен на сервере. Скажи пользователю честно, что искать в интернете сейчас не можешь.", "Поиск не настроен");
      try {
        const results = await provider.search(input.query, { maxResults: input.max_results, type: input.type, freshness: input.freshness, language: ctx.profile.language });
        if (!results.length) return ok(JSON.stringify({ query: input.query, results: [] }), `Ничего не найдено: «${input.query}»`);
        return ok(
          JSON.stringify({ query: input.query, provider: provider.id, results: results.map((r) => ({ title: r.title, url: r.url, snippet: truncate(r.snippet, 500), published: r.published })) }),
          `Найдено результатов: ${results.length}`,
          { sources: results.slice(0, 6).map((r) => ({ title: r.title || r.url, url: r.url })) },
        );
      } catch (e) {
        return fail(`Поиск не удался: ${(e as Error).message}. Не выдумывай результаты — сообщи, что поиск сейчас недоступен.`, "Поиск временно недоступен");
      }
    },
  }),
  defineTool({
    name: "read_webpage",
    label: "Читаю страницу",
    description: "Fetch a public web page and return its readable text (to verify details from search results or read a link the user gave).",
    schema: z.object({ url: z.string().url().max(2000) }),
    async run(input) {
      try {
        const page = await safeFetchText(input.url, { maxBytes: 3_000_000 });
        const isHtml = page.contentType.includes("html") || /<html/i.test(page.body.slice(0, 500));
        const { title, text } = isHtml ? htmlToText(page.body) : { title: page.url, text: page.body };
        return ok(JSON.stringify({ url: page.url, title, text: truncate(text, 15000) }), `Прочитано: ${title || page.url}`, { sources: [{ title: title || page.url, url: page.url }] });
      } catch (e) {
        return fail(`Не удалось открыть страницу: ${(e as Error).message}`, "Страница недоступна");
      }
    },
  }),
  defineTool({
    name: "open_app",
    label: "Открываю приложение",
    description: `Ask the user's phone to open an installed app via its official link. Known apps: ${APPS.map((a) => a.name).join(", ")}. The phone reports back whether it actually opened; do not claim it opened for sure — say you're opening it. Apps outside this list, system settings, camera or other apps' data can't be opened from a web app.`,
    schema: z.object({ app: z.string().trim().min(1).max(80) }),
    async run(input, ctx) {
      const app = findApp(input.app);
      if (!app) return fail(`Приложение «${input.app}» не поддерживается: из веб-приложения можно открывать только приложения с официальными ссылками (${APPS.map((a) => a.name).join(", ")}).`, `Не умею открывать «${input.app}»`);
      const urls = appUrls(app);
      if (ctx.platform === "ios" && !urls.ios && urls.web) return ok(`${app.name} has no iOS app link; offered the web version.`, `Открываю веб-версию ${app.name}`, { actions: [{ type: "open_url", url: urls.web, title: app.name }] });
      return ok(`Sent the open request for ${app.name} to the phone. It will fall back to ${urls.web ?? "nothing"} if the app is not installed.`, `Запрос на открытие ${app.name} отправлен`, {
        actions: [{ type: "open_app", appId: app.id, appName: app.name, urls }],
      });
    },
  }),
  defineTool({
    name: "open_url",
    label: "Открываю ссылку",
    description: "Open a web page on the phone (e.g. a search result, a YouTube search https://m.youtube.com/results?search_query=..., a map route https://www.google.com/maps/search/?api=1&query=...).",
    schema: z.object({ url: z.string().url().max(2000), title: z.string().max(200).optional() }),
    async run(input) {
      try {
        const u = new URL(input.url);
        if (u.protocol !== "https:" && u.protocol !== "http:") return fail("Можно открывать только http(s)-ссылки.");
        await assertPublicUrl(input.url).catch(() => undefined);
        return ok(`Link sent to the phone: ${u.toString()}`, `Ссылка: ${input.title ?? u.hostname}`, { actions: [{ type: "open_url", url: u.toString(), title: input.title }] });
      } catch {
        return fail("Некорректная ссылка.");
      }
    },
  }),
  defineTool({
    name: "create_message_draft",
    label: "Готовлю сообщение",
    description:
      "Prepare a message draft the user can send themselves (via share sheet, SMS, e-mail, Telegram or WhatsApp). The app cannot send messages on its own or read the user's chats.",
    schema: z.object({
      text: z.string().trim().min(1).max(4000),
      channel: z.enum(["any", "sms", "email", "telegram", "whatsapp"]).default("any"),
      phone: z.string().regex(/^\+?[0-9 ()-]{5,20}$/).optional(),
      email: z.string().email().optional(),
      subject: z.string().max(200).optional(),
    }),
    async run(input) {
      const t = encodeURIComponent(input.text);
      const phone = input.phone?.replace(/[^\d+]/g, "");
      const targets: { label: string; url: string }[] = [];
      if (input.channel === "any" || input.channel === "telegram") targets.push({ label: "Telegram", url: `https://t.me/share/url?url=${encodeURIComponent(" ")}&text=${t}` });
      if (input.channel === "any" || input.channel === "whatsapp") targets.push({ label: "WhatsApp", url: phone ? `https://wa.me/${phone.replace("+", "")}?text=${t}` : `https://wa.me/?text=${t}` });
      if (input.channel === "any" || input.channel === "sms") targets.push({ label: "SMS", url: `sms:${phone ?? ""}?&body=${t}` });
      if (input.channel === "any" || input.channel === "email")
        targets.push({ label: "Почта", url: `mailto:${input.email ?? ""}?subject=${encodeURIComponent(input.subject ?? "")}&body=${t}` });
      return ok(`Draft prepared; the user will send it from the card (${targets.map((x) => x.label).join(", ")}).`, "Черновик сообщения готов", {
        actions: [{ type: "share", text: input.text, title: input.subject, targets }],
      });
    },
  }),
];
