import { Download, Play, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { LANGUAGES, VOICE_STYLES } from "../../../shared/types";
import { Badge, Button, cx, Field, inputCls, Section, Segmented, Slider, Toggle } from "../../components/ui";
import { useSession } from "../../state/session";
import { browserSttSupported, browserTtsSupported, browserVoices, serverSttSupported, voice } from "../../voice/engine";
import { installNeural, neuralVoiceFor, removeNeural, useNeural } from "../../voice/neural";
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
  const target = neuralVoiceFor(style, false);
  const mb = target ? Math.round(target.size / 1e6) : 80;
  const installed = n.status === "ready" && neuralVoiceFor(style) !== null;
  return (
    <div className="mt-3 rounded-2xl border border-accent/30 bg-accent-soft p-3.5" data-testid="neural-card">
      <div className="text-[15px] font-medium text-white">Живой нейроголос{target ? ` «${target.label}»` : ""}</div>
      <p className="mt-1 text-[12.5px] leading-snug text-ink-200">
        Нейросеть озвучивает ответы прямо на телефоне: звучит естественно, бесплатно и без интернета. Голос скачивается один раз, около {mb} МБ — лучше по Wi‑Fi.
      </p>
      {n.status === "downloading" ? (
        <div className="mt-3">
          <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${Math.round(n.progress * 100)}%` }} />
          </div>
          <p className="mt-1.5 text-[12px] text-ink-300">Скачивание… {Math.round(n.progress * 100)}%. Не закрывайте приложение.</p>
        </div>
      ) : installed ? (
        <div className="mt-3 flex items-center justify-between gap-2">
          <span className="text-[13px] text-accent">✓ Установлен и используется</span>
          <Button variant="ghost" icon={<Trash2 size={15} />} onClick={() => void removeNeural().then(() => toast("Нейроголос удалён"))}>
            Удалить
          </Button>
        </div>
      ) : (
        <div className="mt-3">
          <Button
            variant="primary"
            icon={<Download size={16} />}
            onClick={() => {
              if (!target) return;
              voice.unlock();
              void installNeural(target)
                .then(() => {
                  toast("Голос установлен");
                  void voice.speak(`Привет. Теперь я звучу по-настоящему.`);
                })
                .catch(() => toast("Не удалось скачать голос. Проверьте интернет и попробуйте ещё раз."));
            }}
          >
            Скачать голос
          </Button>
          {n.status === "error" && <p className="mt-2 text-[12px] text-red-300">Скачивание прервалось. Попробуйте ещё раз.</p>}
        </div>
      )}
    </div>
  );
}
