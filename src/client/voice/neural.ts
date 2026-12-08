// On-device neural voice: Piper models run in /tts/worker.js. The model is
// downloaded once (with the user's consent: it is tens of megabytes), kept in
// the Cache API and then works offline, free, without any server key.
import { create } from "zustand";

export interface NeuralVoice {
  id: string;
  label: string;
  gender: "female" | "male";
  model: string;
  size: number;
}

type Status = "unsupported" | "checking" | "absent" | "downloading" | "ready" | "error";

interface NeuralState {
  status: Status;
  voices: NeuralVoice[];
  installed: string[]; // voice ids whose files are cached
  chosen: string | null; // the voice picked on this phone
  downloadingId: string | null;
  progress: number; // 0..1 while downloading
  error: string | null;
}

const CACHE = "jarvis-voice-v1";
const RUNTIME = ["/tts/piper_phonemize.wasm", "/tts/piper_phonemize.data"];

export const neuralSupported = () =>
  typeof window !== "undefined" &&
  typeof WebAssembly === "object" &&
  typeof Worker !== "undefined" &&
  typeof BigInt64Array !== "undefined" &&
  "caches" in window;

export const useNeural = create<NeuralState>(() => ({
  status: neuralSupported() ? "checking" : "unsupported",
  voices: [],
  installed: [],
  chosen: readChosen(),
  downloadingId: null,
  progress: 0,
  error: null,
}));

function readChosen(): string | null {
  try {
    return localStorage.getItem("jarvis-neural-voice");
  } catch {
    return null;
  }
}

/** Pick which downloaded voice speaks (kept on this phone, like the model itself). */
export function chooseNeural(id: string) {
  try {
    localStorage.setItem("jarvis-neural-voice", id);
  } catch {
    /* private mode */
  }
  useNeural.setState({ chosen: id });
}

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (b: Blob) => void; reject: (e: Error) => void }>();
let loadWaiter: { resolve: () => void; reject: (e: Error) => void } | null = null;

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker("/tts/worker.js");
  worker.onmessage = (e: MessageEvent) => {
    const m = e.data as { type: string; id?: number; audio?: ArrayBuffer; error?: string; loaded?: number; total?: number; message?: string };
    if (m.type === "progress") {
      const total = m.total || 1;
      useNeural.setState({ progress: Math.min(0.99, (m.loaded ?? 0) / total) });
    } else if (m.type === "ready") {
      loadWaiter?.resolve();
      loadWaiter = null;
    } else if (m.type === "error") {
      loadWaiter?.reject(new Error(m.message || "error"));
      loadWaiter = null;
    } else if (m.type === "audio" && m.id !== undefined) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (!p) return;
      if (m.audio) p.resolve(new Blob([m.audio], { type: "audio/wav" }));
      else p.reject(new Error(m.error || "synthesis failed"));
    }
  };
  worker.onerror = () => {
    for (const p of pending.values()) p.reject(new Error("worker crashed"));
    pending.clear();
    loadWaiter?.reject(new Error("worker crashed"));
    loadWaiter = null;
    worker?.terminate();
    worker = null;
  };
  return worker;
}

async function isCached(v: NeuralVoice): Promise<boolean> {
  const cache = await caches.open(CACHE);
  for (const url of [...RUNTIME, v.model, `${v.model}.json`]) if (!(await cache.match(url))) return false;
  return true;
}

/** Load the list of voices this server offers and which of them are on the phone. */
export async function refreshNeural(): Promise<void> {
  if (!neuralSupported()) return;
  try {
    const res = await fetch("/voices/index.json", { cache: "no-cache" });
    const voices = res.ok ? ((await res.json()) as NeuralVoice[]) : [];
    const installed: string[] = [];
    for (const v of voices) if (await isCached(v)) installed.push(v.id);
    const s = useNeural.getState();
    useNeural.setState({ voices, installed, status: s.status === "downloading" ? s.status : installed.length ? "ready" : "absent" });
  } catch {
    const s = useNeural.getState();
    useNeural.setState({ status: s.installed.length ? "ready" : "absent" });
  }
}

/** The voice picked on this phone, else the one that suits the style (male for the butler). */
export function neuralVoiceFor(style: string, onlyInstalled = true): NeuralVoice | null {
  const { voices, installed, chosen } = useNeural.getState();
  const pool = onlyInstalled ? voices.filter((v) => installed.includes(v.id)) : voices;
  const picked = pool.find((v) => v.id === chosen);
  if (picked) return picked;
  const want = style === "butler" ? "male" : "female";
  return pool.find((v) => v.gender === want) ?? pool[0] ?? null;
}

export function neuralReady(style: string): boolean {
  return neuralVoiceFor(style) !== null;
}

function load(v: NeuralVoice): Promise<void> {
  return new Promise((resolve, reject) => {
    loadWaiter?.reject(new Error("superseded"));
    loadWaiter = { resolve, reject };
    getWorker().postMessage({ type: "load", model: v.model, size: v.size });
  });
}

/** Download a voice (user-initiated) and get it ready to speak. */
export async function installNeural(v: NeuralVoice): Promise<void> {
  const wasReady = useNeural.getState().installed.length > 0;
  useNeural.setState({ status: "downloading", downloadingId: v.id, progress: 0, error: null });
  try {
    await navigator.storage?.persist?.().catch(() => false);
    await load(v);
    const installed = [...new Set([...useNeural.getState().installed, v.id])];
    chooseNeural(v.id);
    useNeural.setState({ status: "ready", installed, progress: 1, downloadingId: null });
  } catch (e) {
    useNeural.setState({ status: wasReady ? "ready" : "error", downloadingId: null, error: e instanceof Error ? e.message : String(e) });
    throw e;
  }
}

export async function removeNeural(): Promise<void> {
  worker?.terminate();
  worker = null;
  await caches.delete(CACHE);
  useNeural.setState({ installed: [], status: "absent", progress: 0, error: null });
}

/** Warm the model up in the background so the first reply is not delayed. */
export function prewarmNeural(style: string) {
  const v = neuralVoiceFor(style);
  if (v) void load(v).catch(() => {});
}

export function synthNeural(text: string, style: string, rate: number): Promise<Blob> {
  const v = neuralVoiceFor(style);
  if (!v) return Promise.reject(new Error("no neural voice installed"));
  const id = ++seq;
  // Piper length_scale > 1 is slower speech; the velvet style is a touch unhurried.
  const lengthScale = (style === "velvet" ? 1.06 : 1) / Math.max(0.5, Math.min(2, rate || 1));
  return new Promise<Blob>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getWorker().postMessage({ type: "synth", id, text, model: v.model, lengthScale });
  });
}

export function cancelNeural() {
  for (const p of pending.values()) p.reject(new Error("cancelled"));
  pending.clear();
}
