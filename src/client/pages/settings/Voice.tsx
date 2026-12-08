import { Play } from "lucide-react";
import { useEffect, useState } from "react";
import { LANGUAGES, VOICE_STYLES } from "../../../shared/types";
import { Badge, Button, cx, Field, inputCls, Section, Segmented, Slider, Toggle } from "../../components/ui";
import { useSession } from "../../state/session";
import { browserSttSupported, browserTtsSupported, browserVoices, serverSttSupported, voice } from "../../voice/engine";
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
        <div className="py-3">
          <Segmented
            value={v.tts}
            onChange={(x) => void save({ voice: { tts: x } })}
            options={[
              { value: "auto", label: "Авто" },
              { value: "server", label: "Сервер" },
              { value: "browser", label: "Телефон" },
              { value: "off", label: "Выкл" },
            ]}
          />
          <p className="mt-2 text-[12px] text-ink-400">Сейчас используется: {ttsNow === "server" ? "серверный голос" : ttsNow === "browser" ? "голос телефона" : "без озвучки"}</p>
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
        {browserTtsSupported() && v.tts !== "server" && v.tts !== "off" && (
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
        {v.tts !== "server" && <Slider label="Высота (голос телефона)" min={0} max={2} step={0.05} value={pitch} onChange={setPitch} format={(x) => x.toFixed(2)} />}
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
