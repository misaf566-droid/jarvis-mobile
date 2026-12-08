// Cross-cutting HTTP concerns: sessions, CSRF guard, rate limits, security headers.
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Db } from "./db";
import type { User } from "../shared/types";
import { touchUser, userForToken } from "./repos/users";
import { HttpError } from "./util";

export const SESSION_COOKIE = "jm_sid";

declare module "fastify" {
  interface FastifyRequest {
    user: User | null;
    sessionToken: string | null;
  }
}

export function setSessionCookie(reply: FastifyReply, token: string, secure: boolean) {
  reply.setCookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: "lax", secure, path: "/", maxAge: 365 * 24 * 3600 });
}

export function clearSessionCookie(reply: FastifyReply) {
  reply.clearCookie(SESSION_COOKIE, { path: "/" });
}

export function registerAuthHooks(app: FastifyInstance, db: Db) {
  app.decorateRequest("user", null);
  app.decorateRequest("sessionToken", null);
  const touched = new Map<string, number>();
  app.addHook("onRequest", async (req) => {
    if (!req.url.startsWith("/api/")) return;
    const token = req.cookies?.[SESSION_COOKIE];
    if (!token) return;
    const user = await userForToken(db, token);
    if (user) {
      req.user = user;
      req.sessionToken = token;
      const last = touched.get(user.id) ?? 0;
      if (Date.now() - last > 10 * 60_000) {
        touched.set(user.id, Date.now());
        void touchUser(db, user.id).catch(() => undefined);
      }
    }
  });
}

export function requireUser(req: FastifyRequest): User {
  if (!req.user) throw new HttpError(401, "Нужна сессия", "no_session");
  return req.user;
}

/**
 * CSRF protection: every state-changing API call must carry a custom header, which a
 * cross-site form or image can't add and which forces a CORS preflight (no CORS is enabled).
 */
export function registerCsrfGuard(app: FastifyInstance) {
  app.addHook("onRequest", async (req) => {
    if (!req.url.startsWith("/api/") || req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return;
    if (req.headers["x-requested-with"] !== "jarvis") throw new HttpError(403, "Запрос отклонён", "csrf");
  });
}

/** Fixed-window in-memory rate limiter keyed by user or IP. */
export class RateLimiter {
  private hits = new Map<string, { n: number; reset: number }>();
  check(key: string, limit: number, windowMs: number): void {
    const now = Date.now();
    const cur = this.hits.get(key);
    if (!cur || cur.reset < now) {
      this.hits.set(key, { n: 1, reset: now + windowMs });
      if (this.hits.size > 50_000) for (const [k, v] of this.hits) if (v.reset < now) this.hits.delete(k);
      return;
    }
    cur.n++;
    if (cur.n > limit) throw new HttpError(429, "Слишком много запросов. Подожди немного.", "rate_limited");
  }
}

export function registerSecurityHeaders(app: FastifyInstance) {
  app.addHook("onSend", async (req, reply, payload) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Referrer-Policy", "strict-origin-when-cross-origin");
    reply.header("X-Frame-Options", "DENY");
    reply.header("Permissions-Policy", "microphone=(self), geolocation=(self), camera=()");
    if (!req.url.startsWith("/api/")) {
      reply.header(
        "Content-Security-Policy",
        [
          "default-src 'self'",
          "script-src 'self' 'wasm-unsafe-eval'",
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data: blob:",
          "media-src 'self' blob: data:",
          "connect-src 'self'",
          "font-src 'self' data:",
          "worker-src 'self'",
          "manifest-src 'self'",
          "frame-ancestors 'none'",
          "base-uri 'self'",
          "form-action 'self'",
        ].join("; "),
      );
    }
    return payload;
  });
}

export function registerErrorHandler(app: FastifyInstance) {
  app.setErrorHandler((err, req, reply) => {
    const e = err as Error & { statusCode?: number; code?: string; validation?: unknown };
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.message, code: err.code });
    if (e.name === "ZodError") {
      const issues = (err as unknown as { issues: { path: (string | number)[]; message: string }[] }).issues;
      return reply.status(400).send({ error: issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "), code: "invalid" });
    }
    if (e.statusCode && e.statusCode < 500) return reply.status(e.statusCode).send({ error: e.statusCode === 413 ? "Файл слишком большой" : e.message, code: e.code ?? "bad_request" });
    req.log.error({ err: { message: e.message, stack: e.stack } }, "unhandled");
    return reply.status(500).send({ error: "Внутренняя ошибка сервера", code: "internal" });
  });
}
