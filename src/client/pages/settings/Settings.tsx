import { Bell, Bot, Brain, ChevronRight, FolderKanban, Palette, Plug, Shield, Sparkles, User, Volume2, Workflow, Lock } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { Page } from "../../components/ui";
import { useSession } from "../../state/session";
import { AccountSettings, PrivacySettings } from "./AccountPrivacy";
import { AppearanceSettings, AutomationSettings, IntegrationsSettings, MemorySettings, NotificationSettings, PermissionSettings, ProjectSettings } from "./Misc";
import { AssistantSettings, PersonalitySettings } from "./Personality";
import { VoiceSettingsPage } from "./Voice";

export const SECTIONS = [
  { id: "assistant", title: "Мой ассистент", icon: Bot, el: AssistantSettings },
  { id: "personality", title: "Характер", icon: Sparkles, el: PersonalitySettings },
  { id: "voice", title: "Голос", icon: Volume2, el: VoiceSettingsPage },
  { id: "memory", title: "Память", icon: Brain, el: MemorySettings },
  { id: "permissions", title: "Разрешения", icon: Shield, el: PermissionSettings },
  { id: "notifications", title: "Уведомления", icon: Bell, el: NotificationSettings },
  { id: "automations", title: "Автоматизации", icon: Workflow, el: AutomationSettings },
  { id: "projects", title: "Проекты", icon: FolderKanban, el: ProjectSettings },
  { id: "integrations", title: "Интеграции", icon: Plug, el: IntegrationsSettings },
  { id: "privacy", title: "Конфиденциальность", icon: Lock, el: PrivacySettings },
  { id: "account", title: "Аккаунт", icon: User, el: AccountSettings },
  { id: "appearance", title: "Оформление", icon: Palette, el: AppearanceSettings },
] as const;

export function SettingsIndex() {
  const profile = useSession((s) => s.profile!);
  const user = useSession((s) => s.user!);
  const summary: Record<string, string> = {
    assistant: profile.assistantName,
    personality: profile.personality.preset ? "Пресет" : "Свой стиль",
    voice: profile.voice.tts === "off" ? "Озвучка выключена" : profile.voice.style === "velvet" ? "Бархатный" : profile.voice.style === "butler" ? "Дворецкий" : "Нейтральный",
    memory: profile.memory.enabled ? "Включена" : "Выключена",
    notifications: profile.notifications.push ? "Push включены" : "Только в приложении",
    account: user.isGuest ? "Гость" : user.email ?? "",
  };
  return (
    <Page title="Настройки" back="/">
      <div className="card divide-y divide-white/[0.05] px-2">
        {SECTIONS.map((s) => (
          <Link key={s.id} to={`/settings/${s.id}`} className="flex min-h-14 items-center gap-3 px-2 active:bg-white/[0.03]">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-accent-soft text-accent">
              <s.icon size={17} />
            </span>
            <span className="flex-1 text-[15px] text-ink-100">{s.title}</span>
            {summary[s.id] && <span className="max-w-[40%] truncate text-[13px] text-ink-400">{summary[s.id]}</span>}
            <ChevronRight size={18} className="text-ink-500" />
          </Link>
        ))}
      </div>
      <p className="mt-4 text-center text-[11px] text-ink-500">JARVIS Mobile 1.0</p>
    </Page>
  );
}

export function SettingsSection() {
  const { section } = useParams();
  const s = SECTIONS.find((x) => x.id === section);
  if (!s) return <SettingsIndex />;
  const El = s.el;
  return (
    <Page title={s.title} back="/settings">
      <El />
    </Page>
  );
}
