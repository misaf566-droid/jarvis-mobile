// Shared contracts between the JARVIS server and the mobile client.

export type Language = "ru" | "en" | "uk" | "de" | "es" | "fr";

export const LANGUAGES: { id: Language; label: string; bcp47: string }[] = [
  { id: "ru", label: "Русский", bcp47: "ru-RU" },
  { id: "en", label: "English", bcp47: "en-US" },
  { id: "uk", label: "Українська", bcp47: "uk-UA" },
  { id: "de", label: "Deutsch", bcp47: "de-DE" },
  { id: "es", label: "Español", bcp47: "es-ES" },
  { id: "fr", label: "Français", bcp47: "fr-FR" },
];

export type TraitKey =
  | "formality"
  | "humor"
  | "friendliness"
  | "directness"
  | "energy"
  | "sarcasm"
  | "slang"
  | "profanity"
  | "professionalism"
  | "verbosity";

export type Traits = Record<TraitKey, number>; // each 0..100

export interface PersonalityMode {
  id: string;
  name: string;
  /** Days of week, 1 = Monday ... 7 = Sunday */
  days: number[];
  start: string; // "HH:MM"
  end: string; // "HH:MM"
  traits: Partial<Traits>;
  note?: string;
  enabled: boolean;
}

export interface Personality {
  preset: string | null;
  traits: Traits;
  rules: string[];
  modes: PersonalityMode[];
}

export type AccentColor = "emerald" | "cyan" | "violet" | "amber" | "rose";

export type VoiceStyle = "velvet" | "butler" | "neutral";

export const VOICE_STYLES: { id: VoiceStyle; label: string; description: string }[] = [
  { id: "velvet", label: "Бархатный", description: "Низкий, тёплый, обволакивающий голос с лёгким придыханием" },
  { id: "butler", label: "Дворецкий", description: "Глубокий, спокойный, уверенный — в духе кинематографического ассистента" },
  { id: "neutral", label: "Нейтральный", description: "Ровная, чёткая речь без окраски" },
];

export interface VoiceSettings {
  /** Character of the voice: picks the default voice and the delivery style. */
  style: VoiceStyle;
  /** Where speech output comes from. */
  tts: "auto" | "server" | "neural" | "browser" | "off";
  /** Where speech recognition comes from. */
  stt: "auto" | "server" | "browser";
  serverVoice: string | null;
  browserVoice: string | null;
  rate: number; // 0.5 .. 2
  pitch: number; // 0 .. 2 (browser only)
  autoSpeak: boolean;
  continuous: boolean;
}

export interface Profile {
  assistantName: string;
  userName: string | null;
  language: Language;
  timezone: string;
  personality: Personality;
  voice: VoiceSettings;
  memory: { enabled: boolean; autoSave: "ask" | "auto" | "explicit" };
  agent: { initiative: number; confirmDeletes: boolean };
  projects: { suggestStructure: boolean; showCompleted: boolean };
  notifications: { push: boolean; taskReminders: boolean };
  appearance: { accent: AccentColor; motion: "full" | "reduced"; haptics: boolean };
  location: { city: string; lat: number; lon: number } | null;
  interests: string[];
  onboarding: { status: "pending" | "done" | "skipped"; step: number };
}

export interface User {
  id: string;
  email: string | null;
  isGuest: boolean;
  createdAt: string;
}

export interface Capabilities {
  ai: { available: boolean; provider: string | null; model: string | null; vision: boolean };
  search: { available: boolean; provider: string | null };
  stt: { available: boolean; provider: string | null };
  tts: { available: boolean; provider: string | null; voices: { id: string; label: string; note?: string }[] };
  push: { available: boolean; publicKey: string | null };
  weather: { available: boolean };
  maxUploadMb: number;
}

export interface MeResponse {
  user: User;
  profile: Profile;
  capabilities: Capabilities;
}

export type MemoryCategory =
  | "personal"
  | "preferences"
  | "projects"
  | "work"
  | "routines"
  | "instructions"
  | "important";

export const MEMORY_CATEGORIES: { id: MemoryCategory; label: string }[] = [
  { id: "personal", label: "Личное" },
  { id: "preferences", label: "Предпочтения" },
  { id: "projects", label: "Проекты" },
  { id: "work", label: "Работа" },
  { id: "routines", label: "Распорядок" },
  { id: "instructions", label: "Инструкции" },
  { id: "important", label: "Важное" },
];

export interface Memory {
  id: string;
  category: MemoryCategory;
  content: string;
  source: "user" | "assistant" | "onboarding";
  createdAt: string;
  updatedAt: string;
}

export type ProjectStatus = "planned" | "active" | "paused" | "done";
export type Priority = "low" | "medium" | "high" | "urgent";
export type TaskStatus = "todo" | "in_progress" | "done";

export const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = {
  planned: "Запланирован",
  active: "В работе",
  paused: "На паузе",
  done: "Завершён",
};
export const PRIORITY_LABEL: Record<Priority, string> = {
  low: "Низкий",
  medium: "Средний",
  high: "Высокий",
  urgent: "Срочно",
};
export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  todo: "К выполнению",
  in_progress: "В процессе",
  done: "Готово",
};

export interface Project {
  id: string;
  title: string;
  description: string;
  status: ProjectStatus;
  priority: Priority;
  deadline: string | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
  taskCount?: number;
  doneCount?: number;
}

export interface ProjectEvent {
  id: string;
  projectId: string;
  type: string;
  detail: string;
  createdAt: string;
}

export interface Task {
  id: string;
  projectId: string | null;
  projectTitle?: string | null;
  title: string;
  description: string;
  status: TaskStatus;
  priority: Priority;
  dueAt: string | null;
  remindAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type AutomationTrigger =
  | { type: "once"; at: string }
  | { type: "daily"; time: string; days?: number[] }
  | { type: "weekly"; time: string; days: number[] }
  | { type: "interval"; minutes: number }
  | { type: "task_completed"; projectId?: string | null }
  | { type: "task_due"; minutesBefore: number };

export type AutomationAction =
  | { type: "notify"; title: string; body: string; url?: string }
  | { type: "briefing"; scope: "today" | "tomorrow" }
  | { type: "create_task"; title: string; projectId?: string | null; dueInHours?: number };

export interface Automation {
  id: string;
  name: string;
  trigger: AutomationTrigger;
  action: AutomationAction;
  enabled: boolean;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastStatus: "success" | "error" | null;
  failCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AutomationRun {
  id: string;
  automationId: string;
  startedAt: string;
  finishedAt: string | null;
  status: "success" | "error" | "retrying" | "skipped";
  detail: string;
  attempt: number;
}

export interface AppNotification {
  id: string;
  title: string;
  body: string;
  url: string | null;
  source: string;
  readAt: string | null;
  createdAt: string;
}

export interface ActionLogEntry {
  id: string;
  tool: string;
  label: string;
  status: "success" | "error" | "pending" | "cancelled";
  summary: string;
  createdAt: string;
}

export type FileKind = "pdf" | "docx" | "xlsx" | "csv" | "text" | "image";

export interface StoredFile {
  id: string;
  name: string;
  mime: string;
  size: number;
  kind: FileKind;
  pages?: number;
  chars: number;
  createdAt: string;
}

/** An action that has to be carried out on the phone (deep link, URL, share sheet). */
export type ClientAction =
  | {
      type: "open_app";
      appId: string;
      appName: string;
      urls: { ios: string | null; android: string | null; web: string | null };
    }
  | { type: "open_url"; url: string; title?: string }
  | { type: "share"; text: string; title?: string; targets: { label: string; url: string }[] };

export interface ToolEvent {
  id: string;
  name: string;
  label: string;
  status: "running" | "success" | "error" | "pending";
  summary?: string;
}

export interface PendingConfirmation {
  id: string;
  title: string;
  details: string[];
  status: "pending" | "confirmed" | "cancelled" | "expired" | "failed";
  resultSummary?: string;
}

export interface Source {
  title: string;
  url: string;
}

export interface MessageMeta {
  tools?: ToolEvent[];
  actions?: ClientAction[];
  confirmations?: PendingConfirmation[];
  sources?: Source[];
  attachments?: { id: string; name: string; kind: FileKind }[];
  mode?: "ai" | "basic";
  error?: string;
  voice?: boolean;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  role: "user" | "assistant";
  text: string;
  meta: MessageMeta;
  createdAt: string;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  preview?: string;
}

export type AssistantState =
  | "idle"
  | "listening"
  | "thinking"
  | "speaking"
  | "executing"
  | "error"
  | "success";

/** Events streamed from POST /api/chat (one JSON object per SSE `data:` line). */
export type ChatStreamEvent =
  | { type: "meta"; conversationId: string; userMessageId: string; assistantMessageId: string; mode: "ai" | "basic" }
  | { type: "state"; state: "thinking" | "executing" }
  | { type: "text"; delta: string }
  | { type: "tool"; tool: ToolEvent }
  | { type: "action"; action: ClientAction }
  | { type: "confirm"; confirmation: PendingConfirmation }
  | { type: "sources"; sources: Source[] }
  | { type: "profile"; profile: Profile }
  | { type: "invalidate"; keys: string[] }
  | { type: "error"; message: string; retryable: boolean }
  | { type: "done"; message: ChatMessage };

export interface DailyOverview {
  date: string;
  overdue: Task[];
  today: Task[];
  upcoming: Task[];
  projectsDue: Project[];
  activeProjects: Project[];
}
