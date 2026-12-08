import fs from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Deps } from "../deps";
import { requireUser } from "../http";
import { parseFile, UnsupportedFileError } from "../files/parse";
import { addFile, deleteFileRow, getFile, listFiles, publicFile } from "../repos/inbox";
import { getProfile } from "../repos/users";
import { HttpError, id, redact } from "../util";

export function mediaRoutes(app: FastifyInstance, d: Deps) {
  const uploadsDir = path.join(d.config.dataDir, "uploads");

  // ---- Files ----------------------------------------------------------------
  app.post("/api/files", async (req) => {
    const user = requireUser(req);
    d.limiter.check(`upload:${user.id}`, 20, 60_000);
    const part = await req.file({ limits: { fileSize: d.config.maxUploadMb * 1024 * 1024, files: 1 } });
    if (!part) throw new HttpError(400, "Файл не получен", "no_file");
    const buf = await part.toBuffer();
    if (part.file.truncated) throw new HttpError(413, `Файл больше ${d.config.maxUploadMb} МБ`, "too_large");
    if (buf.length === 0) throw new HttpError(400, "Пустой файл", "empty");
    const name = (part.filename || "file").replace(/[\\/\0]/g, "_").slice(0, 160);
    let parsed;
    try {
      parsed = await parseFile(buf, name);
    } catch (e) {
      if (e instanceof UnsupportedFileError) throw new HttpError(415, e.message, "unsupported");
      req.log.warn({ err: redact((e as Error).message) }, "parse failed");
      throw new HttpError(422, "Не удалось прочитать файл. Возможно, он повреждён или защищён паролем.", "parse_failed");
    }
    const fid = id("f_");
    const dir = path.join(uploadsDir, user.id);
    await fs.mkdir(dir, { recursive: true });
    const filePath = path.join(dir, fid); // stored without the user-controlled name or extension
    await fs.writeFile(filePath, buf, { mode: 0o600 });
    const rec = await d.db.asUser(user.id, (q) => addFile(q, user.id, { id: fid, name, mime: parsed.mime, size: buf.length, kind: parsed.kind, path: filePath, text: parsed.text, meta: parsed.meta }));
    return { ...publicFile(rec), scanned: !!parsed.meta.scanned, truncated: !!parsed.meta.truncated };
  });

  app.get("/api/files", async (req) => {
    const user = requireUser(req);
    return (await d.db.asUser(user.id, (q) => listFiles(q, user.id))).map(publicFile);
  });

  app.get("/api/files/:id/content", async (req, reply) => {
    const user = requireUser(req);
    const f = await d.db.asUser(user.id, (q) => getFile(q, user.id, (req.params as { id: string }).id));
    if (!f) throw new HttpError(404, "Файл не найден", "not_found");
    const buf = await fs.readFile(f.path).catch(() => null);
    if (!buf) throw new HttpError(404, "Файл не найден", "not_found");
    reply.header("Content-Type", f.kind === "image" ? f.mime : "application/octet-stream");
    reply.header("Content-Disposition", `${f.kind === "image" ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    reply.header("Cache-Control", "private, max-age=86400");
    reply.header("Content-Security-Policy", "default-src 'none'; sandbox");
    return reply.send(buf);
  });

  app.delete("/api/files/:id", async (req) => {
    const user = requireUser(req);
    const f = await d.db.asUser(user.id, (q) => getFile(q, user.id, (req.params as { id: string }).id));
    if (!f) return { ok: false };
    await fs.rm(f.path, { force: true });
    return { ok: await d.db.asUser(user.id, (q) => deleteFileRow(q, user.id, f.id)) };
  });

  // ---- Voice ------------------------------------------------------------------
  app.post("/api/voice/stt", { bodyLimit: 12 * 1024 * 1024 }, async (req) => {
    const user = requireUser(req);
    if (!d.stt) throw new HttpError(501, "Серверное распознавание речи не настроено", "stt_unavailable");
    d.limiter.check(`stt:${user.id}`, 40, 60_000);
    const mime = String(req.headers["content-type"] ?? "audio/webm").split(";")[0];
    if (!/^audio\//.test(mime)) throw new HttpError(415, "Ожидается аудио", "bad_audio");
    const buf = req.body as Buffer;
    if (!Buffer.isBuffer(buf) || buf.length < 500) return { text: "" };
    const profile = await d.db.asUser(user.id, (q) => getProfile(q, user.id));
    try {
      return { text: await d.stt.transcribe(buf, mime, profile.language) };
    } catch (e) {
      req.log.warn({ err: redact((e as Error).message) }, "stt failed");
      throw new HttpError(502, "Сервис распознавания речи недоступен", "stt_failed");
    }
  });

  app.post("/api/voice/tts", async (req, reply) => {
    const user = requireUser(req);
    if (!d.tts) throw new HttpError(501, "Серверный синтез речи не настроен", "tts_unavailable");
    d.limiter.check(`tts:${user.id}`, 150, 60_000);
    const b = z.object({ text: z.string().trim().min(1).max(1500), voice: z.string().max(80).nullable().optional(), speed: z.number().min(0.5).max(2).optional() }).parse(req.body);
    const profile = await d.db.asUser(user.id, (q) => getProfile(q, user.id));
    const ctrl = new AbortController();
    req.raw.on("close", () => ctrl.abort());
    try {
      const out = await d.tts.synthesize(b.text, { voice: b.voice ?? profile.voice.serverVoice, style: profile.voice.style, speed: b.speed ?? profile.voice.rate, language: profile.language, signal: ctrl.signal });
      reply.header("Content-Type", out.mime);
      reply.header("Cache-Control", "no-store");
      return reply.send(Readable.fromWeb(out.body as import("node:stream/web").ReadableStream));
    } catch (e) {
      if (ctrl.signal.aborted) return reply.status(499).send();
      req.log.warn({ err: redact((e as Error).message) }, "tts failed");
      throw new HttpError(502, "Сервис синтеза речи недоступен", "tts_failed");
    }
  });
}
