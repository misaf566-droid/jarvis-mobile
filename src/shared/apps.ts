// App Launcher registry. Only official/public URL schemes, Android intent URLs and web fallbacks.
// Opening an app from a web page is best-effort: the OS decides, and the client verifies
// whether the page actually lost focus before reporting success.

export interface AppEntry {
  id: string;
  name: string;
  aliases: string[];
  description: string;
  /** iOS custom URL scheme (needs the app installed). */
  ios: string | null;
  /** Android package name, used to build an intent:// URL. */
  androidPackage: string | null;
  /** Optional explicit Android URL (overrides the package launcher intent). */
  android?: string | null;
  web: string | null;
}

export const APPS: AppEntry[] = [
  { id: "telegram", name: "Telegram", aliases: ["телеграм", "телега", "телегу", "тг", "telegram"], description: "Мессенджер", ios: "tg://", androidPackage: "org.telegram.messenger", web: "https://web.telegram.org/" },
  { id: "whatsapp", name: "WhatsApp", aliases: ["ватсап", "вотсап", "whatsapp", "ватсапп"], description: "Мессенджер", ios: "whatsapp://", androidPackage: "com.whatsapp", web: "https://web.whatsapp.com/" },
  { id: "youtube", name: "YouTube", aliases: ["ютуб", "ютюб", "youtube", "ютубчик"], description: "Видео", ios: "youtube://", androidPackage: "com.google.android.youtube", web: "https://m.youtube.com/" },
  { id: "youtube_music", name: "YouTube Music", aliases: ["ютуб музыка", "youtube music"], description: "Музыка", ios: "youtubemusic://", androidPackage: "com.google.android.apps.youtube.music", web: "https://music.youtube.com/" },
  { id: "instagram", name: "Instagram", aliases: ["инстаграм", "инсту", "инста", "instagram"], description: "Соцсеть", ios: "instagram://app", androidPackage: "com.instagram.android", web: "https://www.instagram.com/" },
  { id: "tiktok", name: "TikTok", aliases: ["тикток", "тик ток", "tiktok"], description: "Короткие видео", ios: "snssdk1233://", androidPackage: "com.zhiliaoapp.musically", web: "https://www.tiktok.com/" },
  { id: "google_maps", name: "Google Maps", aliases: ["гугл карты", "google maps", "карты гугл", "гугл мапс"], description: "Карты и навигация", ios: "comgooglemaps://", androidPackage: "com.google.android.apps.maps", web: "https://maps.google.com/" },
  { id: "apple_maps", name: "Apple Maps", aliases: ["эпл карты", "apple maps", "карты apple"], description: "Карты (iPhone)", ios: "maps://", androidPackage: null, web: "https://maps.apple.com/" },
  { id: "yandex_maps", name: "Яндекс Карты", aliases: ["яндекс карты", "yandex maps", "карты яндекс"], description: "Карты и навигация", ios: "yandexmaps://", androidPackage: "ru.yandex.yandexmaps", web: "https://yandex.ru/maps/" },
  { id: "yandex_music", name: "Яндекс Музыка", aliases: ["яндекс музыка", "yandex music", "яндекс музыку"], description: "Музыка", ios: "yandexmusic://", androidPackage: "ru.yandex.music", web: "https://music.yandex.ru/" },
  { id: "yandex_go", name: "Яндекс Go", aliases: ["яндекс го", "такси", "yandex go", "яндекс такси"], description: "Такси и доставка", ios: "yandextaxi://", androidPackage: "ru.yandex.taxi", web: "https://go.yandex/" },
  { id: "spotify", name: "Spotify", aliases: ["спотифай", "spotify"], description: "Музыка", ios: "spotify:", androidPackage: "com.spotify.music", web: "https://open.spotify.com/" },
  { id: "gmail", name: "Gmail", aliases: ["гмейл", "джимейл", "gmail", "почту гугл"], description: "Почта", ios: "googlegmail://", androidPackage: "com.google.android.gm", web: "https://mail.google.com/" },
  { id: "google_calendar", name: "Google Календарь", aliases: ["гугл календарь", "google calendar", "календарь"], description: "Календарь", ios: "googlecalendar://", androidPackage: "com.google.android.calendar", web: "https://calendar.google.com/" },
  { id: "vk", name: "VK", aliases: ["вк", "вконтакте", "vk", "контакт"], description: "Соцсеть", ios: "vk://", androidPackage: "com.vkontakte.android", web: "https://vk.com/" },
  { id: "x", name: "X (Twitter)", aliases: ["твиттер", "twitter", "икс", "x"], description: "Соцсеть", ios: "twitter://", androidPackage: "com.twitter.android", web: "https://x.com/" },
  { id: "discord", name: "Discord", aliases: ["дискорд", "discord"], description: "Голос и чаты", ios: "discord://", androidPackage: "com.discord", web: "https://discord.com/app" },
  { id: "zoom", name: "Zoom", aliases: ["зум", "zoom"], description: "Видеозвонки", ios: "zoomus://", androidPackage: "us.zoom.videomeetings", web: "https://zoom.us/" },
  { id: "netflix", name: "Netflix", aliases: ["нетфликс", "netflix"], description: "Фильмы", ios: "nflx://", androidPackage: "com.netflix.mediaclient", web: "https://www.netflix.com/" },
  { id: "notion", name: "Notion", aliases: ["ноушен", "notion", "ноушн"], description: "Заметки и базы", ios: "notion://", androidPackage: "notion.id", web: "https://www.notion.so/" },
  { id: "chrome", name: "Chrome", aliases: ["хром", "chrome", "браузер"], description: "Браузер", ios: "googlechrome://", androidPackage: "com.android.chrome", web: null },
];

export type Platform = "ios" | "android" | "other";

function androidIntent(pkg: string, fallback: string | null): string {
  const fb = fallback ? `S.browser_fallback_url=${encodeURIComponent(fallback)};` : "";
  return `intent:#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=${pkg};${fb}end`;
}

export function appUrls(app: AppEntry): { ios: string | null; android: string | null; web: string | null } {
  return {
    ios: app.ios,
    android: app.android ?? (app.androidPackage ? androidIntent(app.androidPackage, app.web) : null),
    web: app.web,
  };
}

function norm(s: string): string {
  return s.toLowerCase().replace(/ё/g, "е").replace(/[^\p{L}\p{N} ]/gu, " ").replace(/\s+/g, " ").trim();
}

/** Resolve a user-spoken app name to a registry entry. */
export function findApp(query: string): AppEntry | null {
  const q = norm(query);
  if (!q) return null;
  for (const app of APPS) {
    if (norm(app.name) === q || app.id === q.replace(/ /g, "_")) return app;
  }
  for (const app of APPS) {
    if (app.aliases.some((a) => norm(a) === q)) return app;
  }
  // Longest alias contained in the phrase ("открой мне ютуб пожалуйста")
  let best: { app: AppEntry; len: number } | null = null;
  for (const app of APPS) {
    for (const alias of [app.name, ...app.aliases]) {
      const a = norm(alias);
      if (a.length < 2) continue;
      const re = new RegExp(`(^| )${a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( |$)`);
      if (re.test(q) && (!best || a.length > best.len)) best = { app, len: a.length };
    }
  }
  return best?.app ?? null;
}
