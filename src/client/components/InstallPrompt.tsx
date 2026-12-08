import { Download, Share, SquarePlus, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { isStandalone, platform } from "../lib/platform";
import { Button } from "./ui";

interface BIPEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const KEY = "jm_install_dismissed";

/** Suggests installing to the home screen: native prompt on Android, instructions on iOS. */
export function InstallPrompt() {
  const [evt, setEvt] = useState<BIPEvent | null>(null);
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (isStandalone()) return;
    const dismissed = Number(localStorage.getItem(KEY) ?? 0);
    if (Date.now() - dismissed < 7 * 86_400_000) return;
    const onBip = (e: Event) => {
      e.preventDefault();
      setEvt(e as BIPEvent);
      setShow(true);
    };
    window.addEventListener("beforeinstallprompt", onBip);
    let t = 0;
    if (platform === "ios") t = window.setTimeout(() => setShow(true), 4000);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBip);
      window.clearTimeout(t);
    };
  }, []);

  const close = () => {
    localStorage.setItem(KEY, String(Date.now()));
    setShow(false);
  };

  return (
    <AnimatePresence>
      {show && (
        <motion.div initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }} className="fixed inset-x-3 z-50 mx-auto max-w-md" style={{ bottom: "calc(var(--tabbar-h) + max(var(--sab), 10px) + 10px)" }}>
          <div className="glass relative rounded-3xl p-4 shadow-2xl">
            <button onClick={close} aria-label="Закрыть" className="absolute right-2 top-2 grid h-9 w-9 place-items-center rounded-full text-ink-300">
              <X size={18} />
            </button>
            <div className="flex items-center gap-3 pr-8">
              <img src="/icons/icon-192.png" alt="" className="h-11 w-11 rounded-xl" />
              <div>
                <div className="text-[15px] font-semibold text-white">Установите JARVIS</div>
                <div className="text-[12.5px] text-ink-300">Полный экран, быстрый запуск и уведомления</div>
              </div>
            </div>
            {platform === "ios" ? (
              <ol className="mt-3 space-y-1.5 text-[13.5px] text-ink-100">
                <li className="flex items-center gap-2">1. Нажмите <Share size={16} className="text-accent" /> «Поделиться» в Safari</li>
                <li className="flex items-center gap-2">2. Выберите <SquarePlus size={16} className="text-accent" /> «На экран Домой»</li>
                <li>3. Откройте JARVIS с экрана «Домой»</li>
              </ol>
            ) : evt ? (
              <Button
                variant="primary"
                full
                className="mt-3"
                icon={<Download size={18} />}
                onClick={async () => {
                  await evt.prompt();
                  await evt.userChoice;
                  setEvt(null);
                  setShow(false);
                }}
              >
                Установить
              </Button>
            ) : (
              <p className="mt-3 text-[13px] text-ink-200">Меню браузера ⋮ → «Установить приложение» или «Добавить на главный экран».</p>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
