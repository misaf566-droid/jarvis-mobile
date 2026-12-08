import { useMutation, useQuery } from "@tanstack/react-query";
import { History, SquarePen, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { Conversation } from "../../shared/types";
import { MessageBubble } from "../components/ChatParts";
import { Composer } from "../components/Composer";
import { Sphere } from "../components/Sphere";
import { Button, IconButton, Sheet } from "../components/ui";
import { del, get } from "../lib/api";
import { relative } from "../lib/format";
import { invalidate } from "../lib/query";
import { useAssistant } from "../state/assistant";
import { useSession } from "../state/session";
import { voice } from "../voice/engine";

const SUGGESTIONS = ["Что у меня сегодня по работе?", "Создай проект по разработке сайта", "Запомни, что я занимаюсь веб-разработкой", "Каждый день в 20:00 напоминай проверить задачи", "Найди последние новости про ИИ"];

export function ChatPage() {
  const [params, setParams] = useSearchParams();
  const messages = useAssistant((s) => s.messages);
  const draft = useAssistant((s) => s.draft);
  const state = useAssistant((s) => s.state);
  const conversationId = useAssistant((s) => s.conversationId);
  const loading = useAssistant((s) => s.loadingConversation);
  const { openConversation, send } = useAssistant.getState();
  const profile = useSession((s) => s.profile!);
  const [historyOpen, setHistoryOpen] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  const cParam = params.get("c");
  useEffect(() => {
    if (cParam && cParam !== conversationId) void openConversation(cParam);
  }, [cParam]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: messages.length > 2 ? "smooth" : "auto", block: "end" });
  }, [messages.length, draft?.text, draft?.meta.tools?.length, draft?.meta.confirmations?.length]);

  const convs = useQuery({ queryKey: ["conversations"], queryFn: () => get<Conversation[]>("/api/conversations"), enabled: historyOpen });
  const remove = useMutation({
    mutationFn: (id: string) => del(`/api/conversations/${id}`),
    onSuccess: (_r, id) => {
      invalidate(["conversations"]);
      if (id === conversationId) void openConversation(null);
    },
  });

  const newChat = () => {
    void openConversation(null);
    setParams({});
  };

  return (
    <div className="mx-auto flex h-dvh w-full max-w-xl flex-col">
      <header className="pt-safe flex items-center gap-2 border-b border-white/[0.05] bg-ink-950/80 px-3 pb-2 backdrop-blur-xl">
        <div className="relative -my-2 h-11 w-11 shrink-0">
          <Sphere state={state} level={() => voice.level} size={44} reducedMotion={profile.appearance.motion === "reduced"} label={profile.assistantName} onClick={() => state === "speaking" && useAssistant.getState().interrupt()} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[16px] font-semibold text-white">{profile.assistantName}</div>
          <div className="text-[11.5px] text-ink-300">{state === "idle" ? "онлайн" : state === "thinking" ? "думает…" : state === "executing" ? "выполняет…" : state === "speaking" ? "говорит…" : state === "listening" ? "слушает…" : state === "error" ? "ошибка" : "готово"}</div>
        </div>
        <IconButton label="История разговоров" onClick={() => setHistoryOpen(true)}>
          <History size={20} />
        </IconButton>
        <IconButton label="Новый разговор" onClick={newChat}>
          <SquarePen size={20} />
        </IconButton>
      </header>

      <div className="flex-1 overflow-y-auto overscroll-contain px-3 pt-4" data-testid="messages">
        {loading ? (
          <div className="space-y-3">
            <div className="skeleton ml-auto h-10 w-2/3" />
            <div className="skeleton h-20 w-5/6" />
          </div>
        ) : messages.length === 0 && !draft ? (
          <div className="flex flex-col items-center px-4 pt-10 text-center">
            <p className="text-[17px] font-medium text-white">Чем помочь?</p>
            <p className="mt-1 text-[13px] text-ink-300">Пишите, говорите или прикрепите файл — PDF, DOCX, XLSX, CSV, TXT или фото.</p>
            <div className="mt-6 flex w-full flex-col gap-2">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  onClick={() => {
                    voice.unlock();
                    void send(s);
                  }}
                  className="rounded-2xl border border-white/[0.07] bg-white/[0.03] px-4 py-3 text-left text-[14px] text-ink-100 active:bg-white/10"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-4 pb-4">
            {messages.map((m) => (
              <MessageBubble key={m.id} m={m} />
            ))}
            {draft && <MessageBubble m={{ ...draft, role: "assistant", createdAt: new Date().toISOString() }} streaming />}
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      <div className="px-3 pt-2" style={{ paddingBottom: "calc(var(--tabbar-h) + max(var(--sab), 10px) + 8px)" }}>
        <Composer />
      </div>

      <Sheet open={historyOpen} onClose={() => setHistoryOpen(false)} title="Разговоры">
        {convs.isLoading ? (
          <div className="skeleton h-24" />
        ) : !convs.data?.length ? (
          <p className="py-6 text-center text-[14px] text-ink-300">Пока нет разговоров</p>
        ) : (
          <ul className="divide-y divide-white/[0.05]">
            {convs.data.map((c) => (
              <li key={c.id} className="flex items-center gap-2 py-1">
                <button
                  className="min-w-0 flex-1 py-2 text-left"
                  onClick={() => {
                    setHistoryOpen(false);
                    setParams({ c: c.id });
                    void openConversation(c.id);
                  }}
                >
                  <div className={`truncate text-[15px] ${c.id === conversationId ? "text-accent" : "text-white"}`}>{c.title}</div>
                  <div className="truncate text-[12px] text-ink-400">
                    {relative(c.updatedAt)}
                    {c.preview ? ` · ${c.preview}` : ""}
                  </div>
                </button>
                <IconButton label="Удалить разговор" onClick={() => remove.mutate(c.id)}>
                  <Trash2 size={17} />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
        <Button className="mt-3" full onClick={() => { setHistoryOpen(false); newChat(); }} icon={<SquarePen size={16} />}>
          Новый разговор
        </Button>
      </Sheet>
    </div>
  );
}
