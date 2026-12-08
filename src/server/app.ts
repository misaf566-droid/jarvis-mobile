import fs from "node:fs";
import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import type { Config } from "./config";
import type { Db } from "./db";
import { createChatProvider } from "./ai";
import type { ChatProvider } from "./ai/types";
import { createScheduler } from "./automations/scheduler";
import type { Deps } from "./deps";
import { RateLimiter, registerAuthHooks, registerCsrfGuard, registerErrorHandler, registerSecurityHeaders } from "./http";
import { accountRoutes } from "./routes/account";
import { chatRoutes } from "./routes/chat";
import { dataRoutes } from "./routes/data";
import { mediaRoutes } from "./routes/media";
import { createNotifier, type Notifier } from "./services/push";
import { createSearchProvider, type SearchProvider } from "./services/search";
import { createStt, createTts, type SttProvider, type TtsProvider } from "./services/voice";

export interface BuildOptions {
  config: Config;
  db: Db;
  /** Overrides for tests. */
  provider?: ChatProvider | null;
  search?: SearchProvider | null;
  notifier?: Notifier;
  stt?: SttProvider | null;
  tts?: TtsProvider | null;
  logger?: boolean;
}

export async function buildApp(opts: BuildOptions): Promise<{ app: FastifyInstance; deps: Deps }> {
  const { config, db } = opts;
  const app = Fastify({
    logger: opts.logger === false ? false : { level: config.env === "production" ? "info" : "warn", redact: ["req.headers.cookie", "req.headers.authorization"] },
    // Trust X-Forwarded-* only from proxies on loopback/private networks (nginx, Caddy, Docker),
    // so clients cannot spoof their IP to dodge rate limits. Override with TRUST_PROXY.
    trustProxy: process.env.TRUST_PROXY === "true" ? true : process.env.TRUST_PROXY === "false" ? false : (process.env.TRUST_PROXY ?? "loopback,linklocal,uniquelocal"),
    bodyLimit: 1024 * 1024,
  });

  const notifier = opts.notifier ?? (await createNotifier(config, db));
  const deps: Deps = {
    config,
    db,
    provider: opts.provider !== undefined ? opts.provider : createChatProvider(config),
    search: opts.search !== undefined ? opts.search : createSearchProvider(config),
    notifier,
    stt: opts.stt !== undefined ? opts.stt : createStt(config),
    tts: opts.tts !== undefined ? opts.tts : createTts(config),
    scheduler: createScheduler({ db, notifier }),
    limiter: new RateLimiter(),
  };

  await app.register(cookie);
  await app.register(multipart);
  app.addContentTypeParser(/^audio\/.*/, { parseAs: "buffer", bodyLimit: 12 * 1024 * 1024 }, (_req, body, done) => done(null, body));
  registerSecurityHeaders(app);
  registerCsrfGuard(app);
  registerAuthHooks(app, db);
  registerErrorHandler(app);

  accountRoutes(app, deps);
  chatRoutes(app, deps);
  dataRoutes(app, deps);
  mediaRoutes(app, deps);

  // ---- Web app (built PWA) ----
  const webRoot = config.webDist;
  if (fs.existsSync(path.join(webRoot, "index.html"))) {
    await app.register(fastifyStatic, {
      root: webRoot,
      wildcard: false,
      index: false,
      setHeaders(res, filePath) {
        if (filePath.includes(`${path.sep}assets${path.sep}`)) res.header("Cache-Control", "public, max-age=31536000, immutable");
        else res.header("Cache-Control", "no-cache");
        if (filePath.endsWith("sw.js")) res.header("Service-Worker-Allowed", "/");
        if (filePath.endsWith(".webmanifest")) res.header("Content-Type", "application/manifest+json");
      },
    });
    const indexHtml = fs.readFileSync(path.join(webRoot, "index.html"));
    app.get("/*", async (req, reply) => {
      const url = req.url.split("?")[0];
      const file = path.normalize(path.join(webRoot, url));
      if (file.startsWith(webRoot) && url !== "/" && fs.existsSync(file) && fs.statSync(file).isFile()) return reply.sendFile(path.relative(webRoot, file));
      if (url.startsWith("/api/") || /\.[a-z0-9]{2,5}$/i.test(url)) return reply.status(404).send({ error: "Not found" });
      return reply.type("text/html").header("Cache-Control", "no-cache").send(indexHtml);
    });
  }

  app.setNotFoundHandler((req, reply) => reply.status(404).send({ error: "Not found", code: "not_found" }));
  return { app, deps };
}
