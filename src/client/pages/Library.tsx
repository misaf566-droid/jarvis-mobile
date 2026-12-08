import { useMutation, useQuery } from "@tanstack/react-query";
import { Activity, Bell, Brain, ChevronRight, FileText, Globe, Pencil, Plus, Search, Settings2, Trash2, Upload, Workflow } from "lucide-react";
import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { MEMORY_CATEGORIES, type ActionLogEntry, type AppNotification, type Memory, type MemoryCategory, type StoredFile } from "../../shared/types";
import { ACCEPT, uploadFile } from "../components/Composer";
import { Badge, Button, cx, Empty, ErrorBox, Field, IconButton, inputCls, Page, Sheet, Skeleton } from "../components/ui";
import { ApiError, del, get, patch, post } from "../lib/api";
import { bytes, relative } from "../lib/format";
import { invalidate } from "../lib/query";
import { useAssistant } from "../state/assistant";
import { useSession } from "../state/session";
import { toast } from "../state/toast";
import { voice } from "../voice/engine";

export function MorePage() {
  const items = [
    { to: "/memory", icon: Brain, title: "Память", text: "Что ассистент знает о вас" },
    { to: "/automations", icon: Workflow, title: "Автоматизации", text: "Напоминания и регулярные задачи" },
    { to: "/search", icon: Globe, title: "Веб-поиск", text: "Поиск в интернете с источниками" },
    { to: "/files", icon: FileText, title: "Файлы", text: "PDF, DOCX, XLSX, CSV, TXT, фото" },
    { to: "/notifications", icon: Bell, title: "Уведомления", text: "Входящие от ассистента" },
    { to: "/activity", icon: Activity, title: "Журнал действий", text: "Что и когда делал ассистент" },
    { to: "/settings", icon: Settings2, title: "Настройки", text: "Голос, характер, доступы, аккаунт" },
  ];
  return (
    <Page title="Ещё">
      <div className="grid grid-cols-2 gap-2.5">
        {items.map((i) => (
          <Link key={i.to} to={i.to} className="card flex flex-col gap-2 p-4 active:bg-white/[0.04]">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-accent-soft text-accent">
              <i.icon size={20} />
            </span>
            <span className="text-[15px] font-medium text-white">{i.title}</span>
            <span className="text-[12px] leading-snug text-ink-400">{i.text}</span>
          </Link>
        ))}
      </div>
    </Page>
  );
}

// ---------------------------------------------------------------------------- Memory

export function MemoryPage() {
  const enabled = useSession((s) => s.profile!.memory.enabled);
  const [search, setSearch] = useState("");
  const [cat, setCat] = useState<MemoryCategory | "">("");
  const [edit, setEdit] = useState<Partial<Memory> | null>(null);
  const q = useQuery({ queryKey: ["memory", search, cat], queryFn: () => get<Memory[]>(`/api/memory?${new URLSearchParams({ ...(search && { q: search }), ...(cat && { category: cat }) })}`) });
  const save = useMutation({
    mutationFn: (m: Partial<Memory>) => (m.id ? patch(`/api/memory/${m.id}`, { content: m.content, category: m.category }) : post("/api/memory", { content: m.content, category: m.category ?? "personal" })),
    onSuccess: () => {
      invalidate(["memory"]);
      setEdit(null);
    },
    onError: (e) => toast((e as Error).message, "error"),
  });
  const remove = useMutation({ mutationFn: (id: string) => del(`/api/memory/${id}`), onSuccess: () => invalidate(["memory"]) });
  const label = (c: MemoryCategory) => MEMORY_CATEGORIES.find((x) => x.id === c)?.label ?? c;
  return (
    <Page title="Память" back actions={<IconButton label="Добавить" onClick={() => setEdit({ content: "", category: "personal" })} className="bg-accent-soft text-accent"><Plus size={20} /></IconButton>}>
      {!enabled && (
        <Link to="/settings/memory" className="mb-3 block rounded-2xl border border-amber-300/20 bg-amber-400/[0.07] p-3 text-[13px] text-amber-200">
          Память выключена — ассистент не использует эти записи. Включить →
        </Link>
      )}
      <div className="relative mb-3">
        <Search size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" />
        <input className={cx(inputCls, "pl-9")} placeholder="Поиск по памяти" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <div className="no-scrollbar -mx-4 mb-4 flex gap-1.5 overflow-x-auto px-4">
        {[{ id: "" as const, label: "Все" }, ...MEMORY_CATEGORIES].map((c) => (
          <button key={c.id} onClick={() => setCat(c.id)} className={cx("shrink-0 rounded-full px-3 py-1.5 text-[13px]", cat === c.id ? "bg-accent text-ink-950" : "bg-white/[0.05] text-ink-200")}>
            {c.label}
          </button>
        ))}
      </div>
      {q.isLoading ? (
        <Skeleton />
      ) : q.error ? (
        <ErrorBox error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data?.length ? (
        <Empty icon={<Brain size={26} />} title="Здесь пока пусто" text="Скажите: «Запомни, что я занимаюсь веб-разработкой»" />
      ) : (
        <div className="space-y-2">
          {q.data.map((m) => (
            <div key={m.id} className="card flex items-start gap-2 p-3.5" data-testid="memory-item">
              <div className="min-w-0 flex-1">
                <p className="text-[15px] leading-snug text-ink-100">{m.content}</p>
                <div className="mt-1.5 flex items-center gap-2">
                  <Badge tone="accent">{label(m.category)}</Badge>
                  <span className="text-[11px] text-ink-400">{relative(m.updatedAt)}</span>
                </div>
              </div>
              <IconButton label="Изменить" onClick={() => setEdit(m)}>
                <Pencil size={16} />
              </IconButton>
              <IconButton label="Удалить" onClick={() => remove.mutate(m.id)}>
                <Trash2 size={16} />
              </IconButton>
            </div>
          ))}
        </div>
      )}
      <Sheet open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? "Изменить запись" : "Новая запись"}>
        {edit && (
          <>
            <Field label="Что запомнить">
              <textarea className={cx(inputCls, "min-h-24")} value={edit.content ?? ""} maxLength={600} onChange={(e) => setEdit({ ...edit, content: e.target.value })} autoFocus />
            </Field>
            <Field label="Категория">
              <select className={inputCls} value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value as MemoryCategory })}>
                {MEMORY_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </Field>
            <Button variant="primary" full className="mt-3" loading={save.isPending} disabled={(edit.content ?? "").trim().length < 2} onClick={() => save.mutate(edit)}>
              Сохранить
            </Button>
          </>
        )}
      </Sheet>
    </Page>
  );
}

// ---------------------------------------------------------------------------- Search

interface SearchResult {
  title: string;
  url: string;
  snippet: string;
  published?: string;
}

export function SearchPage() {
  const caps = useSession((s) => s.capabilities!);
  const [q, setQ] = useState("");
  const [type, setType] = useState<"general" | "news">("general");
  const [submitted, setSubmitted] = useState<{ q: string; type: string } | null>(null);
  const send = useAssistant((s) => s.send);
  const nav = useNavigate();
  const res = useQuery({
    queryKey: ["search", submitted],
    queryFn: () => get<{ provider: string; results: SearchResult[] }>(`/api/search?${new URLSearchParams({ q: submitted!.q, type: submitted!.type, freshness: submitted!.type === "news" ? "week" : "any" })}`),
    enabled: !!submitted,
    staleTime: 5 * 60_000,
    retry: false,
  });
  return (
    <Page title="Веб-поиск" back>
      {!caps.search.available ? (
        <Empty icon={<Globe size={26} />} title="Поиск не настроен" text="Администратор сервера может подключить Tavily, Brave или SearXNG." />
      ) : (
        <>
          <form
            className="mb-3 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (q.trim()) setSubmitted({ q: q.trim(), type });
            }}
          >
            <input className={inputCls} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Что найти?" enterKeyHint="search" type="search" data-testid="search-input" />
            <Button type="submit" variant="primary" icon={<Search size={18} />} />
          </form>
          <div className="mb-4 flex gap-1.5">
            {(["general", "news"] as const).map((t) => (
              <button key={t} onClick={() => { setType(t); if (submitted) setSubmitted({ ...submitted, type: t }); }} className={cx("rounded-full px-3 py-1.5 text-[13px]", type === t ? "bg-accent text-ink-950" : "bg-white/[0.05] text-ink-200")}>
                {t === "general" ? "Всё" : "Новости"}
              </button>
            ))}
          </div>
          {res.isFetching ? (
            <Skeleton rows={4} />
          ) : res.error ? (
            <ErrorBox error={res.error} onRetry={() => res.refetch()} />
          ) : res.data ? (
            res.data.results.length === 0 ? (
              <Empty title="Ничего не найдено" text="Попробуйте переформулировать запрос." />
            ) : (
              <>
                <Button
                  full
                  className="mb-3"
                  onClick={() => {
                    voice.unlock();
                    void send(`Найди и кратко изложи: ${submitted!.q}`);
                    nav("/chat");
                  }}
                >
                  Спросить ассистента об этом
                </Button>
                <div className="space-y-2">
                  {res.data.results.map((r) => (
                    <a key={r.url} href={r.url} target="_blank" rel="noopener noreferrer nofollow" className="card block p-3.5 active:bg-white/[0.04]">
                      <div className="truncate text-[12px] text-accent">{(() => { try { return new URL(r.url).hostname.replace(/^www\./, ""); } catch { return r.url; } })()}</div>
                      <div className="mt-0.5 text-[15px] font-medium leading-snug text-white">{r.title}</div>
                      {r.snippet && <p className="mt-1 line-clamp-3 text-[13px] leading-snug text-ink-300">{r.snippet}</p>}
                      {r.published && <p className="mt-1 text-[11px] text-ink-400">{r.published}</p>}
                    </a>
                  ))}
                </div>
                <p className="mt-3 text-center text-[11px] text-ink-500">Источник результатов: {res.data.provider}</p>
              </>
            )
          ) : null}
        </>
      )}
    </Page>
  );
}

// ---------------------------------------------------------------------------- Files

const KIND_LABEL: Record<string, string> = { pdf: "PDF", docx: "Word", xlsx: "Excel", csv: "CSV", text: "Текст", image: "Изображение" };

export function FilesPage() {
  const q = useQuery({ queryKey: ["files"], queryFn: () => get<StoredFile[]>("/api/files") });
  const [uploading, setUploading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const send = useAssistant((s) => s.send);
  const openConversation = useAssistant((s) => s.openConversation);
  const nav = useNavigate();
  const maxMb = useSession((s) => s.capabilities!.maxUploadMb);
  const remove = useMutation({ mutationFn: (id: string) => del(`/api/files/${id}`), onSuccess: () => invalidate(["files"]) });
  const ask = async (f: StoredFile, question: string) => {
    voice.unlock();
    await openConversation(null);
    nav("/chat");
    void send(question, { attachments: [{ id: f.id, name: f.name, kind: f.kind }] });
  };
  return (
    <Page title="Файлы" back actions={<IconButton label="Загрузить" onClick={() => input.current?.click()} className="bg-accent-soft text-accent"><Upload size={19} /></IconButton>}>
      <input
        ref={input}
        type="file"
        hidden
        accept={ACCEPT}
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          setUploading(true);
          try {
            const r = await uploadFile(f);
            invalidate(["files"]);
            toast(r.scanned ? "Загружено, но текст не найден (скан без распознавания)" : `«${r.name}» загружен`, r.scanned ? "error" : "success");
          } catch (err) {
            toast(err instanceof ApiError ? err.message : "Не удалось загрузить", "error");
          } finally {
            setUploading(false);
          }
        }}
      />
      <p className="mb-3 text-[12.5px] text-ink-400">PDF, DOCX, XLSX, CSV, TXT и изображения до {maxMb} МБ. Файлы проверяются по содержимому и доступны только вам.</p>
      {uploading && <div className="skeleton mb-2 h-16" />}
      {q.isLoading ? (
        <Skeleton />
      ) : !q.data?.length ? (
        <Empty icon={<FileText size={26} />} title="Нет файлов" text="Загрузите документ и задайте по нему вопрос." action={<Button variant="primary" onClick={() => input.current?.click()}>Загрузить файл</Button>} />
      ) : (
        <div className="space-y-2">
          {q.data.map((f) => (
            <div key={f.id} className="card p-3.5">
              <div className="flex items-start gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-[11px] font-semibold text-accent">{KIND_LABEL[f.kind]?.slice(0, 4)}</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[15px] text-white">{f.name}</div>
                  <div className="text-[12px] text-ink-400">
                    {bytes(f.size)}
                    {f.pages ? ` · ${f.pages} стр.` : ""} · {relative(f.createdAt)}
                  </div>
                </div>
                <IconButton label="Удалить файл" onClick={() => remove.mutate(f.id)}>
                  <Trash2 size={16} />
                </IconButton>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {(f.kind === "image" ? ["Что на этом изображении?"] : f.kind === "xlsx" || f.kind === "csv" ? ["Проанализируй эту таблицу", "Какие главные выводы?"] : ["Кратко перескажи", "Какие главные пункты?"]).map((qq) => (
                  <button key={qq} onClick={() => void ask(f, qq)} className="rounded-full border border-white/[0.08] bg-white/[0.04] px-3 py-1.5 text-[12.5px] text-ink-100 active:bg-white/10">
                    {qq}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </Page>
  );
}

// ---------------------------------------------------------------------------- Notifications & activity

export function NotificationsPage() {
  const q = useQuery({ queryKey: ["notifications"], queryFn: () => get<{ items: AppNotification[]; unread: number }>("/api/notifications") });
  const markRead = useMutation({ mutationFn: () => post("/api/notifications/read"), onSuccess: () => invalidate(["notifications"]) });
  const clear = useMutation({ mutationFn: () => del("/api/notifications"), onSuccess: () => invalidate(["notifications"]) });
  const nav = useNavigate();
  return (
    <Page title="Уведомления" back actions={q.data?.unread ? <Button variant="ghost" className="min-h-9 px-3 text-[13px]" onClick={() => markRead.mutate()}>Прочитано</Button> : q.data?.items.length ? <IconButton label="Очистить" onClick={() => clear.mutate()}><Trash2 size={18} /></IconButton> : null}>
      {q.isLoading ? (
        <Skeleton />
      ) : !q.data?.items.length ? (
        <Empty icon={<Bell size={26} />} title="Уведомлений нет" text="Сюда приходят напоминания, результаты автоматизаций и брифинги." />
      ) : (
        <div className="space-y-2">
          {q.data.items.map((n) => (
            <button key={n.id} onClick={() => n.url && nav(n.url)} className={cx("card block w-full p-3.5 text-left", !n.readAt && "border-accent/25")}>
              <div className="flex items-center gap-2">
                {!n.readAt && <span className="h-2 w-2 rounded-full bg-accent" />}
                <span className="flex-1 truncate text-[15px] font-medium text-white">{n.title}</span>
                <span className="text-[11px] text-ink-400">{relative(n.createdAt)}</span>
              </div>
              {n.body && <p className="mt-1 whitespace-pre-wrap text-[13.5px] leading-snug text-ink-200">{n.body}</p>}
            </button>
          ))}
        </div>
      )}
    </Page>
  );
}

export function ActivityPage() {
  const q = useQuery({ queryKey: ["actions"], queryFn: () => get<ActionLogEntry[]>("/api/actions") });
  const tone = { success: "accent", error: "danger", pending: "warn", cancelled: "neutral" } as const;
  const label = { success: "выполнено", error: "ошибка", pending: "ждёт подтверждения", cancelled: "отменено" };
  return (
    <Page title="Журнал действий" back>
      {q.isLoading ? (
        <Skeleton />
      ) : !q.data?.length ? (
        <Empty icon={<Activity size={26} />} title="Журнал пуст" text="Здесь отображается каждое действие ассистента: что сделано, когда и с каким результатом." />
      ) : (
        <div className="card px-4">
          {q.data.map((a) => (
            <div key={a.id} className="flex items-start gap-3 border-b border-white/[0.04] py-3 last:border-0">
              <div className="min-w-0 flex-1">
                <div className="text-[14px] text-white">{a.label}</div>
                {a.summary && <div className="mt-0.5 text-[12.5px] text-ink-300">{a.summary}</div>}
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <Badge tone={tone[a.status]}>{label[a.status]}</Badge>
                <span className="text-[11px] text-ink-400">{relative(a.createdAt)}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </Page>
  );
}

export { ChevronRight };
