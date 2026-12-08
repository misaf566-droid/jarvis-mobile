// First-run setup as a short conversation with the assistant (not a form).
// Every answer is saved for real: profile fields, personality preset, memory.
import { ArrowUp, Mic } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { PRESETS } from "../../shared/personality";
import { Sphere } from "../components/Sphere";
import { cx } from "../components/ui";
import { post } from "../lib/api";
import { pushSupport, enablePush } from "../lib/push";
import { useSession } from "../state/session";
import { toast } from "../state/toast";
import { voice } from "../voice/engine";

type Line = { from: "bot" | "me"; text: string };
interface Step {
  ask: (ctx: { name: string; userName: string | null }) => string;
  chips?: (ctx: { name: string }) => { label: string; value: string }[];
  input?: string; // placeholder: free text allowed
  apply: (answer: string) => Promise<string | void>; // returns the bot's reaction
}

export function OnboardingPage() {
  const profile = useSession((s) => s.profile!);
  const caps = useSession((s) => s.capabilities!);
  const update = useSession((s) => s.updateProfile);
  const nav = useNavigate();
  const [step, setStep] = useState(Math.min(profile.onboarding.step, 5));
  const [lines, setLines] = useState<Line[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);

  const steps: Step[] = [
    {
      ask: ({ name }) => `Здравствуйте! Я ${name}, ваш персональный ассистент. Давайте познакомимся — это займёт минуту. Как вас зовут?`,
      input: "Ваше имя",
      apply: async (a) => {
        const n = a.replace(/^(меня зовут|я|зови меня)\s+/i, "").trim().slice(0, 60);
        await update({ userName: n });
        return `Очень приятно, ${n}!`;
      },
    },
    {
      ask: ({ name }) => `Как мне называться? Сейчас я — ${name}. Можно оставить или выбрать другое имя.`,
      chips: ({ name }) => [{ label: `Оставить «${name}»`, value: "__keep" }, { label: "Пятница", value: "Пятница" }, { label: "Людмила", value: "Людмила" }, { label: "Макс", value: "Макс" }],
      input: "Или своё имя",
      apply: async (a) => {
        if (a === "__keep") return "Хорошо, оставлю как есть.";
        const n = a.replace(/^(называйся|зови себя|будь)\s+/i, "").trim().slice(0, 40);
        await update({ assistantName: n });
        return `Отлично, теперь я ${n}.`;
      },
    },
    {
      ask: () => "Как мне с вами общаться?",
      chips: () => PRESETS.map((p) => ({ label: p.name, value: p.id })),
      apply: async (a) => {
        const p = PRESETS.find((x) => x.id === a) ?? PRESETS[0];
        await update({ personality: { preset: p.id, traits: p.traits } });
        return p.id === "friend" ? "Договорились, общаемся по-дружески 🤝" : `Принято: ${p.name.toLowerCase()}. Стиль можно тонко настроить в настройках.`;
      },
    },
    {
      ask: () => "Чем вы занимаетесь? Работа, проекты, интересы — я запомню и буду учитывать.",
      chips: () => [{ label: "Пропустить", value: "__skip" }],
      input: "Например: веб-разработка, учусь, свой бизнес",
      apply: async (a) => {
        if (a === "__skip") return "Хорошо, расскажете позже.";
        await post("/api/memory", { content: `Занимается: ${a.trim().slice(0, 500)}`, category: "work" });
        return "Запомнил. Это можно посмотреть и изменить в разделе «Память».";
      },
    },
    {
      ask: () => (voice.ttsBackend() ? "Каким голосом мне с вами говорить?" : "Озвучка на этом устройстве недоступна, буду отвечать текстом. Продолжим?"),
      chips: () => (voice.ttsBackend() ? [{ label: "Бархатный", value: "velvet" }, { label: "Дворецкий", value: "butler" }, { label: "Только текст", value: "off" }] : [{ label: "Продолжить", value: "off" }]),
      apply: async (a) => {
        if (a === "off") {
          await update({ voice: { autoSpeak: false } });
          return "Хорошо, буду писать.";
        }
        const style = a === "butler" ? "butler" : "velvet";
        await update({ voice: { autoSpeak: true, style, serverVoice: null, browserVoice: null } });
        voice.configure({ style });
        voice.unlock();
        const line = style === "velvet" ? "Вот так я звучу... Нравится?" : "Вот так я звучу. К вашим услугам.";
        void voice.speak(line);
        return `${line} Голос можно сменить в настройках.`;
      },
    },
    {
      ask: () => "Последнее: включить уведомления для напоминаний и автоматизаций?",
      chips: () => [{ label: "Включить", value: "on" }, { label: "Позже", value: "off" }],
      apply: async (a) => {
        if (a !== "on") return "Можно включить позже в настройках.";
        if (pushSupport() === "needs_install") return "На iPhone уведомления работают после установки на экран «Домой». Я напомню, как это сделать.";
        try {
          if (!caps.push.publicKey) throw new Error("Push не настроен на сервере");
          await enablePush(caps.push.publicKey);
          await update({ notifications: { push: true } });
          return "Уведомления включены.";
        } catch (e) {
          return (e as Error).message;
        }
      },
    },
  ];

  const ctx = { name: profile.assistantName, userName: profile.userName };
  const current = steps[step];

  useEffect(() => {
    if (current && (lines.length === 0 || lines[lines.length - 1].from === "me" || lines[lines.length - 1].text !== current.ask(ctx))) {
      const t = window.setTimeout(() => setLines((l) => [...l, { from: "bot", text: current.ask(ctx) }]), lines.length ? 450 : 200);
      return () => window.clearTimeout(t);
    }
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [lines.length]);

  const finish = async (status: "done" | "skipped") => {
    await update({ onboarding: { status, step: steps.length } }).catch(() => {});
    nav("/", { replace: true });
  };

  const answer = async (value: string, label?: string) => {
    if (busy || !value.trim()) return;
    setBusy(true);
    setLines((l) => [...l, { from: "me", text: label ?? value }]);
    setText("");
    try {
      const reply = await current.apply(value.trim());
      if (reply) setLines((l) => [...l, { from: "bot", text: reply }]);
      const next = step + 1;
      void update({ onboarding: { status: "pending", step: next } }).catch(() => {});
      if (next >= steps.length) {
        setLines((l) => [...l, { from: "bot", text: "Готово! Нажмите на сферу и скажите, например: «Что у меня сегодня?» или «Создай проект»." }]);
        window.setTimeout(() => void finish("done"), 1800);
      }
      setStep(next);
    } catch (e) {
      toast((e as Error).message, "error");
      setLines((l) => l.slice(0, -1));
    } finally {
      setBusy(false);
    }
  };

  const listen = async () => {
    voice.unlock();
    if (!voice.canListen()) return toast("Голосовой ввод недоступен — напишите текстом", "error");
    setListening(true);
    try {
      const t = await voice.listen({ onPartial: setText });
      if (t) void answer(t);
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setListening(false);
    }
  };

  return (
    <div className="pt-safe mx-auto flex h-dvh w-full max-w-xl flex-col px-4">
      <div className="flex items-center justify-between py-2">
        <div className="flex gap-1">
          {steps.map((_, i) => (
            <span key={i} className={cx("h-1 w-6 rounded-full transition", i < step ? "bg-accent" : i === step ? "bg-accent/50" : "bg-white/10")} />
          ))}
        </div>
        <button onClick={() => void finish("skipped")} className="rounded-full px-3 py-2 text-[13px] text-ink-300 active:bg-white/10" data-testid="skip-onboarding">
          Пропустить настройку
        </button>
      </div>
      <div className="flex justify-center py-2">
        <Sphere state={busy ? "thinking" : listening ? "listening" : step >= steps.length ? "success" : "idle"} level={() => voice.level} size={130} />
      </div>
      <div className="flex-1 space-y-3 overflow-y-auto py-2">
        <AnimatePresence initial={false}>
          {lines.map((l, i) => (
            <motion.div key={i} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className={cx("flex", l.from === "me" ? "justify-end" : "justify-start")}>
              <div className={cx("max-w-[85%] rounded-[20px] px-3.5 py-2.5 text-[15px] leading-snug", l.from === "me" ? "rounded-br-md bg-accent text-ink-950" : "rounded-bl-md border border-white/[0.06] bg-ink-800/80 text-ink-100")}>{l.text}</div>
            </motion.div>
          ))}
        </AnimatePresence>
        <div ref={bottom} />
      </div>
      {current && (
        <div className="pb-safe pt-2">
          {current.chips && (
            <div className="mb-2 flex flex-wrap gap-2">
              {current.chips(ctx).map((c) => (
                <button key={c.value} disabled={busy} onClick={() => void answer(c.value, c.label)} className="rounded-full border border-accent/30 bg-accent-soft px-3.5 py-2 text-[14px] text-white active:scale-95">
                  {c.label}
                </button>
              ))}
            </div>
          )}
          {current.input && (
            <form
              className="glass mb-2 flex items-center gap-1 rounded-[24px] p-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                void answer(text);
              }}
            >
              <input value={text} onChange={(e) => setText(e.target.value)} placeholder={current.input} className="min-h-11 flex-1 bg-transparent px-3 text-[16px] text-white outline-none placeholder:text-ink-400" data-testid="onboarding-input" autoFocus />
              {text.trim() ? (
                <button type="submit" aria-label="Ответить" className="grid h-11 w-11 place-items-center rounded-full bg-accent text-ink-950">
                  <ArrowUp size={20} />
                </button>
              ) : (
                <button type="button" aria-label="Ответить голосом" onClick={() => void listen()} className={cx("grid h-11 w-11 place-items-center rounded-full", listening ? "bg-red-500 text-white" : "bg-accent-soft text-accent")}>
                  <Mic size={20} />
                </button>
              )}
            </form>
          )}
        </div>
      )}
    </div>
  );
}
