// Client voice engine: speech recognition and speech synthesis with pluggable
// backends. Browser backends (Web Speech API) work without any server keys;
// server backends (/api/voice/stt, /api/voice/tts) use the configured provider.
//
// The microphone is only ever active while the UI shows the listening state.
// There is no background or wake-word listening: browsers do not allow it for
// web apps once the screen is locked or the app is in the background.
import { ApiError, postBinary } from "../lib/api";
import { neuralReady, synthNeural } from "./neural";
import { SentenceChunker } from "./text";

export interface VoiceConfig {
  lang: string; // BCP-47, e.g. ru-RU
  stt: "auto" | "server" | "browser";
  tts: "auto" | "server" | "neural" | "browser" | "off";
  serverSttAvailable: boolean;
  serverTtsAvailable: boolean;
  serverVoice: string | null;
  browserVoice: string | null;
  rate: number;
  pitch: number;
  style: "velvet" | "butler" | "neutral";
}

export interface ListenOptions {
  onPartial?: (text: string) => void;
  onSpeechStart?: () => void;
  /** Give up if nothing is said for this long (ms). */
  noSpeechTimeout?: number;
}

export class VoiceError extends Error {
  constructor(public code: "unsupported" | "denied" | "no_device" | "network" | "failed", message: string) {
    super(message);
  }
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  onspeechstart: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

function recognitionCtor(): SpeechRecognitionCtor | null {
  const w = window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function pickRecorderMime(): string {
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus", "audio/aac"];
  if (typeof MediaRecorder === "undefined") return "";
  return candidates.find((c) => MediaRecorder.isTypeSupported?.(c)) ?? "";
}

export const browserSttSupported = () => !!recognitionCtor();
export const serverSttSupported = () => typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
export const browserTtsSupported = () => typeof window !== "undefined" && "speechSynthesis" in window;

export function browserVoices(lang?: string): SpeechSynthesisVoice[] {
  if (!browserTtsSupported()) return [];
  const all = window.speechSynthesis.getVoices();
  if (!lang) return all;
  const base = lang.slice(0, 2).toLowerCase();
  return all.filter((v) => v.lang.toLowerCase().startsWith(base));
}

const FEMALE = /milena|katya|alena|alyona|anna|irina|elena|svetlana|daria|tatyana|female|женск|google русский|samantha|victoria|karen|serena|moira|tessa|zira|aria|jenny/i;
const MALE = /yuri|maxim|pavel|dmitri|male|мужск|daniel|alex\b|fred|arthur|oliver|guy|david|mark/i;

/** The user's chosen phone voice, else the best one for the language and voice style. */
export function pickBrowserVoice(cfg: Pick<VoiceConfig, "lang" | "browserVoice" | "style">): SpeechSynthesisVoice | null {
  const voices = browserVoices();
  const chosen = voices.find((x) => x.voiceURI === cfg.browserVoice || x.name === cfg.browserVoice);
  if (chosen) return chosen;
  const sameLang = browserVoices(cfg.lang);
  if (!sameLang.length) return null;
  const quality = (x: SpeechSynthesisVoice) => (/premium|enhanced|natural|neural|siri/i.test(x.name) ? 2 : 0) + (x.localService ? 0 : 1);
  const want = cfg.style === "velvet" ? FEMALE : cfg.style === "butler" ? MALE : null;
  const ranked = [...sameLang].sort((a, b) => (want ? Number(want.test(b.name)) - Number(want.test(a.name)) : 0) * 10 + quality(b) - quality(a));
  return ranked[0] ?? null;
}

/** A queue that speaks chunks in order and can be cancelled at any moment. */
export interface Speaker {
  push(delta: string): void;
  end(): void;
  cancel(): void;
  readonly done: Promise<void>;
  readonly active: boolean;
}

export class VoiceEngine {
  cfg: VoiceConfig = {
    lang: "ru-RU",
    stt: "auto",
    tts: "auto",
    serverSttAvailable: false,
    serverTtsAvailable: false,
    serverVoice: null,
    browserVoice: null,
    rate: 1,
    pitch: 1,
    style: "velvet",
  };

  /** 0..1 input level while listening, or synthetic envelope while speaking. */
  level = 0;
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private keepMic = false;
  private audio: HTMLAudioElement | null = null;
  private stopListen: ((cancel: boolean) => void) | null = null;
  private speakers = new Set<Speaker>();
  private serverTtsBroken = false;

  configure(cfg: Partial<VoiceConfig>) {
    this.cfg = { ...this.cfg, ...cfg };
  }

  // ---- capability resolution ------------------------------------------------
  sttBackend(): "server" | "browser" | null {
    const { stt, serverSttAvailable } = this.cfg;
    const server = serverSttAvailable && serverSttSupported();
    const browser = browserSttSupported();
    if (stt === "server") return server ? "server" : browser ? "browser" : null;
    if (stt === "browser") return browser ? "browser" : server ? "server" : null;
    return server ? "server" : browser ? "browser" : null;
  }

  ttsBackend(): "server" | "neural" | "browser" | null {
    const { tts, serverTtsAvailable, style } = this.cfg;
    if (tts === "off") return null;
    const server = serverTtsAvailable && !this.serverTtsBroken;
    const neural = neuralReady(style);
    const browser = browserTtsSupported();
    if (tts === "server") return server ? "server" : neural ? "neural" : browser ? "browser" : null;
    if (tts === "neural") return neural ? "neural" : browser ? "browser" : server ? "server" : null;
    if (tts === "browser") return browser ? "browser" : neural ? "neural" : server ? "server" : null;
    return server ? "server" : neural ? "neural" : browser ? "browser" : null;
  }

  canListen() {
    return this.sttBackend() !== null;
  }

  /**
   * Must be called from a user gesture (tap). iOS only lets audio play and the
   * AudioContext start inside a gesture; after that the same element keeps working.
   */
  unlock() {
    try {
      if (!this.ctx) {
        const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AC) this.ctx = new AC();
      }
      void this.ctx?.resume();
    } catch {
      /* ignore */
    }
    if (!this.audio) {
      this.audio = new Audio();
      this.audio.setAttribute("playsinline", "");
      this.audio.preload = "auto";
      // A tiny silent WAV played inside the gesture "blesses" the element on iOS.
      this.audio.src = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";
      void this.audio.play().catch(() => {});
    }
    if (browserTtsSupported() && !this.audioUnlockedTts) {
      this.audioUnlockedTts = true;
      try {
        const u = new SpeechSynthesisUtterance(" ");
        u.volume = 0;
        window.speechSynthesis.speak(u);
      } catch {
        /* ignore */
      }
    }
  }
  private audioUnlockedTts = false;

  // ---- listening ---------------------------------------------------------------
  get listening() {
    return this.stopListen !== null;
  }

  /** Finish the current utterance now and transcribe what was captured. */
  finishListening() {
    this.stopListen?.(false);
  }

  /** Abort listening and discard audio. */
  cancelListening() {
    this.stopListen?.(true);
  }

  /** Keep the microphone stream open between turns (conversation mode). */
  holdMic(on: boolean) {
    this.keepMic = on;
    if (!on) this.releaseMic();
  }

  releaseMic() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }

  async listen(opts: ListenOptions = {}): Promise<string> {
    if (this.listening) this.cancelListening();
    this.stopSpeaking();
    const backend = this.sttBackend();
    if (!backend) throw new VoiceError("unsupported", "Распознавание речи недоступно в этом браузере. Используйте текстовый ввод.");
    return backend === "browser" ? this.listenBrowser(opts) : this.listenServer(opts);
  }

  private listenBrowser(opts: ListenOptions): Promise<string> {
    const Ctor = recognitionCtor()!;
    return new Promise((resolve, reject) => {
      const rec = new Ctor();
      rec.lang = this.cfg.lang;
      // Continuous mode + our own pause detection: in non-continuous mode iOS
      // stops at the first short pause and cuts the phrase in half.
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      let finalText = "";
      let interim = "";
      let cancelled = false;
      let errored: VoiceError | null = null;
      let levelTimer = 0;
      let heard = false;
      const noSpeech = window.setTimeout(() => {
        if (!heard) rec.stop();
      }, opts.noSpeechTimeout ?? 9000);
      // Recognition gives no audio level; animate a gentle envelope instead.
      levelTimer = window.setInterval(() => {
        this.level = heard ? 0.25 + Math.random() * 0.35 : 0.08 + Math.random() * 0.05;
      }, 90);
      rec.onspeechstart = () => {
        heard = true;
        opts.onSpeechStart?.();
      };
      let pause = 0;
      const PAUSE_MS = 1700;
      const cap = window.setTimeout(() => {
        try {
          rec.stop();
        } catch {
          /* already stopped */
        }
      }, 45_000);
      rec.onresult = (e) => {
        heard = true;
        // Rebuild from all results every time: Safari repeats earlier results
        // with resultIndex 0, and appending them duplicated words.
        let fin = "";
        let mid = "";
        for (let i = 0; i < e.results.length; i++) {
          const r = e.results[i];
          const t = r[0]?.transcript ?? "";
          if (r.isFinal) fin += (fin && !fin.endsWith(" ") && !t.startsWith(" ") ? " " : "") + t;
          else mid += (mid && !t.startsWith(" ") ? " " : "") + t;
        }
        finalText = fin;
        interim = mid;
        opts.onPartial?.(`${finalText} ${interim}`.replace(/\s+/g, " ").trim());
        // The person paused long enough: the phrase is complete.
        window.clearTimeout(pause);
        pause = window.setTimeout(() => {
          try {
            rec.stop();
          } catch {
            /* already stopped */
          }
        }, PAUSE_MS);
      };
      rec.onerror = (e) => {
        if (e.error === "no-speech" || e.error === "aborted") return;
        if (e.error === "not-allowed" || e.error === "service-not-allowed") errored = new VoiceError("denied", "Нет доступа к микрофону. Разрешите его в настройках браузера.");
        else if (e.error === "audio-capture") errored = new VoiceError("no_device", "Микрофон не найден.");
        else if (e.error === "network") errored = new VoiceError("network", "Распознавание речи требует интернет-соединения.");
        else errored = new VoiceError("failed", "Не удалось распознать речь.");
      };
      rec.onend = () => {
        window.clearTimeout(noSpeech);
        window.clearTimeout(pause);
        window.clearTimeout(cap);
        window.clearInterval(levelTimer);
        this.level = 0;
        this.stopListen = null;
        if (errored) return reject(errored);
        resolve(cancelled ? "" : `${finalText} ${interim}`.replace(/\s+/g, " ").trim());
      };
      this.stopListen = (cancel) => {
        cancelled = cancel;
        try {
          if (cancel) rec.abort();
          else rec.stop();
        } catch {
          /* already stopped */
        }
      };
      try {
        rec.start();
      } catch {
        this.stopListen = null;
        window.clearInterval(levelTimer);
        reject(new VoiceError("failed", "Не удалось включить распознавание речи."));
      }
    });
  }

  private async getMic(): Promise<MediaStream> {
    if (this.stream && this.stream.getAudioTracks().some((t) => t.readyState === "live")) return this.stream;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
      return this.stream;
    } catch (e) {
      const name = (e as DOMException).name;
      if (name === "NotAllowedError" || name === "SecurityError") throw new VoiceError("denied", "Нет доступа к микрофону. Разрешите его в настройках браузера.");
      if (name === "NotFoundError") throw new VoiceError("no_device", "Микрофон не найден.");
      throw new VoiceError("failed", "Не удалось включить микрофон.");
    }
  }

  /** Record with MediaRecorder, detect end of speech by volume, then transcribe on the server. */
  private async listenServer(opts: ListenOptions): Promise<string> {
    const stream = await this.getMic();
    const mime = pickRecorderMime();
    const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);

    let analyser: AnalyserNode | null = null;
    let source: MediaStreamAudioSourceNode | null = null;
    if (this.ctx) {
      try {
        if (this.ctx.state === "suspended") await this.ctx.resume();
        source = this.ctx.createMediaStreamSource(stream);
        analyser = this.ctx.createAnalyser();
        analyser.fftSize = 1024;
        source.connect(analyser);
      } catch {
        analyser = null;
      }
    }

    const started = performance.now();
    const maxMs = 45_000;
    const noSpeechMs = opts.noSpeechTimeout ?? 8000;
    const silenceMs = 1300;
    let speechAt = 0;
    let lastLoud = 0;
    let noise = 0.012;
    let cancelled = false;
    let raf = 0;
    const data = analyser ? new Float32Array(analyser.fftSize) : null;

    const finished = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });
    const stop = (cancel: boolean) => {
      cancelled = cancel;
      cancelAnimationFrame(raf);
      if (recorder.state !== "inactive") recorder.stop();
    };
    this.stopListen = stop;
    recorder.start(250);

    const loop = () => {
      const now = performance.now();
      if (analyser && data) {
        analyser.getFloatTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
        const rms = Math.sqrt(sum / data.length);
        if (now - started < 350) noise = noise * 0.7 + rms * 0.3; // calibrate on ambient noise
        const threshold = Math.max(0.02, noise * 2.6);
        this.level = Math.min(1, rms / (threshold * 4));
        if (rms > threshold) {
          if (!speechAt) {
            speechAt = now;
            opts.onSpeechStart?.();
          }
          lastLoud = now;
        }
        if (speechAt && now - lastLoud > silenceMs) return stop(false);
        if (!speechAt && now - started > noSpeechMs) return stop(true);
      } else {
        this.level = 0.2 + Math.random() * 0.2;
        speechAt ||= now;
      }
      if (now - started > maxMs) return stop(false);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    await finished;
    this.stopListen = null;
    this.level = 0;
    try {
      source?.disconnect();
    } catch {
      /* ignore */
    }
    if (!this.keepMic) this.releaseMic();
    if (cancelled || !speechAt) return "";
    const blob = new Blob(chunks, { type: (recorder.mimeType || mime || "audio/webm").split(";")[0] });
    if (blob.size < 1200) return "";
    opts.onPartial?.("…");
    try {
      const res = await postBinary("/api/voice/stt", blob);
      const { text } = (await res.json()) as { text: string };
      return (text ?? "").trim();
    } catch (e) {
      if (e instanceof ApiError && e.status === 501) {
        this.cfg.serverSttAvailable = false;
      }
      throw new VoiceError("network", e instanceof ApiError ? e.message : "Не удалось распознать речь.");
    }
  }

  // ---- speaking ----------------------------------------------------------------
  get speaking() {
    for (const s of this.speakers) if (s.active) return true;
    return false;
  }

  stopSpeaking() {
    for (const s of [...this.speakers]) s.cancel();
    if (browserTtsSupported()) window.speechSynthesis.cancel();
    if (this.audio) {
      this.audio.pause();
      this.audio.removeAttribute("src");
    }
    this.level = 0;
  }

  async speak(text: string): Promise<void> {
    const sp = this.createSpeaker();
    sp.push(text);
    sp.end();
    return sp.done;
  }

  createSpeaker(onStart?: () => void): Speaker {
    const backend = this.ttsBackend();
    const queue: string[] = [];
    let ended = false;
    let cancelled = false;
    let running = false;
    let started = false;
    let resolveDone!: () => void;
    const done = new Promise<void>((r) => (resolveDone = r));
    const engine = this;
    const controllers = new Set<AbortController>();
    const prefetched = new Map<string, Promise<string | null>>();

    const fetchAudio = (text: string): Promise<string | null> => {
      let p = prefetched.get(text);
      if (!p) {
        const ac = new AbortController();
        controllers.add(ac);
        p = (async () => {
          if (engine.ttsBackend() === "neural") {
            try {
              const blob = await synthNeural(text, engine.cfg.style, engine.cfg.rate);
              return cancelled ? null : URL.createObjectURL(blob);
            } catch {
              return null;
            }
          }
          try {
            const res = await fetch("/api/voice/tts", {
              method: "POST",
              credentials: "same-origin",
              signal: ac.signal,
              headers: { "content-type": "application/json", "x-requested-with": "jarvis" },
              body: JSON.stringify({ text, voice: engine.cfg.serverVoice, speed: engine.cfg.rate }),
            });
            if (!res.ok) {
              // 501 = not configured on the server: stop trying for this session.
              if (res.status === 501) engine.serverTtsBroken = true;
              return null;
            }
            return URL.createObjectURL(await res.blob());
          } catch {
            return null;
          } finally {
            controllers.delete(ac);
          }
        })();
        prefetched.set(text, p);
      }
      return p;
    };

    const playUrl = (url: string) =>
      new Promise<void>((resolve) => {
        const a = engine.audio ?? (engine.audio = new Audio());
        let envelope = 0;
        const cleanup = () => {
          window.clearInterval(envelope);
          engine.level = 0;
          a.onended = a.onerror = a.onpause = null;
          URL.revokeObjectURL(url);
          resolve();
        };
        a.onended = cleanup;
        a.onerror = cleanup;
        a.onpause = () => {
          if (cancelled || !a.ended) cleanup();
        };
        a.src = url;
        a.playbackRate = 1;
        envelope = window.setInterval(() => {
          engine.level = 0.35 + Math.abs(Math.sin(performance.now() / 120)) * 0.35 + Math.random() * 0.2;
        }, 60);
        a.play().catch(cleanup);
      });

    const speakBrowser = (text: string) =>
      new Promise<void>((resolve) => {
        const u = new SpeechSynthesisUtterance(text);
        u.lang = this.cfg.lang;
        u.rate = this.cfg.rate;
        u.pitch = this.cfg.pitch;
        const v = pickBrowserVoice(this.cfg);
        if (v) u.voice = v;
        let envelope = 0;
        const finish = () => {
          window.clearInterval(envelope);
          engine.level = 0;
          resolve();
        };
        u.onstart = () => {
          envelope = window.setInterval(() => {
            engine.level = 0.3 + Math.abs(Math.sin(performance.now() / 110)) * 0.4 + Math.random() * 0.15;
          }, 60);
        };
        u.onend = finish;
        u.onerror = finish;
        window.speechSynthesis.speak(u);
        // Safety net: some engines never fire onend.
        window.setTimeout(finish, Math.max(6000, text.length * 140));
      });

    const run = async () => {
      if (running) return;
      running = true;
      while (!cancelled) {
        const next = queue.shift();
        if (next === undefined) {
          if (ended) break;
          await new Promise((r) => setTimeout(r, 40));
          continue;
        }
        if (!started) {
          started = true;
          onStart?.();
        }
        const mode = engine.ttsBackend();
        if (mode === "server" || mode === "neural") {
          // Prefetch the following chunk while this one plays.
          if (queue[0]) void fetchAudio(queue[0]);
          const url = await fetchAudio(next);
          if (cancelled) break;
          if (url) await playUrl(url);
          else if (browserTtsSupported()) await speakBrowser(next);
        } else if (mode === "browser") {
          await speakBrowser(next);
        }
      }
      running = false;
      engine.level = 0;
      sp.active = false;
      engine.speakers.delete(sp);
      for (const p of prefetched.values()) void p.then((u) => u && URL.revokeObjectURL(u));
      resolveDone();
    };

    const chunker = new SentenceChunker((t) => {
      if (cancelled) return;
      queue.push(t);
      void run();
    });

    const sp: Speaker & { active: boolean } = {
      active: backend !== null,
      done,
      push(delta) {
        if (!backend || cancelled) return;
        chunker.push(delta);
      },
      end() {
        ended = true;
        if (!backend) {
          sp.active = false;
          resolveDone();
          return;
        }
        chunker.end();
        void run();
      },
      cancel() {
        if (cancelled) return;
        cancelled = true;
        ended = true;
        queue.length = 0;
        controllers.forEach((c) => c.abort());
        if (browserTtsSupported()) window.speechSynthesis.cancel();
        if (engine.audio && !engine.audio.paused) engine.audio.pause();
        sp.active = false;
        engine.speakers.delete(sp);
        engine.level = 0;
        resolveDone();
      },
    };
    if (backend) this.speakers.add(sp);
    return sp;
  }
}

export const voice = new VoiceEngine();
