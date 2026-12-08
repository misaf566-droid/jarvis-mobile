import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { LANGUAGES } from "../shared/types";
import { InstallPrompt } from "./components/InstallPrompt";
import { MicIndicator, OfflineBanner, TabBar, Toaster } from "./components/Shell";
import { Button } from "./components/ui";
import { AutomationsPage } from "./pages/Automations";
import { ChatPage } from "./pages/Chat";
import { HomePage } from "./pages/Home";
import { ActivityPage, FilesPage, MemoryPage, MorePage, NotificationsPage, SearchPage } from "./pages/Library";
import { OnboardingPage } from "./pages/Onboarding";
import { SettingsIndex, SettingsSection } from "./pages/settings/Settings";
import { ProjectDetailPage, ProjectsPage, TasksPage } from "./pages/Work";
import { useAssistant } from "./state/assistant";
import { useSession } from "./state/session";
import { voice } from "./voice/engine";
import { prewarmNeural, refreshNeural } from "./voice/neural";

function useVoiceConfig() {
  const profile = useSession((s) => s.profile);
  const caps = useSession((s) => s.capabilities);
  useEffect(() => {
    if (!profile || !caps) return;
    voice.configure({
      lang: LANGUAGES.find((l) => l.id === profile.language)?.bcp47 ?? "ru-RU",
      stt: profile.voice.stt,
      tts: profile.voice.tts,
      serverSttAvailable: caps.stt.available,
      serverTtsAvailable: caps.tts.available,
      serverVoice: profile.voice.serverVoice,
      browserVoice: profile.voice.browserVoice,
      rate: profile.voice.rate,
      pitch: profile.voice.pitch,
      style: profile.voice.style,
    });
  }, [profile, caps]);
  const style = profile?.voice.style;
  useEffect(() => {
    if (!style) return;
    // Find out whether the on-device voice is already on the phone and warm it up.
    void refreshNeural().then(() => prewarmNeural(style));
  }, [style]);
}

function useOnline() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}

/** Opening a notification while the app is running: navigate inside the app. */
function useSwMessages() {
  const nav = useNavigate();
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const onMsg = (e: MessageEvent) => {
      if (e.data?.type === "navigate" && typeof e.data.url === "string" && e.data.url.startsWith("/")) nav(e.data.url);
    };
    navigator.serviceWorker.addEventListener("message", onMsg);
    return () => navigator.serviceWorker.removeEventListener("message", onMsg);
  }, [nav]);
}

export function App() {
  const status = useSession((s) => s.status);
  const error = useSession((s) => s.error);
  const boot = useSession((s) => s.boot);
  const onboarding = useSession((s) => s.profile?.onboarding.status);
  const loc = useLocation();
  const online = useOnline();
  useVoiceConfig();
  useSwMessages();

  useEffect(() => {
    void boot();
  }, [boot]);

  // Stop the microphone when the app goes to the background: no hidden listening.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") {
        useAssistant.getState().stopVoice();
        voice.stopSpeaking();
      }
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, []);

  if (status === "loading")
    return (
      <div className="grid h-dvh place-items-center">
        <Loader2 className="animate-spin text-accent" size={28} />
      </div>
    );
  if (status === "error")
    return (
      <div className="grid h-dvh place-items-center px-8 text-center">
        <div>
          <p className="text-[17px] font-medium text-white">Не удалось подключиться</p>
          <p className="mt-1 text-[14px] text-ink-300">{error}</p>
          <Button className="mt-4" variant="primary" onClick={() => void boot()}>
            Повторить
          </Button>
        </div>
      </div>
    );

  if (onboarding === "pending" && !loc.pathname.startsWith("/onboarding")) return <Navigate to="/onboarding" replace />;

  return (
    <>
      {!online && <OfflineBanner />}
      <MicIndicator />
      <main className="min-h-dvh">
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/chat" element={<ChatPage />} />
          <Route path="/tasks" element={<TasksPage />} />
          <Route path="/projects" element={<ProjectsPage />} />
          <Route path="/projects/:id" element={<ProjectDetailPage />} />
          <Route path="/more" element={<MorePage />} />
          <Route path="/memory" element={<MemoryPage />} />
          <Route path="/automations" element={<AutomationsPage />} />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/files" element={<FilesPage />} />
          <Route path="/notifications" element={<NotificationsPage />} />
          <Route path="/activity" element={<ActivityPage />} />
          <Route path="/settings" element={<SettingsIndex />} />
          <Route path="/settings/:section" element={<SettingsSection />} />
          <Route path="/onboarding" element={<OnboardingPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <TabBar />
      <Toaster />
      {!loc.pathname.startsWith("/onboarding") && <InstallPrompt />}
    </>
  );
}
