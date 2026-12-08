// The conversation engine on the client: sends messages, renders the stream,
// drives the sphere state, speaks replies and runs the voice loop.
import { create } from "zustand";
import type { AssistantState, ChatMessage, ClientAction, MessageMeta, PendingConfirmation, StoredFile, ToolEvent } from "../../shared/types";
import { ApiError, get, post, streamChat } from "../lib/api";
import { runAction, type ActionOutcome } from "../lib/actions";
import { haptic, platform } from "../lib/platform";
import { invalidate } from "../lib/query";
import { voice, VoiceError, type Speaker } from "../voice/engine";
import { useSession } from "./session";
import { toast } from "./toast";

export interface Draft {
  id: string;
  text: string;
  meta: MessageMeta;
}

export interface Attachment {
  id: string;
  name: string;
  kind: StoredFile["kind"];
}

interface AssistantStore {
  state: AssistantState;
  conversationId: string | null;
  messages: ChatMessage[];
  draft: Draft | null;
  busy: boolean;
  loadingConversation: boolean;
  transcript: string;
  micOn: boolean;
  conversationMode: boolean;
  lastReply: string;
  actionOutcomes: Record<string, ActionOutcome>;
  send(text: string, opts?: { voice?: boolean; attachments?: Attachment[] }): Promise<void>;
  stop(): void;
  openConversation(id: string | null): Promise<void>;
  startVoice(): Promise<void>;
  stopVoice(): void;
  interrupt(): void;
  speakText(text: string): void;
  confirm(c: PendingConfirmation, decision: "confirm" | "cancel", messageId: string): Promise<void>;
  setActionOutcome(key: string, o: ActionOutcome): void;
}

let abort: AbortController | null = null;
let speaker: Speaker | null = null;
let settleTimer = 0;
let voiceLoopId = 0;

const EXIT_WORDS = /^(стоп|хватит|отбой|выход|пока|всё,? спасибо|все,? спасибо|закончим|выключись|stop|bye|that'?s all)[.!]?$/i;

function setState(s: AssistantState, settleMs = 0) {
  window.clearTimeout(settleTimer);
  useAssistant.setState({ state: s });
  if (settleMs) {
    settleTimer = window.setTimeout(() => {
      const st = useAssistant.getState();
      if (!st.busy && !st.micOn && !voice.speaking) useAssistant.setState({ state: "idle" });
    }, settleMs);
  }
}

function patchDraftMeta(fn: (m: MessageMeta) => MessageMeta) {
  const d = useAssistant.getState().draft;
  if (d) useAssistant.setState({ draft: { ...d, meta: fn(d.meta) } });
}

function upsertTool(list: ToolEvent[] = [], t: ToolEvent): ToolEvent[] {
  const i = list.findIndex((x) => x.id === t.id);
  if (i < 0) return [...list, t];
  const copy = [...list];
  copy[i] = { ...copy[i], ...t };
  return copy;
}

function shouldSpeak(isVoice: boolean): boolean {
  const p = useSession.getState().profile;
  if (!p || p.voice.tts === "off") return false;
  return isVoice && p.voice.autoSpeak && voice.ttsBackend() !== null;
}

async function handleAction(action: ClientAction, key: string) {
  if (action.type === "share") return;
  const outcome = await runAction(action);
  useAssistant.getState().setActionOutcome(key, outcome);
}

export const useAssistant = create<AssistantStore>((set, getState) => ({
  state: "idle",
  conversationId: null,
  messages: [],
  draft: null,
  busy: false,
  loadingConversation: false,
  transcript: "",
  micOn: false,
  conversationMode: false,
  lastReply: "",
  actionOutcomes: {},

  setActionOutcome(key, o) {
    set({ actionOutcomes: { ...getState().actionOutcomes, [key]: o } });
  },

  async send(text, opts = {}) {
    const clean = text.trim();
    const attachments = opts.attachments ?? [];
    if (!clean && !attachments.length) return;
    if (getState().busy) getState().stop();
    speaker?.cancel();

    const localId = `local_${Date.now()}`;
    const userMsg: ChatMessage = {
      id: localId,
      conversationId: getState().conversationId ?? "",
      role: "user",
      text: clean,
      meta: { attachments: attachments.length ? attachments : undefined, voice: opts.voice || undefined },
      createdAt: new Date().toISOString(),
    };
    set({ messages: [...getState().messages, userMsg], draft: { id: `draft_${Date.now()}`, text: "", meta: { tools: [] } }, busy: true, transcript: "" });
    setState("thinking");
    haptic("light");

    const speak = shouldSpeak(!!opts.voice);
    speaker = speak
      ? voice.createSpeaker(() => {
          if (getState().state !== "error") setState("speaking");
        })
      : null;
    const mySpeaker = speaker;

    abort = new AbortController();
    let finalMessage: ChatMessage | null = null;
    let failed = false;
    try {
      for await (const ev of streamChat(
        { conversationId: getState().conversationId, text: clean, fileIds: attachments.map((a) => a.id), voice: !!opts.voice, platform },
        abort.signal,
      )) {
        switch (ev.type) {
          case "meta": {
            set({
              conversationId: ev.conversationId,
              messages: getState().messages.map((m) => (m.id === localId ? { ...m, id: ev.userMessageId, conversationId: ev.conversationId } : m)),
            });
            const d = getState().draft;
            if (d) set({ draft: { ...d, id: ev.assistantMessageId, meta: { ...d.meta, mode: ev.mode } } });
            break;
          }
          case "state":
            setState(ev.state);
            break;
          case "text": {
            const d = getState().draft;
            if (d) set({ draft: { ...d, text: d.text + ev.delta } });
            mySpeaker?.push(ev.delta);
            if (getState().state === "executing" || getState().state === "thinking") {
              if (!mySpeaker?.active) setState("thinking");
            }
            break;
          }
          case "tool":
            patchDraftMeta((m) => ({ ...m, tools: upsertTool(m.tools, ev.tool) }));
            if (ev.tool.status === "running") setState("executing");
            break;
          case "action": {
            const d = getState().draft;
            const idx = d?.meta.actions?.length ?? 0;
            patchDraftMeta((m) => ({ ...m, actions: [...(m.actions ?? []), ev.action] }));
            if (d) void handleAction(ev.action, `${d.id}:${idx}`);
            break;
          }
          case "confirm":
            patchDraftMeta((m) => ({ ...m, confirmations: [...(m.confirmations ?? []).filter((c) => c.id !== ev.confirmation.id), ev.confirmation] }));
            haptic("medium");
            break;
          case "sources":
            patchDraftMeta((m) => ({ ...m, sources: [...(m.sources ?? []), ...ev.sources.filter((s) => !(m.sources ?? []).some((x) => x.url === s.url))] }));
            break;
          case "profile":
            useSession.getState().setProfile(ev.profile);
            break;
          case "invalidate":
            invalidate(ev.keys);
            break;
          case "error":
            failed = true;
            patchDraftMeta((m) => ({ ...m, error: ev.message }));
            break;
          case "done":
            finalMessage = ev.message;
            break;
        }
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") {
        failed = true;
        const msg = e instanceof ApiError ? e.message : "Связь с сервером прервалась.";
        patchDraftMeta((m) => ({ ...m, error: msg }));
      }
    }

    const d = getState().draft;
    const msg: ChatMessage | null =
      finalMessage ??
      (d && (d.text || d.meta.error || d.meta.tools?.length)
        ? { id: d.id, conversationId: getState().conversationId ?? "", role: "assistant", text: d.text, meta: d.meta, createdAt: new Date().toISOString() }
        : null);
    // Keep client-side state (e.g. error) when the server message lacks it.
    if (msg && finalMessage && d?.meta.error && !msg.meta.error) msg.meta = { ...msg.meta, error: d.meta.error };
    set({ messages: msg ? [...getState().messages, msg] : getState().messages, draft: null, busy: false, lastReply: msg?.text ?? "" });
    abort = null;
    invalidate(["conversations"]);

    if (failed || msg?.meta.error) {
      haptic("error");
      setState("error", 2600);
    } else if (msg?.meta.tools?.some((t) => t.status === "success")) {
      haptic("success");
      if (!mySpeaker?.active) setState("success", 1400);
    }
    mySpeaker?.end();
    if (mySpeaker) {
      await mySpeaker.done;
      if (speaker === mySpeaker) speaker = null;
    }
    if (getState().state === "speaking" || getState().state === "thinking" || getState().state === "executing") setState("idle");
  },

  stop() {
    abort?.abort();
    abort = null;
    speaker?.cancel();
    voice.stopSpeaking();
  },

  async openConversation(id) {
    getState().stop();
    if (!id) {
      set({ conversationId: null, messages: [], draft: null, busy: false, lastReply: "" });
      return;
    }
    if (id === getState().conversationId && getState().messages.length) return;
    set({ loadingConversation: true, conversationId: id, messages: [] });
    try {
      const r = await get<{ messages: ChatMessage[] }>(`/api/conversations/${encodeURIComponent(id)}/messages`);
      set({ messages: r.messages, loadingConversation: false });
    } catch (e) {
      set({ loadingConversation: false, conversationId: null });
      toast((e as Error).message, "error");
    }
  },

  async startVoice() {
    const profile = useSession.getState().profile;
    if (!voice.canListen()) {
      toast("Голосовой ввод недоступен в этом браузере. Напишите текстом.", "error");
      return;
    }
    getState().stop();
    const loop = ++voiceLoopId;
    const continuous = !!profile?.voice.continuous;
    set({ conversationMode: continuous });
    voice.holdMic(continuous);
    let misses = 0;
    try {
      while (loop === voiceLoopId) {
        set({ micOn: true, transcript: "" });
        setState("listening");
        haptic("light");
        let text = "";
        try {
          text = await voice.listen({ onPartial: (t) => set({ transcript: t }) });
        } finally {
          set({ micOn: false });
        }
        if (loop !== voiceLoopId) break;
        if (!text) {
          misses++;
          setState("idle");
          if (!continuous || misses >= 2) break;
          continue;
        }
        misses = 0;
        if (continuous && EXIT_WORDS.test(text.trim())) break;
        set({ transcript: text });
        await getState().send(text, { voice: true });
        if (!continuous || loop !== voiceLoopId) break;
        // Brief pause so the tail of our own speech isn't picked up.
        await new Promise((r) => setTimeout(r, 350));
      }
    } catch (e) {
      const msg = e instanceof VoiceError ? e.message : "Ошибка микрофона";
      toast(msg, "error");
      setState("error", 2400);
    } finally {
      if (loop === voiceLoopId) {
        voice.holdMic(false);
        set({ conversationMode: false, micOn: false, transcript: "" });
        if (getState().state === "listening") setState("idle");
      }
    }
  },

  stopVoice() {
    voiceLoopId++;
    voice.cancelListening();
    voice.holdMic(false);
    set({ conversationMode: false, micOn: false, transcript: "" });
    if (getState().state === "listening") setState("idle");
  },

  /** Tap on the sphere while it talks: stop speaking (and listen again in conversation mode). */
  interrupt() {
    speaker?.cancel();
    voice.stopSpeaking();
    if (getState().micOn) voice.finishListening();
  },

  speakText(text) {
    speaker?.cancel();
    const sp = voice.createSpeaker(() => setState("speaking"));
    speaker = sp;
    sp.push(text);
    sp.end();
    void sp.done.then(() => {
      if (speaker === sp) speaker = null;
      if (getState().state === "speaking") setState("idle");
    });
    if (!sp.active) toast("Озвучивание недоступно: включите голос в настройках.", "error");
  },

  async confirm(c, decision, messageId) {
    const markStatus = (status: PendingConfirmation["status"], resultSummary?: string) =>
      set({
        messages: getState().messages.map((m) =>
          m.id === messageId ? { ...m, meta: { ...m.meta, confirmations: m.meta.confirmations?.map((x) => (x.id === c.id ? { ...x, status, resultSummary } : x)) } } : m,
        ),
      });
    setState("executing");
    try {
      const r = await post<{ ok: boolean; summary: string; message: ChatMessage | null; invalidate: string[]; actions: ClientAction[] }>(`/api/confirmations/${encodeURIComponent(c.id)}`, { decision, platform });
      markStatus(decision === "cancel" ? "cancelled" : r.ok ? "confirmed" : "failed", r.summary);
      if (r.message) set({ messages: [...getState().messages, r.message], lastReply: r.message.text });
      invalidate(r.invalidate);
      if (r.ok && decision === "confirm") {
        haptic("success");
        setState("success", 1400);
      } else setState(r.ok ? "idle" : "error", r.ok ? 0 : 2400);
      for (const a of r.actions) void runAction(a);
    } catch (e) {
      const msg = (e as Error).message;
      if (e instanceof ApiError && e.status === 409) markStatus("expired", msg);
      toast(msg, "error");
      setState("error", 2400);
    }
  },
}));
