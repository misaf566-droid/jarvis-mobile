import { AnimatePresence, motion } from "motion/react";
import { CheckSquare, FolderKanban, Home, LayoutGrid, MessageCircle, Mic } from "lucide-react";
import type { ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { haptic } from "../lib/platform";
import { useAssistant } from "../state/assistant";
import { useToasts } from "../state/toast";
import { voice } from "../voice/engine";
import { cx } from "./ui";

const TABS = [
  { to: "/", label: "Главная", icon: Home, end: true },
  { to: "/chat", label: "Чат", icon: MessageCircle },
  { to: "/tasks", label: "Задачи", icon: CheckSquare },
  { to: "/projects", label: "Проекты", icon: FolderKanban },
  { to: "/more", label: "Ещё", icon: LayoutGrid },
];

export function TabBar() {
  const loc = useLocation();
  if (loc.pathname.startsWith("/onboarding")) return null;
  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-white/[0.06] bg-ink-950/85 pb-safe backdrop-blur-xl" aria-label="Навигация">
      <div className="mx-auto flex h-[var(--tabbar-h)] max-w-xl items-stretch">
        {TABS.map((t) => (
          <NavLink
            key={t.to}
            to={t.to}
            end={t.end}
            onClick={() => haptic("light")}
            className={({ isActive }) => cx("flex flex-1 flex-col items-center justify-center gap-1 text-[10.5px] transition", isActive ? "text-accent" : "text-ink-400")}
          >
            {({ isActive }) => (
              <>
                <span className={cx("grid h-7 w-12 place-items-center rounded-full transition", isActive && "bg-accent-soft")}>
                  <t.icon size={20} strokeWidth={isActive ? 2.3 : 1.8} />
                </span>
                {t.label}
              </>
            )}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}

/** Always-visible indicator while the microphone is recording. */
export function MicIndicator() {
  const micOn = useAssistant((s) => s.micOn);
  const conversationMode = useAssistant((s) => s.conversationMode);
  const stopVoice = useAssistant((s) => s.stopVoice);
  return (
    <AnimatePresence>
      {(micOn || conversationMode) && (
        <motion.div
          initial={{ y: -40, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -40, opacity: 0 }}
          className="fixed inset-x-0 top-0 z-50 flex justify-center pt-[max(var(--sat),8px)]"
          role="status"
          aria-live="polite"
        >
          <button
            onClick={() => {
              haptic("medium");
              stopVoice();
              voice.stopSpeaking();
            }}
            className="flex items-center gap-2 rounded-full border border-red-400/30 bg-ink-900/90 px-3 py-1.5 text-[12px] text-red-100 shadow-lg backdrop-blur"
            data-testid="mic-indicator"
          >
            <span className={cx("h-2 w-2 rounded-full", micOn ? "animate-pulse-dot bg-red-500" : "bg-red-400/60")} />
            <Mic size={13} />
            {micOn ? "Микрофон включён" : "Режим разговора"}
            <span className="ml-1 text-ink-300">· стоп</span>
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function Toaster() {
  const items = useToasts((s) => s.items);
  const dismiss = useToasts((s) => s.dismiss);
  return (
    <div className="pointer-events-none fixed inset-x-0 z-[60] flex flex-col items-center gap-2 px-4" style={{ bottom: "calc(var(--tabbar-h) + max(var(--sab), 10px) + 84px)" }}>
      <AnimatePresence>
        {items.map((t) => (
          <motion.button
            key={t.id}
            layout
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.96 }}
            onClick={() => dismiss(t.id)}
            className={cx(
              "pointer-events-auto max-w-md rounded-2xl border px-4 py-2.5 text-left text-[13.5px] shadow-xl backdrop-blur-xl",
              t.kind === "error" ? "border-red-400/25 bg-red-950/85 text-red-100" : t.kind === "success" ? "border-accent/30 bg-ink-850/90 text-white" : "border-white/10 bg-ink-850/90 text-ink-100",
            )}
            role={t.kind === "error" ? "alert" : "status"}
          >
            {t.text}
          </motion.button>
        ))}
      </AnimatePresence>
    </div>
  );
}

export function OfflineBanner({ children }: { children?: ReactNode }) {
  return <div className="bg-amber-500/15 px-4 py-1.5 text-center text-[12px] text-amber-200">{children ?? "Нет подключения к интернету — ассистент недоступен"}</div>;
}
