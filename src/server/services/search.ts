// Web search with pluggable providers. Results are always real; when nothing is
// reachable we say so instead of inventing results.
import type { Config } from "../config";
import { decodeEntities, fetchWithTimeout, FetchError } from "./net";

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
  published?: string;
}

export interface SearchOptions {
  maxResults?: number;
  type?: "general" | "news";
  freshness?: "day" | "week" | "month" | "any";
  language?: string;
}

export interface SearchProvider {
  id: string;
  search(query: string, opts: SearchOptions): Promise<SearchResult[]>;
}

const tavily = (key: string): SearchProvider => ({
  id: "tavily",
  async search(query, opts) {
    const days = opts.freshness === "day" ? 1 : opts.freshness === "week" ? 7 : opts.freshness === "month" ? 31 : undefined;
    const res = await fetchWithTimeout("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ query, max_results: opts.maxResults ?? 6, topic: opts.type === "news" ? "news" : "general", ...(days ? { days } : {}), search_depth: "basic" }),
    });
    if (!res.ok) throw new FetchError(`tavily ${res.status}`, res.status);
    const data = (await res.json()) as { results?: { title: string; url: string; content: string; published_date?: string }[] };
    return (data.results ?? []).map((r) => ({ title: r.title, url: r.url, snippet: r.content, published: r.published_date }));
  },
});

const brave = (key: string): SearchProvider => ({
  id: "brave",
  async search(query, opts) {
    const fresh = { day: "pd", week: "pw", month: "pm", any: "" }[opts.freshness ?? "any"];
    const base = opts.type === "news" ? "https://api.search.brave.com/res/v1/news/search" : "https://api.search.brave.com/res/v1/web/search";
    const params = new URLSearchParams({ q: query, count: String(opts.maxResults ?? 6) });
    if (fresh) params.set("freshness", fresh);
    if (opts.language) params.set("search_lang", opts.language);
    const res = await fetchWithTimeout(`${base}?${params}`, { headers: { Accept: "application/json", "X-Subscription-Token": key } });
    if (!res.ok) throw new FetchError(`brave ${res.status}`, res.status);
    const data = (await res.json()) as { web?: { results?: BraveItem[] }; results?: BraveItem[] };
    const items = data.web?.results ?? data.results ?? [];
    return items.map((r) => ({ title: stripTags(r.title), url: r.url, snippet: stripTags(r.description ?? ""), published: r.age ?? r.page_age }));
  },
});
interface BraveItem {
  title: string;
  url: string;
  description?: string;
  age?: string;
  page_age?: string;
}

const searxng = (baseUrl: string): SearchProvider => ({
  id: "searxng",
  async search(query, opts) {
    const params = new URLSearchParams({ q: query, format: "json", categories: opts.type === "news" ? "news" : "general" });
    if (opts.freshness && opts.freshness !== "any") params.set("time_range", opts.freshness === "week" ? "week" : opts.freshness === "day" ? "day" : "month");
    if (opts.language) params.set("language", opts.language);
    const res = await fetchWithTimeout(`${baseUrl.replace(/\/$/, "")}/search?${params}`, { headers: { Accept: "application/json" } });
    if (!res.ok) throw new FetchError(`searxng ${res.status}`, res.status);
    const data = (await res.json()) as { results?: { title: string; url: string; content?: string; publishedDate?: string }[] };
    return (data.results ?? []).slice(0, opts.maxResults ?? 6).map((r) => ({ title: r.title, url: r.url, snippet: r.content ?? "", published: r.publishedDate }));
  },
});

function stripTags(s: string): string {
  return decodeEntities(s.replace(/<[^>]+>/g, "")).trim();
}

/** Keyless fallback: DuckDuckGo's HTML endpoint. Works without an account but is rate-limited. */
const duckduckgo = (): SearchProvider => ({
  id: "duckduckgo",
  async search(query, opts) {
    const params = new URLSearchParams({ q: query, kl: opts.language === "ru" ? "ru-ru" : "wt-wt" });
    if (opts.freshness && opts.freshness !== "any") params.set("df", { day: "d", week: "w", month: "m" }[opts.freshness]);
    const res = await fetchWithTimeout(`https://html.duckduckgo.com/html/?${params}`, {
      headers: { "User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Mobile Safari/537.36", Accept: "text/html" },
    });
    if (!res.ok) throw new FetchError(`duckduckgo ${res.status}`, res.status);
    return parseDuckDuckGo(await res.text()).slice(0, opts.maxResults ?? 6);
  },
});

export function parseDuckDuckGo(html: string): SearchResult[] {
  const out: SearchResult[] = [];
  const blocks = html.split(/<div class="result results_links/).slice(1);
  for (const b of blocks) {
    const a = b.match(/<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!a) continue;
    let url = decodeEntities(a[1]);
    const uddg = url.match(/[?&]uddg=([^&]+)/);
    if (uddg) url = decodeURIComponent(uddg[1]);
    if (url.startsWith("//")) url = "https:" + url;
    if (!/^https?:\/\//.test(url) || /duckduckgo\.com\/y\.js/.test(url)) continue;
    const snip = b.match(/<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>/);
    out.push({ title: stripTags(a[2]), url, snippet: snip ? stripTags(snip[1]) : "" });
  }
  return out;
}

export function createSearchProvider(cfg: Config): SearchProvider | null {
  switch (cfg.search.provider) {
    case "tavily":
      return cfg.search.tavilyKey ? tavily(cfg.search.tavilyKey) : null;
    case "brave":
      return cfg.search.braveKey ? brave(cfg.search.braveKey) : null;
    case "searxng":
      return cfg.search.searxngUrl ? searxng(cfg.search.searxngUrl) : null;
    case "duckduckgo":
      return duckduckgo();
    default:
      return null;
  }
}
