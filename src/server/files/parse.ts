// Safe document parsing: type is decided from the file's bytes (not its name or
// declared MIME), and only text is extracted — nothing is executed.
import JSZip from "jszip";
import type { FileKind } from "../../shared/types";

export const MAX_TEXT_CHARS = 400_000;

export interface Parsed {
  kind: FileKind;
  mime: string;
  text: string;
  meta: Record<string, unknown>;
}

export class UnsupportedFileError extends Error {}

function startsWith(buf: Buffer, sig: number[], offset = 0): boolean {
  return sig.every((b, i) => buf[offset + i] === b);
}

export async function detectKind(buf: Buffer, name: string): Promise<{ kind: FileKind; mime: string }> {
  if (startsWith(buf, [0x25, 0x50, 0x44, 0x46, 0x2d])) return { kind: "pdf", mime: "application/pdf" };
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47])) return { kind: "image", mime: "image/png" };
  if (startsWith(buf, [0xff, 0xd8, 0xff])) return { kind: "image", mime: "image/jpeg" };
  if (startsWith(buf, [0x47, 0x49, 0x46, 0x38])) return { kind: "image", mime: "image/gif" };
  if (startsWith(buf, [0x52, 0x49, 0x46, 0x46]) && startsWith(buf, [0x57, 0x45, 0x42, 0x50], 8)) return { kind: "image", mime: "image/webp" };
  if (startsWith(buf, [0x50, 0x4b, 0x03, 0x04])) {
    const zip = await JSZip.loadAsync(buf).catch(() => null);
    if (zip?.file("word/document.xml")) return { kind: "docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
    if (zip?.file("xl/workbook.xml")) return { kind: "xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
    throw new UnsupportedFileError("Этот архив не похож на документ DOCX или таблицу XLSX.");
  }
  // Text-like: must decode as UTF-8 and contain no NUL bytes.
  const sample = buf.subarray(0, 65536);
  if (sample.includes(0)) throw new UnsupportedFileError("Неподдерживаемый формат файла.");
  const decoded = new TextDecoder("utf-8", { fatal: false }).decode(sample);
  const bad = (decoded.match(/�/g) ?? []).length;
  if (bad > sample.length * 0.01) throw new UnsupportedFileError("Файл не похож на текст в кодировке UTF-8.");
  const lower = name.toLowerCase();
  if (lower.endsWith(".csv") || lower.endsWith(".tsv")) return { kind: "csv", mime: "text/csv" };
  return { kind: "text", mime: "text/plain" };
}

// ---- CSV -------------------------------------------------------------------

export function parseCsv(input: string): string[][] {
  const firstLine = input.split(/\r?\n/, 1)[0] ?? "";
  const counts = { ",": 0, ";": 0, "\t": 0 } as Record<string, number>;
  for (const ch of firstLine) if (ch in counts) counts[ch]++;
  const delim = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][1] > 0 ? Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0] : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c === '"' && input[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === delim) {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && input[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((v) => v.trim() !== ""));
}

function toNumber(v: string): number | null {
  const s = v.replace(/\s/g, "").replace(/,(?=\d{1,2}$)/, ".");
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Number(s);
}

/** Summarise a table: shape, header, per-column numeric statistics, then the rows. */
export function describeTable(rows: string[][], title: string, maxRows = 400): string {
  if (rows.length === 0) return `${title}: пусто`;
  const header = rows[0];
  const data = rows.slice(1);
  const lines = [`${title}: ${data.length} строк × ${header.length} столбцов`, `Столбцы: ${header.map((h, i) => h || `#${i + 1}`).join(" | ")}`];
  const stats: string[] = [];
  header.forEach((h, ci) => {
    const nums = data.map((r) => toNumber(r[ci] ?? "")).filter((n): n is number => n !== null);
    if (nums.length >= Math.max(2, data.length * 0.6)) {
      const sum = nums.reduce((a, b) => a + b, 0);
      stats.push(`• ${h || `#${ci + 1}`}: сумма ${round(sum)}, среднее ${round(sum / nums.length)}, мин ${round(Math.min(...nums))}, макс ${round(Math.max(...nums))}`);
    }
  });
  if (stats.length) lines.push("Числовые столбцы:", ...stats);
  lines.push("Данные:");
  for (const r of rows.slice(0, maxRows + 1)) lines.push(r.join(" | "));
  if (data.length > maxRows) lines.push(`… ещё ${data.length - maxRows} строк`);
  return lines.join("\n");
}

function round(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

// ---- XLSX ------------------------------------------------------------------

function xmlText(s: string): string {
  return s
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function colIndex(ref: string): number {
  const letters = ref.match(/^[A-Z]+/)?.[0] ?? "A";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export async function parseXlsx(buf: Buffer): Promise<{ sheets: { name: string; rows: string[][] }[] }> {
  const zip = await JSZip.loadAsync(buf);
  const shared: string[] = [];
  const ss = await zip.file("xl/sharedStrings.xml")?.async("string");
  if (ss) for (const m of ss.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(xmlText(m[1].replace(/<rPh[\s\S]*?<\/rPh>/g, "")));
  const wb = (await zip.file("xl/workbook.xml")?.async("string")) ?? "";
  const rels = (await zip.file("xl/_rels/workbook.xml.rels")?.async("string")) ?? "";
  const relMap = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g)) relMap.set(m[1], m[2]);
  for (const m of rels.matchAll(/<Relationship[^>]*Target="([^"]+)"[^>]*Id="([^"]+)"/g)) relMap.set(m[2], m[1]);
  const sheets: { name: string; rows: string[][] }[] = [];
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const tag = m[0];
    const name = xmlText(tag.match(/name="([^"]*)"/)?.[1] ?? "Лист");
    const rid = tag.match(/r:id="([^"]+)"/)?.[1];
    const target = rid ? relMap.get(rid) : undefined;
    if (!target) continue;
    const p = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
    const xml = await zip.file(p)?.async("string");
    if (!xml) continue;
    const rows: string[][] = [];
    for (const r of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const row: string[] = [];
      for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = c[1];
        const inner = c[2] ?? "";
        const ref = attrs.match(/r="([A-Z]+\d+)"/)?.[1];
        const type = attrs.match(/t="([^"]+)"/)?.[1];
        let val = "";
        if (type === "s") val = shared[Number(inner.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? -1)] ?? "";
        else if (type === "inlineStr") val = xmlText(inner.match(/<is>([\s\S]*?)<\/is>/)?.[1] ?? "");
        else val = xmlText(inner.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? "");
        const idx = ref ? colIndex(ref) : row.length;
        while (row.length < idx) row.push("");
        row[idx] = val;
      }
      if (row.some((v) => v !== "")) rows.push(row);
    }
    sheets.push({ name, rows });
    if (sheets.length >= 20) break;
  }
  return { sheets };
}

// ---- Entry point ---------------------------------------------------------------

export async function parseFile(buf: Buffer, name: string): Promise<Parsed> {
  const { kind, mime } = await detectKind(buf, name);
  let text = "";
  const meta: Record<string, unknown> = {};
  switch (kind) {
    case "pdf": {
      const { getDocumentProxy, extractText } = await import("unpdf");
      const pdf = await getDocumentProxy(new Uint8Array(buf));
      const { totalPages, text: pages } = await extractText(pdf, { mergePages: false });
      meta.pages = totalPages;
      text = (pages as string[]).map((t, i) => `--- Страница ${i + 1} ---\n${t.trim()}`).join("\n\n");
      if (text.replace(/--- Страница \d+ ---/g, "").trim().length < 20) meta.scanned = true;
      break;
    }
    case "docx": {
      const mammoth = await import("mammoth");
      text = (await mammoth.extractRawText({ buffer: buf })).value.replace(/\n{3,}/g, "\n\n").trim();
      break;
    }
    case "xlsx": {
      const { sheets } = await parseXlsx(buf);
      meta.sheets = sheets.map((s) => s.name);
      text = sheets.map((s) => describeTable(s.rows, `Лист «${s.name}»`)).join("\n\n");
      break;
    }
    case "csv": {
      const rows = parseCsv(buf.toString("utf8").replace(/^﻿/, ""));
      meta.rows = Math.max(0, rows.length - 1);
      text = describeTable(rows, "Таблица");
      break;
    }
    case "text":
      text = buf.toString("utf8").replace(/^﻿/, "");
      break;
    case "image":
      text = "";
      break;
  }
  if (text.length > MAX_TEXT_CHARS) {
    meta.truncated = true;
    text = text.slice(0, MAX_TEXT_CHARS);
  }
  return { kind, mime, text, meta };
}

/** Pick the passages of a long document most relevant to a question (keyword overlap). */
export function relevantPassages(text: string, query: string, maxChars = 12000): string {
  const words = query
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 2)
    .map((w) => (w.length > 5 ? w.slice(0, -2) : w));
  const chunks = text.split(/\n\s*\n/).flatMap((c) => (c.length > 1500 ? c.match(/[\s\S]{1,1500}/g) ?? [] : [c]));
  const scored = chunks.map((c, i) => {
    const lc = c.toLowerCase();
    return { i, c, s: words.reduce((acc, w) => acc + (lc.includes(w) ? 1 : 0), 0) };
  });
  const picked = scored
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, 12)
    .sort((a, b) => a.i - b.i);
  let out = "";
  for (const p of picked) {
    if (out.length + p.c.length > maxChars) break;
    out += p.c + "\n\n";
  }
  return out.trim();
}

/** Extractive summary for basic mode (no AI): the most informative sentences in original order. */
export function extractiveSummary(text: string, sentences = 5): string {
  const clean = text.replace(/--- Страница \d+ ---/g, " ").replace(/\s+/g, " ");
  const sents = clean.match(/[^.!?…]+[.!?…]+/g)?.map((s) => s.trim()).filter((s) => s.length > 40 && s.length < 400) ?? [];
  if (sents.length <= sentences) return sents.join(" ") || clean.slice(0, 600);
  const freq = new Map<string, number>();
  const toks = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 3);
  for (const s of sents) for (const w of toks(s)) freq.set(w, (freq.get(w) ?? 0) + 1);
  const scored = sents.map((s, i) => {
    const t = toks(s);
    const score = t.reduce((a, w) => a + (freq.get(w) ?? 0), 0) / Math.max(1, t.length) + (i < 3 ? 1.5 : 0);
    return { s, i, score };
  });
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, sentences)
    .sort((a, b) => a.i - b.i)
    .map((x) => x.s)
    .join(" ");
}
