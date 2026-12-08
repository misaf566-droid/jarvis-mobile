import { useQuery } from "@tanstack/react-query";
import { Bell, Keyboard, Mic, Settings2, Sparkles, Square } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { AssistantState, DailyOverview } from "../../shared/types";
import { Composer } from "../components/Composer";
import { Markdown } from "../components/Markdown";
import { Sphere } from "../components/Sphere";
import { TaskRow } from "../components/TaskRow";
import { cx, IconButton } from "../components/ui";
import { get } from "../lib/api";
import { greeting } from "../lib/format";
import { haptic } from "../lib/platform";
import { useAssistant } from "../state/assistant";
import { useSession } from "../state/session";
import { voice } from "../voice/engine";
import { useNeural } from "../voice/neural";

interface HomeData {
  overview: DailyOverview;
  recent: { text: string; createdAt: string; conversationId: string }[];
  unread: number;
}

const STATUS: Record<AssistantState, string> = {
  idle: "Нажмите на сферу и говорите",
  listening: "Слушаю…",
  thinking: "Думаю…",
  executing: "Выполняю…",
  speaking: "Говорю · нажмите, чтобы прервать",
  error: "Что-то пошло не так",
  success: "Готово",
};

const QUICK = ["Что у меня сегодня по работе?", "Составь план на завтра", "Найди последние новости про ИИ", "Открой Telegram", "Напомни мне завтра в 10 позвонить маме"];

export function HomePage() {
  const profile = useSession((s) => s.profile!);
  const caps = useSession((s) => s.capabilities!);
  const neuralStatus = useNeural((n) => n.status);
  const neuralCount = useNeural((n) => n.voices.length);
  const state = useAssistant((s) => s.state);
  const transcript = useAssistant((s) => s.transcript);
  const draft = useAssistant((s) => s.draft);
  const lastReply = useAssistant((s) => s.lastReply);
  const micOn = useAssistant((s) => s.micOn);
  const { startVoice, stopVoice, interrupt, send } = useAssistant.getState();
  const [typing, setTyping] = useState(false);
  const nav = useNavigate();
  const { data } = useQuery({ queryKey: ["home"], queryFn: () => get<HomeData>("/api/home"), refetchInterval: 60_000 });

  const onSphere = () => {
    haptic("medium");
    voice.unlock();
    if (state === "speaking") return interrupt();
    if (micOn) return voice.finishListening();
    void startVoice();
  };

  const caption = draft?.text || lastReply;
  const ov = data?.overview;
  const todayTasks = ov ? [...ov.overdue, ...ov.today] : [];
  const size = Math.min(280, Math.round(Math.min(window.innerWidth, 480) * 0.66));

  return (
    <div className="pt-safe pb-tabbar mx-auto flex min-h-full w-full max-w-xl flex-col px-4">
      <header className="flex items-center gap-2 py-2">
        <div className="min-w-0 flex-1">
          <p className="text-[13px] text-ink-300">{greeting(profile.userName)}</p>
          <h1 className="truncate text-[22px] font-semibold tracking-tight text-white" data-testid="assistant-name">
            {profile.assistantName}
          </h1>
        </div>
        <Link to="/notifications" className="relative grid h-10 w-10 place-items-center rounded-full text-ink-200 active:bg-white/10" aria-label="Уведомления">
          <Bell size={21} />
          {!!data?.unread && <span className="absolute right-1.5 top-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-accent px-1 text-[10px] font-semibold text-ink-950">{data.unread}</span>}
        </Link>
        <IconButton label="Настройки" onClick={() => nav("/settings")}>
          <Settings2 size={21} />
        </IconButton>
      </header>

      {!caps.ai.available && (
        <Link to="/settings/assistant" className="mb-1 inline-flex items-center gap-1.5 self-center rounded-full border border-amber-300/20 bg-amber-400/[0.07] px-3 py-1 text-[11.5px] text-amber-200">
          <Sparkles size={12} /> Базовый режим — ИИ-модель не подключена
        </Link>
      )}

      {!caps.tts.available && neuralStatus === "absent" && neuralCount > 0 && profile.voice.tts !== "off" && (
        <Link to="/settings/voice" className="mb-1 mt-1 inline-flex items-center gap-1.5 self-center rounded-full border border-accent/30 bg-accent-soft px-3 py-1 text-[11.5px] text-accent" data-testid="neural-hint">
          <Sparkles size={12} /> Включить живой голос — бесплатно
        </Link>
      )}

      <div className="flex flex-col items-center pt-4">
        <Sphere state={state} level={() => voice.level} size={size} reducedMotion={profile.appearance.motion === "reduced"} onClick={onSphere} label={`${profile.assistantName}: ${STATUS[state]}`} />
        <p className={cx("mt-3 h-5 text-[13px]", state === "error" ? "text-red-300" : "text-ink-300")} aria-live="polite" data-testid="status">
          {STATUS[state]}
        </p>
      </div>

      <div className="mt-2 min-h-16 px-2 text-center">
        <AnimatePresence mode="wait">
          {micOn || (transcript && state !== "idle") ? (
            <motion.p key="t" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="text-[17px] leading-snug text-white">
              {transcript || "…"}
            </motion.p>
          ) : caption ? (
            <motion.div key="r" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="mx-auto line-clamp-5 max-w-md text-left text-[15px] leading-relaxed text-ink-100" onClick={() => nav("/chat")}>
              <Markdown text={caption} />
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>

      <div className="my-4 flex items-center justify-center gap-4">
        <button
          onClick={() => {
            haptic("light");
            setTyping((v) => !v);
          }}
          className={cx("grid h-14 w-14 place-items-center rounded-full border border-white/10 transition active:scale-95", typing ? "bg-white/15 text-white" : "bg-white/[0.05] text-ink-200")}
          aria-label="Написать текстом"
        >
          <Keyboard size={22} />
        </button>
        <button
          onClick={() => {
            haptic("medium");
            if (micOn) return stopVoice();
            voice.unlock();
            void startVoice();
          }}
          className={cx("grid h-[72px] w-[72px] place-items-center rounded-full transition active:scale-95", micOn ? "bg-red-500 text-white shadow-[0_0_30px_-4px_rgba(239,68,68,0.8)]" : "bg-accent text-ink-950 glow")}
          aria-label={micOn ? "Остановить" : "Говорить"}
          data-testid="mic-button"
        >
          {micOn ? <Square size={24} fill="currentColor" /> : <Mic size={30} />}
        </button>
        <div className="h-14 w-14" />
      </div>

      <AnimatePresence>
        {typing && (
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 10 }} className="mb-4">
            <Composer autoFocus />
          </motion.div>
        )}
      </AnimatePresence>

      <div className="no-scrollbar -mx-4 mb-5 flex gap-2 overflow-x-auto px-4">
        {QUICK.map((q) => (
          <button
            key={q}
            onClick={() => {
              voice.unlock();
              void send(q);
            }}
            className="shrink-0 rounded-full border border-white/[0.08] bg-white/[0.04] px-3.5 py-2 text-[13px] text-ink-100 active:bg-white/10"
          >
            {q}
          </button>
        ))}
      </div>

      <section className="card mb-4 p-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-[15px] font-semibold text-white">Сегодня</h2>
          <Link to="/tasks" className="text-[13px] text-accent">
            Все задачи
          </Link>
        </div>
        {!ov ? (
          <div className="skeleton h-12" />
        ) : todayTasks.length === 0 ? (
          <p className="py-2 text-[14px] text-ink-300">На сегодня задач нет{ov.upcoming.length ? ` · впереди ${ov.upcoming.length}` : ""}.</p>
        ) : (
          <div className="-mx-1">
            {todayTasks.slice(0, 5).map((t) => (
              <TaskRow key={t.id} task={t} compact />
            ))}
            {todayTasks.length > 5 && <p className="px-1 pt-1 text-[12px] text-ink-400">и ещё {todayTasks.length - 5}</p>}
          </div>
        )}
        {ov && ov.activeProjects.length > 0 && (
          <div className="mt-3 border-t border-white/[0.06] pt-3">
            <div className="mb-1.5 text-[12px] uppercase tracking-wider text-ink-400">Активные проекты</div>
            <div className="flex flex-wrap gap-1.5">
              {ov.activeProjects.slice(0, 6).map((p) => (
                <Link key={p.id} to={`/projects/${p.id}`} className="rounded-full bg-accent-soft px-3 py-1 text-[12.5px] text-ink-100">
                  {p.title}
                </Link>
              ))}
            </div>
          </div>
        )}
      </section>

      {!!data?.recent.length && (
        <section className="card mb-4 p-4">
          <h2 className="mb-2 text-[15px] font-semibold text-white">Недавние команды</h2>
          <ul>
            {data.recent.map((r) => (
              <li key={r.createdAt}>
                <button
                  className="w-full truncate py-2 text-left text-[14px] text-ink-200 active:text-white"
                  onClick={() => {
                    voice.unlock();
                    void send(r.text);
                  }}
                >
                  «{r.text}»
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
