import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { DEFAULT_TRAITS, PRESETS, TRAITS } from "../../../shared/personality";
import { LANGUAGES, type Language, type PersonalityMode, type TraitKey, type Traits } from "../../../shared/types";
import { Badge, Button, cx, Field, IconButton, inputCls, Section, Segmented, Sheet, Slider, Toggle } from "../../components/ui";
import { useSession } from "../../state/session";
import { useDebounced, useSave } from "./common";

export function AssistantSettings() {
  const profile = useSession((s) => s.profile!);
  const caps = useSession((s) => s.capabilities!);
  const save = useSave();
  const [name, setName] = useState(profile.assistantName);
  const [userName, setUserName] = useState(profile.userName ?? "");
  const [initiative, setInitiative] = useDebounced(profile.agent.initiative, (v) => void save({ agent: { initiative: v } }));
  const zones = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [profile.timezone];
  return (
    <>
      <Section title="Имя и обращение">
        <Field label="Имя ассистента">
          <input className={inputCls} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name.trim() !== profile.assistantName && void save({ assistantName: name.trim() }, `Теперь меня зовут ${name.trim()}`)} data-testid="assistant-name-input" />
        </Field>
        <Field label="Как обращаться к вам">
          <input className={inputCls} value={userName} maxLength={60} placeholder="Ваше имя" onChange={(e) => setUserName(e.target.value)} onBlur={() => (userName.trim() || null) !== profile.userName && void save({ userName: userName.trim() || null }, "Сохранено")} />
        </Field>
        <Field label="Язык общения">
          <select className={inputCls} value={profile.language} onChange={(e) => void save({ language: e.target.value as Language })}>
            {LANGUAGES.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Часовой пояс" hint="Определяется автоматически по телефону">
          <select className={inputCls} value={profile.timezone} onChange={(e) => void save({ timezone: e.target.value })}>
            {(zones.includes(profile.timezone) ? zones : [profile.timezone, ...zones]).map((z) => (
              <option key={z}>{z}</option>
            ))}
          </select>
        </Field>
      </Section>
      <Section title="Поведение" footer="Инициативность — насколько часто ассистент сам предлагает следующий шаг, структуру или напоминание.">
        <Slider label="Инициативность" value={initiative} onChange={setInitiative} left="Только по запросу" right="Проактивно" />
        <Toggle label="Подтверждать удаление" description="Перед удалением задач, проектов, записей памяти и автоматизаций" checked={profile.agent.confirmDeletes} onChange={(v) => void save({ agent: { confirmDeletes: v } })} />
      </Section>
      <Section title="Интеллект" footer={caps.ai.available ? "Ответы формирует ИИ-модель на сервере. Ключи хранятся только на сервере." : "ИИ-модель не подключена владельцем сервера. Работают встроенные команды: задачи, проекты, напоминания, память, открытие приложений, поиск. Чтобы включить ИИ, администратор добавляет в .env сервера бесплатный ключ GEMINI_API_KEY (aistudio.google.com/apikey) или платный ANTHROPIC_API_KEY / OPENAI_API_KEY."}>
        <div className="flex items-center justify-between py-3">
          <span className="text-[15px]">Режим</span>
          {caps.ai.available ? <Badge tone="accent">ИИ · {caps.ai.provider === "gemini" ? "Google Gemini" : caps.ai.provider === "anthropic" ? "Claude" : caps.ai.provider}</Badge> : <Badge tone="warn">Базовый режим</Badge>}
        </div>
      </Section>
    </>
  );
}

function TraitSliders({ traits, onChange }: { traits: Traits; onChange: (t: Traits) => void }) {
  return (
    <>
      {TRAITS.map((t) => (
        <Slider key={t.key} label={t.label} value={traits[t.key]} left={t.low} right={t.high} onChange={(v) => onChange({ ...traits, [t.key]: v })} />
      ))}
    </>
  );
}

const DAY_LABELS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

export function PersonalitySettings() {
  const profile = useSession((s) => s.profile!);
  const save = useSave();
  const p = profile.personality;
  const [traits, setTraits] = useDebounced(p.traits, (t) => void save({ personality: { traits: t, preset: null } }), 600);
  const [rule, setRule] = useState("");
  const [modeOpen, setModeOpen] = useState<PersonalityMode | null>(null);

  const saveModes = (modes: PersonalityMode[]) => save({ personality: { modes } });

  return (
    <>
      <Section title="Пресеты">
        <div className="grid grid-cols-2 gap-2 py-3">
          {PRESETS.map((pr) => (
            <button
              key={pr.id}
              onClick={() => void save({ personality: { preset: pr.id, traits: pr.traits } }, `Стиль: ${pr.name}`)}
              className={cx("rounded-2xl border p-3 text-left transition active:scale-[0.98]", p.preset === pr.id ? "border-accent/60 bg-accent-soft" : "border-white/[0.07] bg-white/[0.03]")}
            >
              <div className="text-[14px] font-medium text-white">{pr.name}</div>
              <div className="mt-0.5 text-[11.5px] leading-snug text-ink-300">{pr.description}</div>
            </button>
          ))}
        </div>
      </Section>
      <Section title="Черты характера" footer="Изменения применяются со следующего ответа. Мат никогда не используется как оскорбление в ваш адрес.">
        <TraitSliders traits={traits} onChange={setTraits} />
        <div className="py-2">
          <Button variant="ghost" onClick={() => void save({ personality: { traits: DEFAULT_TRAITS, preset: null } }, "Сброшено")}>
            Сбросить к стандартным
          </Button>
        </div>
      </Section>
      <Section title="Мои правила" footer="Например: «Не используй эмодзи», «Называй меня шеф», «Отвечай с цифрами».">
        {p.rules.map((r, i) => (
          <div key={i} className="flex items-center gap-2 py-2">
            <span className="flex-1 text-[14px] text-ink-100">{r}</span>
            <IconButton label="Удалить правило" onClick={() => void save({ personality: { rules: p.rules.filter((_, j) => j !== i) } })}>
              <Trash2 size={16} />
            </IconButton>
          </div>
        ))}
        <form
          className="flex gap-2 py-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!rule.trim()) return;
            void save({ personality: { rules: [...p.rules, rule.trim()] } }).then((ok) => ok && setRule(""));
          }}
        >
          <input className={inputCls} value={rule} maxLength={400} onChange={(e) => setRule(e.target.value)} placeholder="Новое правило" />
          <Button type="submit" variant="primary" icon={<Plus size={18} />} />
        </form>
      </Section>
      <Section
        title="Режимы по времени"
        footer="Например, в рабочие часы — официально, вечером — как друг. Режим меняет только указанные черты."
        action={
          <button className="text-[13px] text-accent" onClick={() => setModeOpen({ id: `m_${Date.now()}`, name: "Рабочий режим", days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00", traits: { formality: 80, slang: 0, profanity: 0, professionalism: 90 }, enabled: true })}>
            + Добавить
          </button>
        }
      >
        {p.modes.length === 0 && <p className="py-3 text-[14px] text-ink-400">Нет режимов</p>}
        {p.modes.map((m) => (
          <div key={m.id} className="flex items-center gap-2 py-2">
            <button className="min-w-0 flex-1 text-left" onClick={() => setModeOpen(m)}>
              <div className="text-[15px] text-ink-100">{m.name}</div>
              <div className="text-[12px] text-ink-400">
                {m.days.map((d) => DAY_LABELS[d - 1]).join(", ")} · {m.start}–{m.end}
              </div>
            </button>
            <Toggle label="" checked={m.enabled} onChange={(v) => void saveModes(p.modes.map((x) => (x.id === m.id ? { ...x, enabled: v } : x)))} />
          </div>
        ))}
      </Section>
      <ModeEditor
        mode={modeOpen}
        onClose={() => setModeOpen(null)}
        onSave={async (m) => {
          const exists = p.modes.some((x) => x.id === m.id);
          if (await saveModes(exists ? p.modes.map((x) => (x.id === m.id ? m : x)) : [...p.modes, m])) setModeOpen(null);
        }}
        onDelete={async (m) => {
          if (await saveModes(p.modes.filter((x) => x.id !== m.id))) setModeOpen(null);
        }}
      />
    </>
  );
}

function ModeEditor({ mode, onClose, onSave, onDelete }: { mode: PersonalityMode | null; onClose: () => void; onSave: (m: PersonalityMode) => void; onDelete: (m: PersonalityMode) => void }) {
  const [m, setM] = useState<PersonalityMode | null>(mode);
  const [prevId, setPrevId] = useState<string | null>(null);
  if (mode && mode.id !== prevId) {
    setPrevId(mode.id);
    setM(mode);
  }
  const base = useSession((s) => s.profile!.personality.traits);
  return (
    <Sheet open={!!mode} onClose={onClose} title="Режим">
      {m && (
        <div className="pb-2">
          <Field label="Название">
            <input className={inputCls} value={m.name} maxLength={40} onChange={(e) => setM({ ...m, name: e.target.value })} />
          </Field>
          <div className="py-2">
            <span className="mb-1.5 block text-[13px] text-ink-300">Дни</span>
            <div className="flex gap-1">
              {DAY_LABELS.map((d, i) => {
                const on = m.days.includes(i + 1);
                return (
                  <button key={d} onClick={() => setM({ ...m, days: on ? m.days.filter((x) => x !== i + 1) : [...m.days, i + 1].sort() })} className={cx("h-10 flex-1 rounded-xl text-[13px]", on ? "bg-accent text-ink-950" : "bg-white/[0.05] text-ink-300")}>
                    {d}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="С">
              <input type="time" className={inputCls} value={m.start} onChange={(e) => setM({ ...m, start: e.target.value })} />
            </Field>
            <Field label="До">
              <input type="time" className={inputCls} value={m.end} onChange={(e) => setM({ ...m, end: e.target.value })} />
            </Field>
          </div>
          <p className="mb-1 mt-3 text-[13px] text-ink-300">Черты в этом режиме</p>
          {TRAITS.map((t) => {
            const v = m.traits[t.key as TraitKey];
            return (
              <div key={t.key} className="flex items-center gap-2">
                <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--accent))]" checked={v !== undefined} onChange={(e) => setM({ ...m, traits: e.target.checked ? { ...m.traits, [t.key]: base[t.key] } : Object.fromEntries(Object.entries(m.traits).filter(([k]) => k !== t.key)) })} aria-label={t.label} />
                <div className="flex-1">{v !== undefined ? <Slider label={t.label} value={v} onChange={(x) => setM({ ...m, traits: { ...m.traits, [t.key]: x } })} /> : <div className="py-3 text-[14px] text-ink-400">{t.label} — как обычно</div>}</div>
              </div>
            );
          })}
          <div className="mt-4 flex gap-2">
            <Button variant="primary" full onClick={() => m.days.length && m.name.trim() && onSave({ ...m, name: m.name.trim() })}>
              Сохранить
            </Button>
            <Button variant="danger" onClick={() => onDelete(m)} icon={<Trash2 size={16} />} />
          </div>
        </div>
      )}
    </Sheet>
  );
}

export { Segmented };
