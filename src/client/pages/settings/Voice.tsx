import { Download, Play, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { LANGUAGES, VOICE_STYLES } from "../../../shared/types";
import { Badge, Button, cx, Field, inputCls, Section, Segmented, Slider, Toggle } from "../../components/ui";
import { useSession } from "../../state/session";
import { browserSttSupported, browserTtsSupported, browserVoices, serverSttSupported, voice } from "../../voice/engine";
import { chooseNeural, installNeural, type NeuralVoice, neuralVoiceFor, removeNeural, useNeural } from "../../voice/neural";
import { toast } from "../../state/toast";
import { useDebounced, useSave } from "./common";

export function VoiceSettingsPage() {
  const profile = useSession((s) => s.profile!);
  const caps = useSession((s) => s.capabilities!);
  const save = useSave();
  const v = profile.voice;
  const [rate, setRate] = useDebounced(v.rate, (x) => void save({ voice: { rate: x } }));
  const [pitch, setPitch] = useDebounced(v.pitch, (x) => void save({ voice: { pitch: x } }));
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const lang = LANGUAGES.find((l) => l.id === profile.language)?.bcp47 ?? "ru-RU";

  useEffect(() => {
    const load = () => setVoices(browserVoices(lang));
    load();
    if (browserTtsSupported()) window.speechSynthesis.addEventListener?.("voiceschanged", load);
    return () => {
      if (browserTtsSupported()) window.speechSynthesis.removeEventListener?.("voiceschanged", load);
    };
  }, [lang]);

  const neural = useNeural();
  const ttsNow = voice.ttsBackend();
  const sttNow = voice.sttBackend();

  return (
    <>
      <Section title="Характер голоса" footer="Стиль выбирает подходящий голос и манеру речи. Конкретный голос можно задать ниже.">
        <div className="grid gap-2 py-3">
          {VOICE_STYLES.map((s) => (
            <button
              key={s.id}
              onClick={() => void save({ voice: { style: s.id, serverVoice: null, browserVoice: null } }, `Голос: ${s.label.toLowerCase()}`)}
              className={cx("rounded-2xl border p-3 text-left transition active:scale-[0.99]", v.style === s.id ? "border-accent/60 bg-accent-soft" : "border-white/[0.07] bg-white/[0.03]")}
              data-testid={`voice-style-${s.id}`}
            >
              <div className="text-[15px] font-medium text-white">{s.label}</div>
              <div className="mt-0.5 text-[12.5px] leading-snug text-ink-300">{s.description}</div>
            </button>
          ))}
        </div>
      </Section>
      <Section title="Озвучивание ответов" footer={caps.tts.available ? `Серверный голос: ${caps.tts.provider}. Только лицензированные стоковые голоса, без клонирования реальных людей.` : "Серверный синтез речи не подключён — используется голос телефона. Для премиального голоса администратор добавляет ключ ElevenLabs или OpenAI."}>
        <NeuralVoiceCard style={v.style} />
        <div className="py-3">
          <Segmented
            value={v.tts}
            onChange={(x) => void save({ voice: { tts: x } })}
            options={[
              { value: "auto", label: "Авто" },
              ...(caps.tts.available ? [{ value: "server" as const, label: "Сервер" }] : []),
              ...(neural.status !== "unsupported" && neural.voices.length ? [{ value: "neural" as const, label: "Нейро" }] : []),
              { value: "browser", label: "Телефон" },
              { value: "off", label: "Выкл" },
            ]}
          />
          <p className="mt-2 text-[12px] text-ink-400" data-testid="tts-now">
            Сейчас используется: {ttsNow === "server" ? "серверный голос" : ttsNow === "neural" ? `нейроголос «${neuralVoiceFor(v.style)?.label ?? ""}» на телефоне` : ttsNow === "browser" ? "встроенный голос телефона" : "без озвучки"}
          </p>
        </div>
        {caps.tts.available && v.tts !== "browser" && v.tts !== "off" && (
          <Field label="Голос (сервер)">
            <select className={inputCls} value={v.serverVoice ?? ""} onChange={(e) => void save({ voice: { serverVoice: e.target.value || null } })}>
              <option value="">Подобрать по стилю</option>
              {caps.tts.voices.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                  {x.note ? ` — ${x.note}` : ""}
                </option>
              ))}
            </select>
          </Field>
        )}
        {browserTtsSupported() && ttsNow === "browser" && (
          <Field label="Голос телефона" hint={voices.length ? undefined : "Голоса для этого языка не найдены в системе"}>
            <select className={inputCls} value={v.browserVoice ?? ""} onChange={(e) => void save({ voice: { browserVoice: e.target.value || null } })}>
              <option value="">Подобрать по стилю</option>
              {voices.map((x) => (
                <option key={x.voiceURI} value={x.voiceURI}>
                  {x.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Slider label="Скорость" min={0.5} max={2} step={0.05} value={rate} onChange={setRate} format={(x) => `${x.toFixed(2)}×`} />
        {ttsNow === "browser" && <Slider label="Высота (голос телефона)" min={0} max={2} step={0.05} value={pitch} onChange={setPitch} format={(x) => x.toFixed(2)} />}
        <div className="py-3">
          <Button
            icon={<Play size={16} />}
            disabled={v.tts === "off"}
            onClick={() => {
              voice.unlock();
              void voice.speak(v.style === "velvet" ? `Привет${profile.userName ? `, ${profile.userName}` : ""}... Я ${profile.assistantName}. Я рядом, когда понадоблюсь. Просто позови.` : `Здравствуйте${profile.userName ? `, ${profile.userName}` : ""}. Я ${profile.assistantName}, ваш персональный ассистент. Все системы в норме.`);
            }}
          >
            Прослушать
          </Button>
        </div>
        <Toggle label="Отвечать голосом на голосовые запросы" checked={v.autoSpeak} onChange={(x) => void save({ voice: { autoSpeak: x } })} />
      </Section>

      <Section title="Распознавание речи" footer="Микрофон включается только после нажатия и выключается после ответа. Фонового прослушивания и «всегда слушающего» режима нет — браузеры телефонов этого не позволяют.">
        <div className="py-3">
          <Segmented
            value={v.stt}
            onChange={(x) => void save({ voice: { stt: x } })}
            options={[
              { value: "auto", label: "Авто" },
              { value: "server", label: "Сервер" },
              { value: "browser", label: "Браузер" },
            ]}
          />
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge tone={caps.stt.available && serverSttSupported() ? "accent" : "neutral"}>Сервер: {caps.stt.available ? caps.stt.provider : "не настроен"}</Badge>
            <Badge tone={browserSttSupported() ? "accent" : "neutral"}>Браузер: {browserSttSupported() ? "доступен" : "нет"}</Badge>
          </div>
          <p className="mt-2 text-[12px] text-ink-400">Сейчас: {sttNow === "server" ? "серверное распознавание" : sttNow === "browser" ? "распознавание браузера" : "голосовой ввод недоступен — используйте текст"}</p>
        </div>
        <Toggle label="Режим разговора" description="После ответа микрофон снова включается автоматически. Скажите «стоп» или нажмите индикатор, чтобы закончить." checked={v.continuous} onChange={(x) => void save({ voice: { continuous: x } })} />
      </Section>
    </>
  );
}

function NeuralVoiceCard({ style }: { style: string }) {
  const n = useNeural();
  if (n.status === "unsupported" || n.status === "checking" || !n.voices.length) return null;
  const active = neuralVoiceFor(style);
  const busy = n.status === "downloading";
  const mb = (size: number) => Math.round(size / 1e6);
  const get = (target: NeuralVoice) => {
    voice.unlock();
    void installNeural(target)
      .then(() => {
        toast(`Голос «${target.label}» установлен`);
        void voice.speak(target.gender === "male" ? "Здравствуйте. Теперь я говорю этим голосом." : "Привет. Теперь я звучу по-настоящему.");
      })
      .catch(() => toast("Не удалось скачать голос. Проверьте интернет и попробуйте ещё раз."));
  };
  return (
    <div className="mt-3 rounded-2xl border border-accent/30 bg-accent-soft p-3.5" data-testid="neural-card">
      <div className="text-[15px] font-medium text-white">Живой нейроголос</div>
      <p className="mt-1 text-[12.5px] leading-snug text-ink-200">
        Нейросеть озвучивает ответы прямо на телефоне: бесплатно и без интернета. Каждый голос скачивается один раз, лучше по Wi‑Fi.
      </p>
      <div className="mt-3 grid gap-2">
        {n.voices.map((x) => {
          const installed = n.installed.includes(x.id);
          const isActive = active?.id === x.id;
          const loading = busy && n.downloadingId === x.id;
          return (
            <div key={x.id} className={cx("rounded-xl border px-3 py-2.5", isActive ? "border-accent/60 bg-white/[0.06]" : "border-white/[0.08] bg-white/[0.03]")}>
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-[14.5px] text-white">
                    {x.label} <span className="text-[12px] text-ink-400">· {x.gender === "male" ? "мужской" : "женский"}</span>
                  </div>
                  <div className="text-[12px] text-ink-400">{isActive ? "✓ Используется" : installed ? "Скачан" : `≈ ${mb(x.size)} МБ`}</div>
                </div>
                {installed ? (
                  !isActive && (
                    <Button
                      onClick={() => {
                        chooseNeural(x.id);
                        voice.unlock();
                        void voice.speak(x.gender === "male" ? "Здравствуйте. Теперь я говорю этим голосом." : "Привет. Теперь я говорю этим голосом.");
                      }}
                    >
                      Выбрать
                    </Button>
                  )
                ) : (
                  <Button variant={isActive ? "primary" : "secondary"} icon={<Download size={15} />} disabled={busy} loading={loading} onClick={() => get(x)}>
                    Скачать
                  </Button>
                )}
              </div>
              {loading && (
                <div className="mt-2">
                  <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                    <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${Math.round(n.progress * 100)}%` }} />
                  </div>
                  <p className="mt-1 text-[12px] text-ink-300">Скачивание… {Math.round(n.progress * 100)}%. Не закрывайте приложение.</p>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {n.error && !busy && <p className="mt-2 text-[12px] text-red-300">Скачивание прервалось. Попробуйте ещё раз.</p>}
      {n.installed.length > 0 && (
        <div className="mt-2 flex justify-end">
          <Button variant="ghost" icon={<Trash2 size={15} />} onClick={() => void removeNeural().then(() => toast("Нейроголоса удалены с телефона"))}>
            Удалить скачанные
          </Button>
        </div>
      )}
    </div>
  );
}
