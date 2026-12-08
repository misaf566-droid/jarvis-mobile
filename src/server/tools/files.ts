import { z } from "zod";
import { getFile, listFiles } from "../repos/inbox";
import { relevantPassages } from "../files/parse";
import { defineTool, fail, ok } from "./types";

export const fileTools = [
  defineTool({
    name: "list_files",
    label: "Смотрю файлы",
    description: "List documents and images the user has uploaded to the app.",
    schema: z.object({}),
    async run(_input, ctx) {
      const files = await ctx.db.asUser(ctx.userId, (q) => listFiles(q, ctx.userId));
      return ok(JSON.stringify(files.slice(0, 50).map((f) => ({ id: f.id, name: f.name, kind: f.kind, pages: f.pages, chars: f.chars, uploaded: f.createdAt }))), `Файлов: ${files.length}`);
    },
  }),
  defineTool({
    name: "read_file",
    label: "Читаю документ",
    description:
      "Read an uploaded document's extracted text. Give `query` to get only the passages relevant to a question (best for long documents), or `offset` to page through the full text (12000 characters per call).",
    schema: z.object({ file_id: z.string().min(1), query: z.string().max(300).optional(), offset: z.number().int().min(0).default(0) }),
    async run(input, ctx) {
      const f = await ctx.db.asUser(ctx.userId, (q) => getFile(q, ctx.userId, input.file_id));
      if (!f) return fail("Файл не найден.");
      if (f.kind === "image") return fail("Это изображение: его содержимое доступно только моделям с поддержкой зрения при прикреплении к сообщению.");
      if (!f.text.trim()) return fail("В документе не найден текстовый слой (возможно, это скан). Распознавание сканов PDF не поддерживается — попроси загрузить фото страниц.");
      if (input.query) {
        const passages = relevantPassages(f.text, input.query);
        return ok(JSON.stringify({ file: f.name, query: input.query, passages: passages || "Совпадений не найдено." }), `Поиск по «${f.name}»`);
      }
      const chunk = f.text.slice(input.offset, input.offset + 12000);
      const next = input.offset + chunk.length < f.text.length ? input.offset + chunk.length : null;
      return ok(JSON.stringify({ file: f.name, offset: input.offset, total_chars: f.text.length, next_offset: next, text: chunk }), `Прочитан «${f.name}»`);
    },
  }),
];
