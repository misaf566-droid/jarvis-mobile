import fs from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { capabilities, type Deps } from "../deps";
import { clearSessionCookie, requireUser, setSessionCookie } from "../http";
import * as users from "../repos/users";
import { listMemories } from "../repos/memory";
import { listProjects, listTasks } from "../repos/work";
import { listAutomations } from "../repos/automations";
import { listConversations, listMessages } from "../repos/conversations";
import { listActions, listFiles, publicFile } from "../repos/inbox";
import { HttpError, isValidTimezone } from "../util";
import { emailSchema, passwordSchema } from "../validation";

export function accountRoutes(app: FastifyInstance, d: Deps) {
  const secure = d.config.env === "production" && process.env.COOKIE_SECURE !== "false";
  const ip = (req: { ip: string }) => req.ip;

  const me = async (userId: string) => {
    const user = await users.getUser(d.db, userId);
    if (!user) throw new HttpError(401, "Нужна сессия", "no_session");
    const profile = await d.db.asUser(userId, (q) => users.getProfile(q, userId));
    return { user, profile, capabilities: capabilities(d) };
  };

  app.get("/api/health", async () => ({ ok: true, ai: !!d.provider, db: d.db.dialect }));

  app.post("/api/auth/guest", async (req, reply) => {
    d.limiter.check(`guest:${ip(req)}`, 20, 10 * 60_000);
    if (req.user) return me(req.user.id);
    const { timezone } = z.object({ timezone: z.string().max(64).optional() }).parse(req.body ?? {});
    const tz = timezone && isValidTimezone(timezone) ? timezone : "UTC";
    const user = await d.db.transaction((q) => users.createUser(q, { timezone: tz }));
    const s = await users.createSession(d.db, user.id, req.headers["user-agent"]);
    setSessionCookie(reply, s.token, secure);
    return me(user.id);
  });

  app.post("/api/auth/register", async (req, reply) => {
    d.limiter.check(`auth:${ip(req)}`, 10, 10 * 60_000);
    const b = z.object({ email: emailSchema, password: passwordSchema }).parse(req.body);
    if (await users.getUserByEmail(d.db, b.email)) throw new HttpError(409, "Этот email уже зарегистрирован", "email_taken");
    const hash = await users.hashPassword(b.password);
    if (req.user?.isGuest) {
      // Upgrade in place: the guest's data becomes the account's data.
      await users.upgradeGuest(d.db, req.user.id, b.email, hash);
      return me(req.user.id);
    }
    const user = await d.db.transaction((q) => users.createUser(q, { email: b.email, passwordHash: hash }));
    const s = await users.createSession(d.db, user.id, req.headers["user-agent"]);
    setSessionCookie(reply, s.token, secure);
    return me(user.id);
  });

  app.post("/api/auth/login", async (req, reply) => {
    d.limiter.check(`auth:${ip(req)}`, 10, 10 * 60_000);
    const b = z.object({ email: emailSchema, password: z.string().min(1).max(200) }).parse(req.body);
    const row = await users.getUserByEmail(d.db, b.email);
    const valid = row?.password_hash ? await users.verifyPassword(b.password, row.password_hash) : await users.verifyPassword(b.password, "scrypt$AAAA$AAAA").then(() => false);
    if (!row || !valid) throw new HttpError(401, "Неверный email или пароль", "bad_credentials");
    if (req.sessionToken) await users.deleteSession(d.db, req.sessionToken);
    const s = await users.createSession(d.db, row.id, req.headers["user-agent"]);
    setSessionCookie(reply, s.token, secure);
    return me(row.id);
  });

  app.post("/api/auth/logout", async (req, reply) => {
    if (req.sessionToken) await users.deleteSession(d.db, req.sessionToken);
    clearSessionCookie(reply);
    return { ok: true };
  });

  app.get("/api/me", async (req) => me(requireUser(req).id));

  app.patch("/api/profile", async (req) => {
    const user = requireUser(req);
    const patch = z.record(z.string(), z.unknown()).parse(req.body);
    if (typeof patch.timezone === "string" && !isValidTimezone(patch.timezone)) throw new HttpError(400, "Неизвестный часовой пояс", "bad_timezone");
    return d.db.asUser(user.id, (q) => users.patchProfile(q, user.id, patch));
  });

  app.get("/api/export", async (req, reply) => {
    const user = requireUser(req);
    const data = await d.db.asUser(user.id, async (q) => {
      const conversations = await listConversations(q, user.id, 1000);
      return {
        exportedAt: new Date().toISOString(),
        user: { id: user.id, email: user.email, isGuest: user.isGuest, createdAt: user.createdAt },
        profile: await users.getProfile(q, user.id),
        memory: await listMemories(q, user.id, { limit: 10000 }),
        projects: await listProjects(q, user.id),
        tasks: await listTasks(q, user.id, { limit: 10000 }),
        automations: await listAutomations(q, user.id),
        files: (await listFiles(q, user.id)).map(publicFile),
        actions: await listActions(q, user.id, 1000),
        conversations: await Promise.all(conversations.map(async (c) => ({ ...c, messages: (await listMessages(q, user.id, c.id, 10000)).map((m) => ({ role: m.role, text: m.text, createdAt: m.createdAt })) }))),
      };
    });
    reply.header("Content-Disposition", `attachment; filename="jarvis-export-${new Date().toISOString().slice(0, 10)}.json"`);
    return data;
  });

  app.delete("/api/account", async (req, reply) => {
    const user = requireUser(req);
    const { confirm } = z.object({ confirm: z.literal("DELETE") }).parse(req.body);
    void confirm;
    await fs.rm(path.join(d.config.dataDir, "uploads", user.id), { recursive: true, force: true });
    await d.db.asUser(user.id, (q) => users.deleteUser(q, user.id));
    clearSessionCookie(reply);
    return { ok: true };
  });
}
