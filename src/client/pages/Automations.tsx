import { useMutation, useQuery } from "@tanstack/react-query";
import { History, Play, Plus, Trash2, Workflow } from "lucide-react";
import { useState } from "react";
import type { Automation, AutomationAction, AutomationRun, AutomationTrigger } from "../../shared/types";
import { Badge, Button, cx, Empty, ErrorBox, Field, IconButton, inputCls, Page, Segmented, Sheet, Skeleton, Toggle } from "../components/ui";
import { del, get, patch, post } from "../lib/api";
import { formatWhen, fromLocalInput, relative, toLocalInput } from "../lib/format";
import { invalidate } from "../lib/query";
import { toast } from "../state/toast";

const DAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

export function describeTrigger(t: AutomationTrigger): string {
  switch (t.type) {
    case "once":
      return `Один раз · ${formatWhen(t.at)}`;
    case "daily":
      return t.days && t.days.length && t.days.length < 7 ? `${t.days.map((d) => DAYS[d - 1]).join(", ")} в ${t.time}` : `Каждый день в ${t.time}`;
    case "weekly":
      return `${t.days.map((d) => DAYS[d - 1]).join(", ")} в ${t.time}`;
    case "interval":
      return t.minutes % 60 === 0 ? `Каждые ${t.minutes / 60} ч` : `Каждые ${t.minutes} мин`;
    case "task_completed":
      return "Когда выполнена задача";
    case "task_due":
      return `За ${t.minutesBefore} мин до срока задачи`;
  }
}

export function describeAction(a: AutomationAction): string {
  if (a.type === "notify") return `Уведомление: ${a.body || a.title}`;
  if (a.type === "briefing") return a.scope === "today" ? "Сводка на сегодня" : "План на завтра";
  return `Создать задачу «${a.title}»`;
}

type Form = { id?: string; name: string; kind: "once" | "daily" | "interval" | "task_completed" | "task_due"; at: string; time: string; days: number[]; minutes: number; before: number; action: "notify" | "briefing" | "create_task"; title: string; body: string; scope: "today" | "tomorrow" };

const blank = (): Form => ({ name: "", kind: "daily", at: "", time: "20:00", days: [1, 2, 3, 4, 5, 6, 7], minutes: 60, before: 30, action: "notify", title: "", body: "", scope: "today" });

function toForm(a: Automation): Form {
  const f = blank();
  f.id = a.id;
  f.name = a.name;
  const t = a.trigger;
  if (t.type === "once") Object.assign(f, { kind: "once", at: toLocalInput(t.at) });
  else if (t.type === "daily" || t.type === "weekly") Object.assign(f, { kind: "daily", time: t.time, days: t.days?.length ? t.days : [1, 2, 3, 4, 5, 6, 7] });
  else if (t.type === "interval") Object.assign(f, { kind: "interval", minutes: t.minutes });
  else if (t.type === "task_completed") f.kind = "task_completed";
  else Object.assign(f, { kind: "task_due", before: t.minutesBefore });
  const ac = a.action;
  if (ac.type === "notify") Object.assign(f, { action: "notify", title: ac.title, body: ac.body });
  else if (ac.type === "briefing") Object.assign(f, { action: "briefing", scope: ac.scope });
  else Object.assign(f, { action: "create_task", title: ac.title });
  return f;
}

function fromForm(f: Form): { name: string; trigger: AutomationTrigger; action: AutomationAction } {
  const trigger: AutomationTrigger =
    f.kind === "once"
      ? { type: "once", at: fromLocalInput(f.at) ?? "" }
      : f.kind === "daily"
        ? { type: "daily", time: f.time, days: f.days.length === 7 ? undefined : f.days }
        : f.kind === "interval"
          ? { type: "interval", minutes: f.minutes }
          : f.kind === "task_completed"
            ? { type: "task_completed" }
            : { type: "task_due", minutesBefore: f.before };
  const action: AutomationAction = f.action === "notify" ? { type: "notify", title: f.title.trim() || f.name.trim(), body: f.body.trim() } : f.action === "briefing" ? { type: "briefing", scope: f.scope } : { type: "create_task", title: f.title.trim() || f.name.trim() };
  return { name: f.name.trim(), trigger, action };
}

export function AutomationsPage() {
  const q = useQuery({ queryKey: ["automations"], queryFn: () => get<Automation[]>("/api/automations") });
  const [form, setForm] = useState<Form | null>(null);
  const [runsFor, setRunsFor] = useState<Automation | null>(null);
  const toggle = useMutation({ mutationFn: (a: Automation) => patch(`/api/automations/${a.id}`, { enabled: !a.enabled }), onSuccess: () => invalidate(["automations"]), onError: (e) => toast((e as Error).message, "error") });
  const runNow = useMutation({
    mutationFn: (a: Automation) => post<{ ok: boolean; detail: string }>(`/api/automations/${a.id}/run`),
    onSuccess: (r) => {
      invalidate(["automations", "notifications"]);
      toast(r.ok ? `Выполнено: ${r.detail}` : `Ошибка: ${r.detail}`, r.ok ? "success" : "error");
      invalidate(["runs"]);
    },
    onError: (e) => toast((e as Error).message, "error"),
  });
  const save = useMutation({
    mutationFn: (f: Form) => (f.id ? patch(`/api/automations/${f.id}`, fromForm(f)) : post("/api/automations", fromForm(f))),
    onSuccess: () => {
      invalidate(["automations"]);
      setForm(null);
    },
    onError: (e) => toast((e as Error).message, "error"),
  });
  const remove = useMutation({
    mutationFn: (id: string) => del(`/api/automations/${id}`),
    onSuccess: () => {
      invalidate(["automations"]);
      setForm(null);
    },
  });

  return (
    <Page title="Автоматизации" back actions={<IconButton label="Новая автоматизация" onClick={() => setForm(blank())} className="bg-accent-soft text-accent"><Plus size={20} /></IconButton>}>
      <p className="mb-3 text-[12.5px] leading-relaxed text-ink-400">Выполняются на сервере по расписанию, даже когда телефон заблокирован. Результат — push-уведомление (если включено) и запись во входящих.</p>
      {q.isLoading ? (
        <Skeleton />
      ) : q.error ? (
        <ErrorBox error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data?.length ? (
        <Empty icon={<Workflow size={26} />} title="Нет автоматизаций" text="Скажите: «Каждый день в 20:00 напоминай проверить задачи»" action={<Button variant="primary" onClick={() => setForm(blank())}>Создать</Button>} />
      ) : (
        <div className="space-y-2.5">
          {q.data.map((a) => (
            <div key={a.id} className={cx("card p-4", !a.enabled && "opacity-60")} data-testid="automation-card">
              <div className="flex items-start gap-3">
                <button className="min-w-0 flex-1 text-left" onClick={() => setForm(toForm(a))}>
                  <div className="text-[15px] font-medium text-white">{a.name}</div>
                  <div className="mt-0.5 text-[13px] text-ink-300">{describeTrigger(a.trigger)}</div>
                  <div className="text-[12.5px] text-ink-400">{describeAction(a.action)}</div>
                </button>
                <Toggle label="" checked={a.enabled} onChange={() => toggle.mutate(a)} />
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px]">
                {a.enabled && a.nextRunAt && <Badge tone="accent">Далее: {formatWhen(a.nextRunAt)}</Badge>}
                {a.lastStatus === "error" && <Badge tone="danger">Ошибка{a.failCount ? ` ×${a.failCount}` : ""}</Badge>}
                {a.lastRunAt && <span className="text-ink-400">Запуск: {relative(a.lastRunAt)}</span>}
                <span className="flex-1" />
                <IconButton label="История запусков" onClick={() => setRunsFor(a)}>
                  <History size={16} />
                </IconButton>
                <IconButton label="Запустить сейчас" onClick={() => runNow.mutate(a)} disabled={runNow.isPending}>
                  <Play size={16} />
                </IconButton>
              </div>
            </div>
          ))}
        </div>
      )}

      <Sheet open={!!form} onClose={() => setForm(null)} title={form?.id ? "Автоматизация" : "Новая автоматизация"}>
        {form && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (form.name.trim()) save.mutate(form);
            }}
          >
            <Field label="Название">
              <input className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={120} required placeholder="Вечерняя проверка задач" />
            </Field>
            <Field label="Когда">
              <select className={inputCls} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as Form["kind"] })}>
                <option value="daily">По расписанию (время и дни)</option>
                <option value="once">Один раз</option>
                <option value="interval">С интервалом</option>
                <option value="task_completed">Когда выполнена задача</option>
                <option value="task_due">Перед сроком задачи</option>
              </select>
            </Field>
            {form.kind === "once" && (
              <Field label="Дата и время">
                <input type="datetime-local" className={inputCls} value={form.at} onChange={(e) => setForm({ ...form, at: e.target.value })} required />
              </Field>
            )}
            {form.kind === "daily" && (
              <>
                <Field label="Время">
                  <input type="time" className={inputCls} value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} required />
                </Field>
                <div className="flex gap-1 py-2">
                  {DAYS.map((d, i) => {
                    const on = form.days.includes(i + 1);
                    return (
                      <button type="button" key={d} onClick={() => setForm({ ...form, days: on ? form.days.filter((x) => x !== i + 1) : [...form.days, i + 1].sort() })} className={cx("h-10 flex-1 rounded-xl text-[13px]", on ? "bg-accent text-ink-950" : "bg-white/[0.05] text-ink-300")}>
                        {d}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
            {form.kind === "interval" && (
              <Field label="Интервал, минут" hint="Минимум 15 минут">
                <input type="number" min={15} max={10080} className={inputCls} value={form.minutes} onChange={(e) => setForm({ ...form, minutes: Number(e.target.value) })} />
              </Field>
            )}
            {form.kind === "task_due" && (
              <Field label="За сколько минут до срока">
                <input type="number" min={5} max={10080} className={inputCls} value={form.before} onChange={(e) => setForm({ ...form, before: Number(e.target.value) })} />
              </Field>
            )}
            <Field label="Что сделать">
              <Segmented value={form.action} onChange={(v) => setForm({ ...form, action: v })} options={[{ value: "notify", label: "Уведомить" }, { value: "briefing", label: "Сводка" }, { value: "create_task", label: "Задача" }]} />
            </Field>
            {form.action === "notify" && (
              <>
                <Field label="Заголовок">
                  <input className={inputCls} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Проверить задачи" maxLength={120} />
                </Field>
                <Field label="Текст">
                  <input className={inputCls} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} maxLength={500} />
                </Field>
              </>
            )}
            {form.action === "briefing" && (
              <Field label="Сводка">
                <Segmented value={form.scope} onChange={(v) => setForm({ ...form, scope: v })} options={[{ value: "today", label: "На сегодня" }, { value: "tomorrow", label: "На завтра" }]} />
              </Field>
            )}
            {form.action === "create_task" && (
              <Field label="Название задачи">
                <input className={inputCls} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} maxLength={200} />
              </Field>
            )}
            <div className="mt-3 flex gap-2">
              <Button type="submit" variant="primary" full loading={save.isPending}>
                Сохранить
              </Button>
              {form.id && <Button variant="danger" icon={<Trash2 size={16} />} onClick={() => remove.mutate(form.id!)} />}
            </div>
          </form>
        )}
      </Sheet>
      <RunsSheet automation={runsFor} onClose={() => setRunsFor(null)} />
    </Page>
  );
}

function RunsSheet({ automation, onClose }: { automation: Automation | null; onClose: () => void }) {
  const q = useQuery({ queryKey: ["runs", automation?.id], queryFn: () => get<AutomationRun[]>(`/api/automations/${automation!.id}/runs`), enabled: !!automation });
  const tone = { success: "accent", error: "danger", retrying: "warn", skipped: "neutral" } as const;
  const label = { success: "успех", error: "ошибка", retrying: "повтор", skipped: "пропуск" };
  return (
    <Sheet open={!!automation} onClose={onClose} title="История запусков">
      {q.isLoading ? (
        <Skeleton />
      ) : !q.data?.length ? (
        <p className="py-6 text-center text-[14px] text-ink-300">Ещё не запускалась</p>
      ) : (
        <div className="divide-y divide-white/[0.05]">
          {q.data.map((r) => (
            <div key={r.id} className="flex items-start gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="text-[13.5px] text-ink-100">{r.detail || "—"}</div>
                <div className="text-[11.5px] text-ink-400">
                  {formatWhen(r.startedAt)}
                  {r.attempt > 1 ? ` · попытка ${r.attempt}` : ""}
                </div>
              </div>
              <Badge tone={tone[r.status]}>{label[r.status]}</Badge>
            </div>
          ))}
        </div>
      )}
    </Sheet>
  );
}
