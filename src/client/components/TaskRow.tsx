import { useMutation } from "@tanstack/react-query";
import { Bell, Check } from "lucide-react";
import type { Task } from "../../shared/types";
import { patch } from "../lib/api";
import { formatWhen, isOverdue } from "../lib/format";
import { haptic } from "../lib/platform";
import { invalidate } from "../lib/query";
import { toast } from "../state/toast";
import { cx } from "./ui";

const PRIORITY_DOT: Record<Task["priority"], string> = {
  low: "bg-ink-400",
  medium: "bg-sky-400",
  high: "bg-amber-400",
  urgent: "bg-red-500",
};

export function TaskRow({ task, compact = false, onOpen }: { task: Task; compact?: boolean; onOpen?: (t: Task) => void }) {
  const done = task.status === "done";
  const toggle = useMutation({
    mutationFn: () => patch<Task>(`/api/tasks/${task.id}`, { status: done ? "todo" : "done" }),
    onSuccess: () => {
      haptic(done ? "light" : "success");
      invalidate(["tasks"]);
    },
    onError: (e) => toast((e as Error).message, "error"),
  });
  const overdue = !done && isOverdue(task.dueAt);
  return (
    <div className={cx("flex items-start gap-3 rounded-xl px-1", compact ? "py-1.5" : "py-2.5")} data-testid="task-row">
      <button
        aria-label={done ? "Вернуть в работу" : "Отметить выполненной"}
        onClick={() => toggle.mutate()}
        disabled={toggle.isPending}
        className={cx("mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full border-2 transition active:scale-90", done ? "border-accent bg-accent text-ink-950" : "border-ink-500")}
      >
        {done && <Check size={14} strokeWidth={3} />}
      </button>
      <button className="min-w-0 flex-1 text-left" onClick={() => onOpen?.(task)} disabled={!onOpen}>
        <div className={cx("text-[15px] leading-snug", done ? "text-ink-400 line-through" : "text-ink-100")}>{task.title}</div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-ink-400">
          <span className={cx("inline-block h-1.5 w-1.5 rounded-full", PRIORITY_DOT[task.priority])} />
          {task.dueAt && <span className={overdue ? "text-red-300" : ""}>{overdue ? "просрочено · " : ""}{formatWhen(task.dueAt)}</span>}
          {task.remindAt && !done && (
            <span className="inline-flex items-center gap-0.5">
              <Bell size={11} /> {formatWhen(task.remindAt)}
            </span>
          )}
          {!compact && task.projectTitle && <span className="truncate text-ink-300">{task.projectTitle}</span>}
        </div>
      </button>
    </div>
  );
}
