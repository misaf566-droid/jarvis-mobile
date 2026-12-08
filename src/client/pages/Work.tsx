import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckSquare, FolderKanban, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { PRIORITY_LABEL, PROJECT_STATUS_LABEL, TASK_STATUS_LABEL, type Priority, type Project, type ProjectEvent, type ProjectStatus, type Task, type TaskStatus } from "../../shared/types";
import { TaskRow } from "../components/TaskRow";
import { Badge, Button, cx, Empty, ErrorBox, Field, IconButton, inputCls, Page, Segmented, Sheet, Skeleton } from "../components/ui";
import { del, get, patch, post } from "../lib/api";
import { formatWhen, fromLocalInput, relative, toLocalInput } from "../lib/format";
import { invalidate } from "../lib/query";
import { useSession } from "../state/session";
import { toast } from "../state/toast";

// ---------------------------------------------------------------------------- Tasks

type TaskDraft = Partial<Task> & { title: string };

export function TaskEditor({ task, onClose, projectId }: { task: TaskDraft | null; onClose: () => void; projectId?: string }) {
  const [t, setT] = useState<TaskDraft | null>(task);
  const [prev, setPrev] = useState<TaskDraft | null>(null);
  if (task !== prev) {
    setPrev(task);
    setT(task);
  }
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => get<Project[]>("/api/projects"), enabled: !!task });
  const save = useMutation({
    mutationFn: (x: TaskDraft) => {
      const body = { title: x.title.trim(), description: x.description ?? "", priority: x.priority ?? "medium", status: x.status ?? "todo", dueAt: x.dueAt ?? null, remindAt: x.remindAt ?? null, projectId: x.projectId ?? projectId ?? null };
      return x.id ? patch<Task>(`/api/tasks/${x.id}`, body) : post<Task>("/api/tasks", body);
    },
    onSuccess: () => {
      invalidate(["tasks"]);
      onClose();
    },
    onError: (e) => toast((e as Error).message, "error"),
  });
  const remove = useMutation({
    mutationFn: (id: string) => del(`/api/tasks/${id}`),
    onSuccess: () => {
      invalidate(["tasks"]);
      onClose();
    },
  });
  return (
    <Sheet open={!!task} onClose={onClose} title={t?.id ? "Задача" : "Новая задача"}>
      {t && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (t.title.trim()) save.mutate(t);
          }}
        >
          <Field label="Название">
            <input className={inputCls} value={t.title} onChange={(e) => setT({ ...t, title: e.target.value })} autoFocus={!t.id} maxLength={200} required data-testid="task-title" />
          </Field>
          <Field label="Описание">
            <textarea className={cx(inputCls, "min-h-20")} value={t.description ?? ""} onChange={(e) => setT({ ...t, description: e.target.value })} maxLength={4000} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Срок">
              <input type="datetime-local" className={inputCls} value={toLocalInput(t.dueAt ?? null)} onChange={(e) => setT({ ...t, dueAt: fromLocalInput(e.target.value) })} />
            </Field>
            <Field label="Напомнить">
              <input type="datetime-local" className={inputCls} value={toLocalInput(t.remindAt ?? null)} onChange={(e) => setT({ ...t, remindAt: fromLocalInput(e.target.value) })} />
            </Field>
          </div>
          <Field label="Приоритет">
            <Segmented value={t.priority ?? "medium"} onChange={(v) => setT({ ...t, priority: v })} options={(Object.keys(PRIORITY_LABEL) as Priority[]).map((p) => ({ value: p, label: PRIORITY_LABEL[p] }))} />
          </Field>
          {t.id && (
            <Field label="Статус">
              <Segmented value={t.status ?? "todo"} onChange={(v) => setT({ ...t, status: v })} options={(Object.keys(TASK_STATUS_LABEL) as TaskStatus[]).map((s) => ({ value: s, label: TASK_STATUS_LABEL[s] }))} />
            </Field>
          )}
          <Field label="Проект">
            <select className={inputCls} value={t.projectId ?? projectId ?? ""} onChange={(e) => setT({ ...t, projectId: e.target.value || null })}>
              <option value="">Без проекта</option>
              {projects.data?.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </Field>
          <div className="mt-3 flex gap-2">
            <Button type="submit" variant="primary" full loading={save.isPending}>
              Сохранить
            </Button>
            {t.id && <Button variant="danger" onClick={() => remove.mutate(t.id!)} icon={<Trash2 size={16} />} />}
          </div>
        </form>
      )}
    </Sheet>
  );
}

export function TasksPage() {
  const [filter, setFilter] = useState<"open" | "done">("open");
  const [editing, setEditing] = useState<TaskDraft | null>(null);
  const q = useQuery({ queryKey: ["tasks", filter], queryFn: () => get<Task[]>(`/api/tasks?status=${filter}`) });
  const now = Date.now();
  const endToday = new Date();
  endToday.setHours(23, 59, 59, 999);
  const groups =
    filter === "done"
      ? [{ title: "Выполнено", items: q.data ?? [] }]
      : [
          { title: "Просрочено", items: (q.data ?? []).filter((t) => t.dueAt && new Date(t.dueAt).getTime() < now) },
          { title: "Сегодня", items: (q.data ?? []).filter((t) => t.dueAt && new Date(t.dueAt).getTime() >= now && new Date(t.dueAt) <= endToday) },
          { title: "Позже", items: (q.data ?? []).filter((t) => t.dueAt && new Date(t.dueAt) > endToday) },
          { title: "Без срока", items: (q.data ?? []).filter((t) => !t.dueAt) },
        ];
  return (
    <Page
      title="Задачи"
      actions={
        <IconButton label="Новая задача" onClick={() => setEditing({ title: "" })} className="bg-accent-soft text-accent">
          <Plus size={20} />
        </IconButton>
      }
    >
      <Segmented className="mb-4" value={filter} onChange={setFilter} options={[{ value: "open", label: "Активные" }, { value: "done", label: "Выполненные" }]} />
      {q.isLoading ? (
        <Skeleton />
      ) : q.error ? (
        <ErrorBox error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data?.length ? (
        <Empty icon={<CheckSquare size={26} />} title={filter === "open" ? "Нет активных задач" : "Пока ничего не выполнено"} text="Скажите ассистенту: «Добавь задачу купить продукты завтра»" action={filter === "open" && <Button variant="primary" onClick={() => setEditing({ title: "" })}>Добавить задачу</Button>} />
      ) : (
        groups
          .filter((g) => g.items.length)
          .map((g) => (
            <section key={g.title} className="mb-4">
              <h2 className={cx("mb-1 px-1 text-[13px] font-medium uppercase tracking-wider", g.title === "Просрочено" ? "text-red-300" : "text-ink-300")}>
                {g.title} · {g.items.length}
              </h2>
              <div className="card px-3">
                {g.items.map((t) => (
                  <TaskRow key={t.id} task={t} onOpen={setEditing} />
                ))}
              </div>
            </section>
          ))
      )}
      <TaskEditor task={editing} onClose={() => setEditing(null)} />
    </Page>
  );
}

// ---------------------------------------------------------------------------- Projects

const STATUS_TONE: Record<ProjectStatus, "accent" | "info" | "warn" | "neutral"> = { active: "accent", planned: "info", paused: "warn", done: "neutral" };

export function ProjectsPage() {
  const showCompleted = useSession((s) => s.profile!.projects.showCompleted);
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState("");
  const nav = useNavigate();
  const q = useQuery({ queryKey: ["projects"], queryFn: () => get<Project[]>("/api/projects") });
  const create = useMutation({
    mutationFn: () => post<Project>("/api/projects", { title: title.trim(), status: "active" }),
    onSuccess: (p) => {
      invalidate(["projects"]);
      setCreating(false);
      setTitle("");
      nav(`/projects/${p.id}`);
    },
    onError: (e) => toast((e as Error).message, "error"),
  });
  const list = (q.data ?? []).filter((p) => showCompleted || p.status !== "done");
  return (
    <Page
      title="Проекты"
      actions={
        <IconButton label="Новый проект" onClick={() => setCreating(true)} className="bg-accent-soft text-accent">
          <Plus size={20} />
        </IconButton>
      }
    >
      {q.isLoading ? (
        <Skeleton />
      ) : q.error ? (
        <ErrorBox error={q.error} onRetry={() => q.refetch()} />
      ) : !list.length ? (
        <Empty icon={<FolderKanban size={26} />} title="Проектов пока нет" text="Скажите: «Создай проект по разработке сайта» — ассистент предложит структуру и задачи." action={<Button variant="primary" onClick={() => setCreating(true)}>Создать проект</Button>} />
      ) : (
        <div className="space-y-2.5">
          {list.map((p) => {
            const total = p.taskCount ?? 0;
            const done = p.doneCount ?? 0;
            return (
              <Link key={p.id} to={`/projects/${p.id}`} className="card block p-4 active:bg-white/[0.04]" data-testid="project-card">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[16px] font-medium text-white">{p.title}</div>
                    {p.description && <div className="mt-0.5 line-clamp-2 text-[13px] text-ink-300">{p.description}</div>}
                  </div>
                  <Badge tone={STATUS_TONE[p.status]}>{PROJECT_STATUS_LABEL[p.status]}</Badge>
                </div>
                <div className="mt-3 flex items-center gap-3">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.07]">
                    <div className="h-full rounded-full bg-accent" style={{ width: total ? `${(done / total) * 100}%` : "0%" }} />
                  </div>
                  <span className="text-[12px] tabular-nums text-ink-300">
                    {done}/{total}
                  </span>
                  {p.deadline && <span className="text-[12px] text-ink-400">до {formatWhen(p.deadline, false)}</span>}
                </div>
              </Link>
            );
          })}
        </div>
      )}
      <Sheet open={creating} onClose={() => setCreating(false)} title="Новый проект">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (title.trim()) create.mutate();
          }}
        >
          <Field label="Название">
            <input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus maxLength={200} />
          </Field>
          <Button type="submit" variant="primary" full className="mt-3" loading={create.isPending}>
            Создать
          </Button>
          <p className="mt-3 text-[12px] text-ink-400">Совет: попросите ассистента создать проект голосом — он сразу предложит этапы и задачи.</p>
        </form>
      </Sheet>
    </Page>
  );
}

export function ProjectDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const [editing, setEditing] = useState<TaskDraft | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const q = useQuery({ queryKey: ["project", id], queryFn: () => get<{ project: Project; tasks: Task[]; events: ProjectEvent[] }>(`/api/projects/${id}`) });
  const [form, setForm] = useState<Partial<Project>>({});
  const update = useMutation({
    mutationFn: (b: Partial<Project>) => patch<Project>(`/api/projects/${id}`, b),
    onSuccess: () => {
      invalidate(["projects"]);
      setEditOpen(false);
    },
    onError: (e) => toast((e as Error).message, "error"),
  });
  const remove = useMutation({
    mutationFn: () => del(`/api/projects/${id}?withTasks=true`),
    onSuccess: () => {
      invalidate(["projects", "tasks"]);
      nav("/projects");
    },
  });
  if (q.isLoading) return <Page back="/projects" title=" "><Skeleton rows={4} /></Page>;
  if (q.error || !q.data) return <Page back="/projects" title="Проект"><ErrorBox error={q.error} onRetry={() => q.refetch()} /></Page>;
  const { project: p, tasks, events } = q.data;
  const open = tasks.filter((t) => t.status !== "done");
  const done = tasks.filter((t) => t.status === "done");
  return (
    <Page back="/projects" title={p.title} subtitle={`${PROJECT_STATUS_LABEL[p.status]} · ${PRIORITY_LABEL[p.priority]} приоритет${p.deadline ? ` · до ${formatWhen(p.deadline, false)}` : ""}`} actions={<Button variant="ghost" className="min-h-9 px-3 text-[13px]" onClick={() => { setForm({ title: p.title, description: p.description, status: p.status, priority: p.priority, deadline: p.deadline, notes: p.notes }); setEditOpen(true); }}>Изменить</Button>}>
      {p.description && <p className="mb-4 whitespace-pre-wrap text-[14px] leading-relaxed text-ink-200">{p.description}</p>}
      <section className="mb-4">
        <div className="mb-1 flex items-center justify-between px-1">
          <h2 className="text-[13px] font-medium uppercase tracking-wider text-ink-300">Задачи · {open.length}</h2>
          <button className="text-[13px] text-accent" onClick={() => setEditing({ title: "", projectId: p.id })}>
            + Задача
          </button>
        </div>
        <div className="card px-3">
          {open.length ? open.map((t) => <TaskRow key={t.id} task={t} onOpen={setEditing} />) : <p className="py-4 text-[14px] text-ink-400">Открытых задач нет</p>}
        </div>
      </section>
      {done.length > 0 && (
        <section className="mb-4">
          <h2 className="mb-1 px-1 text-[13px] font-medium uppercase tracking-wider text-ink-300">Выполнено · {done.length}</h2>
          <div className="card px-3">
            {done.map((t) => (
              <TaskRow key={t.id} task={t} onOpen={setEditing} />
            ))}
          </div>
        </section>
      )}
      {p.notes && (
        <section className="mb-4">
          <h2 className="mb-1 px-1 text-[13px] font-medium uppercase tracking-wider text-ink-300">Заметки</h2>
          <div className="card whitespace-pre-wrap p-4 text-[14px] text-ink-200">{p.notes}</div>
        </section>
      )}
      <section className="mb-4">
        <h2 className="mb-1 px-1 text-[13px] font-medium uppercase tracking-wider text-ink-300">История</h2>
        <div className="card px-4 py-2">
          {events.length ? (
            events.slice(0, 30).map((e) => (
              <div key={e.id} className="flex gap-3 py-2 text-[13px]">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                <span className="flex-1 text-ink-200">{e.detail}</span>
                <span className="shrink-0 text-ink-400">{relative(e.createdAt)}</span>
              </div>
            ))
          ) : (
            <p className="py-2 text-[13px] text-ink-400">Пока пусто</p>
          )}
        </div>
      </section>
      <TaskEditor task={editing} onClose={() => setEditing(null)} projectId={p.id} />
      <Sheet open={editOpen} onClose={() => setEditOpen(false)} title="Проект">
        <Field label="Название">
          <input className={inputCls} value={form.title ?? ""} onChange={(e) => setForm({ ...form, title: e.target.value })} />
        </Field>
        <Field label="Описание">
          <textarea className={cx(inputCls, "min-h-20")} value={form.description ?? ""} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Field>
        <Field label="Статус">
          <Segmented value={form.status ?? "active"} onChange={(v) => setForm({ ...form, status: v })} options={(Object.keys(PROJECT_STATUS_LABEL) as ProjectStatus[]).map((s) => ({ value: s, label: PROJECT_STATUS_LABEL[s] }))} />
        </Field>
        <Field label="Приоритет">
          <Segmented value={form.priority ?? "medium"} onChange={(v) => setForm({ ...form, priority: v })} options={(Object.keys(PRIORITY_LABEL) as Priority[]).map((s) => ({ value: s, label: PRIORITY_LABEL[s] }))} />
        </Field>
        <Field label="Дедлайн">
          <input type="date" className={inputCls} value={form.deadline ? toLocalInput(form.deadline).slice(0, 10) : ""} onChange={(e) => setForm({ ...form, deadline: e.target.value || null })} />
        </Field>
        <Field label="Заметки">
          <textarea className={cx(inputCls, "min-h-24")} value={form.notes ?? ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </Field>
        <div className="mt-3 flex gap-2">
          <Button variant="primary" full loading={update.isPending} onClick={() => update.mutate(form)}>
            Сохранить
          </Button>
          <Button variant="danger" icon={<Trash2 size={16} />} onClick={() => confirm(`Удалить проект «${p.title}» вместе с задачами?`) && remove.mutate()} />
        </div>
      </Sheet>
    </Page>
  );
}
