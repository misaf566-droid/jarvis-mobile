import { z } from "zod";
import type { ToolSpec } from "../ai/types";
import { createPending, getPending, logAction, resolvePending, setPendingStatus, type PendingAction } from "../repos/inbox";
import { updateMessageMeta } from "../repos/conversations";
import { redact } from "../util";
import { automationTools } from "./automation";
import { fileTools } from "./files";
import { personalTools } from "./personal";
import { defineTool, fail, ok, type ToolContext, type ToolDef, type ToolResult } from "./types";
import { workTools } from "./work";
import { worldTools } from "./world";

const confirmTool = defineTool({
  name: "confirm_pending_action",
  label: "Подтверждаю действие",
  description:
    "Carry out or cancel an action that is waiting for the user's confirmation, ONLY after the user explicitly said yes/no to it in their latest message (e.g. 'да', 'подтверждаю', 'отмена'). Never call it on your own initiative.",
  schema: z.object({ pending_id: z.string().min(1), decision: z.enum(["confirm", "cancel"]) }),
  async run(input, ctx) {
    return resolvePendingAction(ctx, input.pending_id, input.decision, "voice");
  },
});

export const TOOLS: ToolDef[] = [...worldTools, ...workTools, ...personalTools, ...automationTools, ...fileTools, confirmTool] as unknown as ToolDef[];
const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

export function getTool(name: string): ToolDef | undefined {
  return BY_NAME.get(name);
}

let specCache: ToolSpec[] | null = null;
export function toolSpecs(): ToolSpec[] {
  if (specCache) return specCache;
  specCache = TOOLS.map((t) => {
    const schema = z.toJSONSchema(t.schema, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
    delete schema.$schema;
    return { name: t.name, description: t.description, inputSchema: schema };
  });
  return specCache;
}

export type ExecOutcome =
  | { kind: "result"; label: string; result: ToolResult }
  | { kind: "confirm"; label: string; pending: PendingAction; result: ToolResult };

function errorMessage(e: z.ZodError): string {
  return e.issues
    .slice(0, 5)
    .map((i) => `${i.path.join(".") || "input"}: ${i.message}`)
    .join("; ");
}

/** Validate, confirm-gate, execute and log one tool call. Never throws. */
export async function executeTool(name: string, rawInput: unknown, ctx: ToolContext, opts: { messageId: string | null; skipConfirm?: boolean }): Promise<ExecOutcome> {
  const tool = getTool(name);
  if (!tool) return { kind: "result", label: name, result: fail(`Unknown tool ${name}.`, "Неизвестное действие") };
  const parsed = tool.schema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    return { kind: "result", label: tool.label, result: fail(`INVALID_INPUT: ${errorMessage(parsed.error)}. Fix the arguments and call again.`, "Некорректные параметры") };
  }
  const input = parsed.data;
  try {
    if (tool.confirm && !opts.skipConfirm) {
      const c = await tool.confirm(input, ctx);
      if (c) {
        const pending = await ctx.db.asUser(ctx.userId, (q) =>
          createPending(q, ctx.userId, { conversationId: ctx.conversationId, messageId: opts.messageId, tool: name, input, title: c.title, details: c.details }),
        );
        await ctx.db.asUser(ctx.userId, (q) => logAction(q, ctx.userId, { tool: name, label: tool.label, input, status: "pending", summary: c.title }));
        return {
          kind: "confirm",
          label: tool.label,
          pending,
          result: ok(
            `NOT EXECUTED YET — waiting for the user's confirmation (pending_id=${pending.id}). A confirmation card is shown. Tell the user briefly what will happen and ask them to confirm; do not say it is done.`,
            c.title,
          ),
        };
      }
    }
    const result = await tool.run(input, ctx);
    await ctx.db.asUser(ctx.userId, (q) => logAction(q, ctx.userId, { tool: name, label: tool.label, input, status: result.ok ? "success" : "error", summary: result.summary }));
    return { kind: "result", label: tool.label, result };
  } catch (e) {
    const msg = redact((e as Error).message ?? String(e));
    console.error(`[tool ${name}]`, msg);
    await ctx.db.asUser(ctx.userId, (q) => logAction(q, ctx.userId, { tool: name, label: tool.label, input, status: "error", summary: "Внутренняя ошибка" })).catch(() => undefined);
    return { kind: "result", label: tool.label, result: fail(`Tool failed with an internal error. Tell the user it did not work.`, "Не удалось выполнить действие") };
  }
}

/** Confirm or cancel a held action (from the confirmation card or a spoken "да"). */
export async function resolvePendingAction(ctx: ToolContext, pendingId: string, decision: "confirm" | "cancel", via: "card" | "voice"): Promise<ToolResult> {
  const p = await ctx.db.asUser(ctx.userId, (q) => getPending(q, ctx.userId, pendingId));
  if (!p) return fail("Ожидающее действие не найдено.");
  if (p.status !== "pending") return fail(`Это действие уже обработано (${p.status}).`);
  if (p.expiresAt < new Date().toISOString()) {
    await ctx.db.asUser(ctx.userId, (q) => resolvePending(q, ctx.userId, p.id, "expired"));
    return fail("Срок подтверждения истёк — попроси пользователя повторить команду.");
  }
  // A spoken confirmation must come from a user message sent after the action was proposed.
  if (via === "voice" && p.createdAt >= ctx.turnStartedAt) return fail("The user has not confirmed yet. Wait for their answer.");

  if (decision === "cancel") {
    if (!(await ctx.db.asUser(ctx.userId, (q) => resolvePending(q, ctx.userId, p.id, "cancelled")))) return fail("Действие уже обработано.");
    await markConfirmation(ctx, p, "cancelled", "Отменено");
    await ctx.db.asUser(ctx.userId, (q) => logAction(q, ctx.userId, { tool: p.tool, label: p.title, input: p.input, status: "cancelled", summary: "Отменено пользователем" }));
    return ok("Action cancelled by the user.", "Действие отменено");
  }
  if (!(await ctx.db.asUser(ctx.userId, (q) => resolvePending(q, ctx.userId, p.id, "confirmed")))) return fail("Действие уже обработано.");
  const out = await executeTool(p.tool, p.input, ctx, { messageId: p.messageId, skipConfirm: true });
  const result = out.result;
  await markConfirmation(ctx, p, result.ok ? "confirmed" : "failed", result.summary);
  if (!result.ok) await ctx.db.asUser(ctx.userId, (q) => setPendingStatus(q, ctx.userId, p.id, "failed"));
  return result;
}

async function markConfirmation(ctx: ToolContext, p: PendingAction, status: "confirmed" | "cancelled" | "failed", summary: string) {
  if (!p.messageId) return;
  await ctx.db.asUser(ctx.userId, (q) =>
    updateMessageMeta(q, ctx.userId, p.messageId!, (m) => ({
      ...m,
      confirmations: (m.confirmations ?? []).map((c) => (c.id === p.id ? { ...c, status, resultSummary: summary } : c)),
    })),
  );
}
