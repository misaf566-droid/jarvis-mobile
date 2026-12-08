import { useQuery } from "@tanstack/react-query";
import { BellRing, Check, ChevronRight, MapPin, Mic, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { APPS } from "../../../shared/apps";
import type { AccentColor, Automation } from "../../../shared/types";
import { Badge, Button, cx, Section, Segmented, Toggle } from "../../components/ui";
import { get, post } from "../../lib/api";
import { platform } from "../../lib/platform";
import { currentSubscription, disablePush, enablePush, pushSupport } from "../../lib/push";
import { useSession } from "../../state/session";
import { toast } from "../../state/toast";
import { useSave } from "./common";

export function MemorySettings() {
  const profile = useSession((s) => s.profile!);
  const save = useSave();
  return (
    <>
      <Section title="Долговременная память" footer="Ассистент помнит только то, что сохранено здесь. Всё можно посмотреть, изменить и удалить.">
        <Toggle label="Использовать память" description="Если выключить, ассистент не читает и не сохраняет факты о вас" checked={profile.memory.enabled} onChange={(v) => void save({ memory: { enabled: v } })} />
        <div className="py-3">
          <div className="mb-2 text-[15px]">Сохранение новых фактов</div>
          <Segmented
            value={profile.memory.autoSave}
            onChange={(v) => void save({ memory: { autoSave: v } })}
            options={[
              { value: "ask", label: "Спрашивать" },
              { value: "auto", label: "Само" },
              { value: "explicit", label: "По команде" },
            ]}
          />
          <p className="mt-2 text-[12px] text-ink-400">
            {profile.memory.autoSave === "ask" ? "Ассистент предложит запомнить важное и сохранит после вашего согласия." : profile.memory.autoSave === "auto" ? "Ассистент сам сохраняет устойчивые факты и предпочтения." : "Сохраняется только по фразе «запомни…»."}
          </p>
        </div>
        <Link to="/memory" className="flex min-h-12 items-center justify-between text-[15px] text-accent">
          Открыть память <ChevronRight size={18} />
        </Link>
      </Section>
    </>
  );
}

type PermState = "granted" | "denied" | "prompt" | "unsupported";
async function queryPerm(name: string): Promise<PermState> {
  try {
    const r = await navigator.permissions.query({ name: name as PermissionName });
    return r.state as PermState;
  } catch {
    return "unsupported";
  }
}

const PERM_LABEL: Record<PermState, string> = { granted: "Разрешено", denied: "Запрещено", prompt: "Не запрошено", unsupported: "Неизвестно" };

export function PermissionSettings() {
  const profile = useSession((s) => s.profile!);
  const save = useSave();
  const [mic, setMic] = useState<PermState>("unsupported");
  const [geo, setGeo] = useState<PermState>("unsupported");
  const notif: PermState = "Notification" in window ? (Notification.permission === "default" ? "prompt" : (Notification.permission as PermState)) : "unsupported";
  useEffect(() => {
    void queryPerm("microphone").then(setMic);
    void queryPerm("geolocation").then(setGeo);
  }, []);

  const testMic = async () => {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      s.getTracks().forEach((t) => t.stop());
      setMic("granted");
      toast("Микрофон доступен", "success");
    } catch {
      setMic("denied");
      toast(platform === "ios" ? "Доступ запрещён. Настройки → Safari → Микрофон." : "Доступ запрещён. Разрешите микрофон в настройках сайта.", "error", 6000);
    }
  };
  const useLocation = () => {
    if (!navigator.geolocation) return toast("Геолокация не поддерживается", "error");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGeo("granted");
        void save({ location: { city: "Текущее местоположение", lat: Math.round(pos.coords.latitude * 100) / 100, lon: Math.round(pos.coords.longitude * 100) / 100 } }, "Местоположение сохранено (с точностью ~1 км)");
      },
      () => {
        setGeo("denied");
        toast("Не удалось получить местоположение", "error");
      },
      { timeout: 10000, maximumAge: 600_000 },
    );
  };

  return (
    <>
      <Section title="Доступ на этом устройстве">
        <PermRow icon={<Mic size={17} />} title="Микрофон" state={mic} action={<Button className="min-h-9 text-[13px]" onClick={testMic}>Проверить</Button>} />
        <PermRow icon={<BellRing size={17} />} title="Уведомления" state={notif} action={<Link to="/settings/notifications" className="text-[13px] text-accent">Настроить</Link>} />
        <PermRow icon={<MapPin size={17} />} title="Геолокация" state={geo} action={<Button className="min-h-9 text-[13px]" onClick={useLocation}>Указать</Button>} />
      </Section>
      {profile.location && (
        <Section title="Сохранённое место" footer="Используется только для погоды и местного времени.">
          <div className="flex items-center justify-between py-3">
            <span className="text-[15px]">{profile.location.city}</span>
            <Button variant="ghost" onClick={() => void save({ location: null }, "Удалено")}>Удалить</Button>
          </div>
        </Section>
      )}
      <Section title="Что ассистент может и не может">
        <ul className="space-y-2 py-3 text-[13.5px] leading-relaxed text-ink-200">
          <li>✓ Управлять вашими задачами, проектами, памятью и напоминаниями в этом приложении.</li>
          <li>✓ Открывать установленные приложения и сайты по ссылке, готовить черновики сообщений.</li>
          <li>✓ Искать в интернете и читать загруженные вами файлы.</li>
          <li>✗ Не читает ваши переписки, контакты, фото и файлы телефона без явной загрузки.</li>
          <li>✗ Не отправляет сообщения от вашего имени — только готовит текст, отправляете вы.</li>
          <li>✗ Не слушает в фоне: микрофон работает только при видимом индикаторе.</li>
          <li>! Удаление и создание автоматизаций — только после вашего подтверждения.</li>
        </ul>
      </Section>
    </>
  );
}

function PermRow({ icon, title, state, action }: { icon: React.ReactNode; title: string; state: PermState; action: React.ReactNode }) {
  return (
    <div className="flex min-h-14 items-center gap-3 py-2">
      <span className="grid h-8 w-8 place-items-center rounded-lg bg-white/[0.05] text-ink-200">{icon}</span>
      <div className="flex-1">
        <div className="text-[15px]">{title}</div>
        <div className={cx("text-[12px]", state === "granted" ? "text-accent" : state === "denied" ? "text-red-300" : "text-ink-400")}>{PERM_LABEL[state]}</div>
      </div>
      {action}
    </div>
  );
}

export function NotificationSettings() {
  const profile = useSession((s) => s.profile!);
  const caps = useSession((s) => s.capabilities!);
  const save = useSave();
  const [busy, setBusy] = useState(false);
  const [subscribed, setSubscribed] = useState<boolean | null>(null);
  const support = pushSupport();
  useEffect(() => {
    void currentSubscription().then((s) => setSubscribed(!!s));
  }, []);

  const toggle = async (on: boolean) => {
    setBusy(true);
    try {
      if (on) {
        if (!caps.push.publicKey) throw new Error("Push не настроен на сервере");
        await enablePush(caps.push.publicKey);
        setSubscribed(true);
        await save({ notifications: { push: true } }, "Уведомления включены на этом устройстве");
      } else {
        await disablePush();
        setSubscribed(false);
        await save({ notifications: { push: false } });
      }
    } catch (e) {
      toast((e as Error).message, "error", 7000);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Section
        title="Push-уведомления"
        footer={
          support === "needs_install"
            ? "На iPhone push работает только для приложения, установленного на экран «Домой» (iOS 16.4+). Откройте в Safari → Поделиться → «На экран Домой», затем включите здесь."
            : support === "unsupported"
              ? "Этот браузер не поддерживает push. Уведомления будут видны во входящих внутри приложения."
              : "Напоминания и автоматизации приходят, даже когда приложение закрыто. Доставку обеспечивает сервер — телефону не нужно держать приложение открытым."
        }
      >
        <Toggle label="Push на этом устройстве" description={subscribed ? "Устройство подписано" : undefined} checked={!!subscribed && profile.notifications.push} disabled={busy || support !== "supported" || !caps.push.available} onChange={(v) => void toggle(v)} />
        <Toggle label="Напоминания о задачах" description="Уведомлять, когда подходит время напоминания по задаче" checked={profile.notifications.taskReminders} onChange={(v) => void save({ notifications: { taskReminders: v } })} />
        <div className="flex gap-2 py-3">
          <Button
            disabled={!subscribed}
            onClick={async () => {
              try {
                const r = await post<{ pushed: number; failed: number }>("/api/push/test");
                toast(r.pushed ? "Тестовое уведомление отправлено" : "Не удалось доставить push. Сообщение сохранено во входящих.", r.pushed ? "success" : "error");
              } catch (e) {
                toast((e as Error).message, "error");
              }
            }}
          >
            Отправить тест
          </Button>
          <Link to="/notifications" className="ml-auto self-center text-[13px] text-accent">
            Входящие
          </Link>
        </div>
      </Section>
    </>
  );
}

export function AutomationSettings() {
  const { data } = useQuery({ queryKey: ["automations"], queryFn: () => get<Automation[]>("/api/automations") });
  const active = data?.filter((a) => a.enabled).length ?? 0;
  const errors = data?.filter((a) => a.lastStatus === "error").length ?? 0;
  return (
    <Section title="Автоматизации" footer="Автоматизации выполняет сервер по расписанию, даже когда телефон заблокирован. Результат приходит уведомлением и во входящие.">
      <div className="flex items-center justify-between py-3 text-[15px]">
        <span>Активных</span>
        <span>{data ? active : "…"}</span>
      </div>
      {errors > 0 && (
        <div className="flex items-center justify-between py-3 text-[15px]">
          <span>С ошибками</span>
          <Badge tone="danger">{errors}</Badge>
        </div>
      )}
      <Link to="/automations" className="flex min-h-12 items-center justify-between text-[15px] text-accent">
        Управлять автоматизациями <ChevronRight size={18} />
      </Link>
    </Section>
  );
}

export function ProjectSettings() {
  const profile = useSession((s) => s.profile!);
  const save = useSave();
  return (
    <Section title="Проекты">
      <Toggle label="Предлагать структуру" description="При создании проекта ассистент предложит этапы и первые задачи" checked={profile.projects.suggestStructure} onChange={(v) => void save({ projects: { suggestStructure: v } })} />
      <Toggle label="Показывать завершённые" description="Завершённые проекты в общем списке" checked={profile.projects.showCompleted} onChange={(v) => void save({ projects: { showCompleted: v } })} />
    </Section>
  );
}

function Status({ ok, label, detail }: { ok: boolean; label: string; detail: string }) {
  return (
    <div className="flex min-h-14 items-center gap-3 py-2">
      <span className={cx("grid h-7 w-7 place-items-center rounded-full", ok ? "bg-accent-soft text-accent" : "bg-white/[0.05] text-ink-400")}>{ok ? <Check size={15} /> : <X size={15} />}</span>
      <div className="flex-1">
        <div className="text-[15px]">{label}</div>
        <div className="text-[12px] text-ink-400">{detail}</div>
      </div>
    </div>
  );
}

export function IntegrationsSettings() {
  const caps = useSession((s) => s.capabilities!);
  return (
    <>
      <Section title="Подключённые сервисы" footer="Сервисы подключает владелец сервера через переменные окружения (.env). Ключи никогда не передаются в приложение.">
        <Status ok={caps.ai.available} label="ИИ-модель" detail={caps.ai.available ? `${caps.ai.provider} · ${caps.ai.model}` : "Не подключена — работает базовый режим"} />
        <Status ok={caps.search.available} label="Веб-поиск" detail={caps.search.available ? caps.search.provider ?? "" : "Недоступен"} />
        <Status ok={caps.stt.available} label="Серверное распознавание речи" detail={caps.stt.available ? caps.stt.provider ?? "" : "Используется распознавание браузера"} />
        <Status ok={caps.tts.available} label="Серверный голос" detail={caps.tts.available ? caps.tts.provider ?? "" : "Используется голос телефона"} />
        <Status ok={caps.push.available} label="Push-уведомления" detail={caps.push.available ? "Web Push (VAPID)" : "Не настроены"} />
        <Status ok={caps.weather.available} label="Погода" detail={caps.weather.available ? "Open-Meteo" : "Выключена"} />
      </Section>
      <Section title="Приложения, которые можно открыть голосом" footer="Открываются по ссылке, если установлены на телефоне. Иначе — веб-версия.">
        <div className="flex flex-wrap gap-1.5 py-3">
          {APPS.map((a) => (
            <Badge key={a.id}>{a.name}</Badge>
          ))}
        </div>
      </Section>
    </>
  );
}

const ACCENTS: { id: AccentColor; label: string; color: string }[] = [
  { id: "emerald", label: "Изумруд", color: "rgb(16 214 140)" },
  { id: "cyan", label: "Циан", color: "rgb(34 200 238)" },
  { id: "violet", label: "Фиолет", color: "rgb(150 110 255)" },
  { id: "amber", label: "Янтарь", color: "rgb(245 170 40)" },
  { id: "rose", label: "Роза", color: "rgb(244 80 120)" },
];

export function AppearanceSettings() {
  const profile = useSession((s) => s.profile!);
  const save = useSave();
  return (
    <Section title="Оформление">
      <div className="py-3">
        <div className="mb-2 text-[15px]">Акцентный цвет</div>
        <div className="flex gap-3">
          {ACCENTS.map((a) => (
            <button key={a.id} aria-label={a.label} onClick={() => void save({ appearance: { accent: a.id } })} className={cx("h-11 w-11 rounded-full transition", profile.appearance.accent === a.id ? "ring-2 ring-white ring-offset-2 ring-offset-ink-850" : "")} style={{ background: a.color, boxShadow: `0 0 18px -2px ${a.color}` }} />
          ))}
        </div>
      </div>
      <Toggle label="Уменьшить анимацию" checked={profile.appearance.motion === "reduced"} onChange={(v) => void save({ appearance: { motion: v ? "reduced" : "full" } })} />
      <Toggle label="Виброотклик" description={platform === "ios" ? "iPhone не даёт сайтам управлять вибрацией — работает на Android" : undefined} checked={profile.appearance.haptics} onChange={(v) => void save({ appearance: { haptics: v } })} />
    </Section>
  );
}
