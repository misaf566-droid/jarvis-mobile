// Thin API client. All calls are same-origin with the session cookie; the custom
// header is required by the server's CSRF guard for every mutating request.
import type { ChatStreamEvent } from "../../shared/types";

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

let ensureSession: (() => Promise<void>) | null = null;
/** Registered by the session store: creates a guest session when the server says 401. */
export function setSessionRecovery(fn: () => Promise<void>) {
  ensureSession = fn;
}

const HEADERS = { "x-requested-with": "jarvis" };

async function raw(path: string, init: RequestInit = {}, retry = true): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(path, { credentials: "same-origin", ...init, headers: { ...HEADERS, ...(init.headers ?? {}) } });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ApiError(0, navigator.onLine ? "Сервер недоступен. Проверьте соединение." : "Нет подключения к интернету.", "network");
  }
  if (res.status === 401 && retry && ensureSession && !path.startsWith("/api/auth/")) {
    await ensureSession();
    return raw(path, init, false);
  }
  if (!res.ok) {
    let message = `Ошибка ${res.status}`;
    let code: string | undefined;
    try {
      const body = await res.json();
      message = body.message || body.error || message;
      code = body.code;
    } catch {
      /* not json */
    }
    if (res.status === 429) message = "Слишком много запросов. Подождите немного.";
    throw new ApiError(res.status, message, code);
  }
  return res;
}

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const init: RequestInit = { method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"), signal: opts.signal };
  if (opts.body !== undefined) {
    init.body = JSON.stringify(opts.body);
    init.headers = { "content-type": "application/json" };
  }
  const res = await raw(path, init);
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export const get = <T>(path: string) => api<T>(path);
export const post = <T>(path: string, body: unknown = {}) => api<T>(path, { method: "POST", body });
export const patch = <T>(path: string, body: unknown) => api<T>(path, { method: "PATCH", body });
export const del = <T>(path: string, body?: unknown) => api<T>(path, { method: "DELETE", body });

export async function upload<T>(path: string, file: Blob, name: string, signal?: AbortSignal): Promise<T> {
  const fd = new FormData();
  fd.append("file", file, name);
  const res = await raw(path, { method: "POST", body: fd, signal });
  return res.json() as Promise<T>;
}

export async function postBinary(path: string, body: Blob, signal?: AbortSignal): Promise<Response> {
  return raw(path, { method: "POST", body, signal, headers: { "content-type": body.type || "application/octet-stream" } });
}

/** POST /api/chat and yield server-sent events as they arrive. */
export async function* streamChat(body: unknown, signal: AbortSignal): AsyncGenerator<ChatStreamEvent> {
  const res = await raw("/api/chat", { method: "POST", body: JSON.stringify(body), signal, headers: { "content-type": "application/json", accept: "text/event-stream" } });
  if (!res.body) throw new ApiError(0, "Пустой ответ сервера");
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += value;
      let idx: number;
      while ((idx = buf.indexOf("\n\n")) >= 0) {
        const chunk = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const data = chunk
          .split("\n")
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).trimStart())
          .join("\n");
        if (!data) continue;
        try {
          yield JSON.parse(data) as ChatStreamEvent;
        } catch {
          /* ignore malformed */
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}
