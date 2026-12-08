/* On-device neural speech (Piper voices on ONNX Runtime Web).
 * Runs in a dedicated worker so synthesis never blocks the UI.
 * Every file is fetched once and kept in the Cache API, so later sessions
 * work offline and without downloading anything again. */
/* global ort, createPiperPhonemize */
importScripts("/tts/ort.wasm.min.js", "/tts/piper_phonemize.js");

const CACHE = "jarvis-voice-v1";
ort.env.wasm.numThreads = 1;
ort.env.wasm.proxy = false;
ort.env.wasm.wasmPaths = "/tts/";

let phonemizeWasm = null;
let phonemizeData = null;
let session = null;
let config = null;
let loadedModel = null;
let loading = null;
let chain = Promise.resolve();

async function fetchCached(url, onProgress) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(url);
  if (hit) return hit.arrayBuffer();
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`download failed: ${res.status}`);
  const total = Number(res.headers.get("content-length") || 0);
  let buf;
  if (res.body && onProgress) {
    const reader = res.body.getReader();
    const parts = [];
    let loaded = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      loaded += value.length;
      onProgress(loaded, total);
    }
    buf = await new Blob(parts).arrayBuffer();
  } else {
    buf = await res.arrayBuffer();
  }
  await cache.put(url, new Response(buf, { headers: { "content-type": "application/octet-stream" } }));
  return buf;
}

async function load(model, sizeHint) {
  if (loadedModel === model && session) return;
  if (loading) return loading;
  loading = (async () => {
    const files = ["/tts/piper_phonemize.wasm", "/tts/piper_phonemize.data", `${model}.json`, model];
    const progress = new Map();
    const report = () => {
      let loaded = 0;
      for (const v of progress.values()) loaded += v;
      postMessage({ type: "progress", loaded, total: sizeHint || 0 });
    };
    const track = (f) => (l) => {
      progress.set(f, l);
      report();
    };
    const [wasm, data, json, onnx] = await Promise.all(files.map((f) => fetchCached(f, track(f))));
    // ONNX Runtime fetches its own .wasm; download it here first (with progress)
    // so the service worker keeps a copy for offline use.
    await warmRuntime(track("/tts/ort-wasm-simd.wasm"));
    phonemizeWasm = wasm;
    phonemizeData = data;
    config = JSON.parse(new TextDecoder().decode(json));
    session = await ort.InferenceSession.create(onnx, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
    loadedModel = model;
  })();
  try {
    await loading;
  } finally {
    loading = null;
  }
}

async function warmRuntime(onProgress) {
  try {
    const res = await fetch("/tts/ort-wasm-simd.wasm");
    if (!res.body) return;
    const reader = res.body.getReader();
    let loaded = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      loaded += value.length;
      onProgress(loaded);
    }
  } catch {
    /* ONNX Runtime will fetch it itself */
  }
}

function phonemize(text) {
  return new Promise((resolve, reject) => {
    let settled = false;
    createPiperPhonemize({
      wasmBinary: phonemizeWasm,
      getPreloadedPackage: () => phonemizeData,
      locateFile: (f) => `/tts/${f}`,
      print: (line) => {
        if (settled) return;
        try {
          settled = true;
          resolve(JSON.parse(line).phoneme_ids);
        } catch (e) {
          reject(e);
        }
      },
      printErr: () => {},
    })
      .then((m) => {
        m.callMain(["-l", config.espeak.voice, "--input", JSON.stringify([{ text }]), "--espeak_data", "/espeak-ng-data"]);
        if (!settled) reject(new Error("phonemizer returned nothing"));
      })
      .catch((e) => {
        if (!settled) reject(e);
      });
  });
}

function wav(samples, rate) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o, s) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, "RIFF");
  v.setUint32(4, 36 + samples.length * 2, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, samples.length * 2, true);
  let peak = 0;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  const gain = peak > 0 ? Math.min(4, 0.92 / peak) : 1;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] * gain));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buf;
}

async function synth(text, lengthScale) {
  const ids = await phonemize(text);
  const inf = config.inference || {};
  const feeds = {
    input: new ort.Tensor("int64", BigInt64Array.from(ids, BigInt), [1, ids.length]),
    input_lengths: new ort.Tensor("int64", BigInt64Array.from([BigInt(ids.length)]), [1]),
    scales: new ort.Tensor("float32", Float32Array.from([inf.noise_scale ?? 0.667, (inf.length_scale ?? 1) * lengthScale, inf.noise_w ?? 0.8]), [3]),
  };
  if (config.num_speakers > 1) feeds.sid = new ort.Tensor("int64", BigInt64Array.from([0n]), [1]);
  const out = await session.run(feeds);
  return wav(out.output.data, config.audio.sample_rate);
}

self.onmessage = (e) => {
  const msg = e.data || {};
  if (msg.type === "load") {
    load(msg.model, msg.size)
      .then(() => postMessage({ type: "ready", model: msg.model }))
      .catch((err) => postMessage({ type: "error", message: String(err && err.message ? err.message : err) }));
    return;
  }
  if (msg.type === "synth") {
    chain = chain.then(async () => {
      try {
        await load(msg.model, 0);
        const audio = await synth(msg.text, msg.lengthScale || 1);
        postMessage({ type: "audio", id: msg.id, audio }, [audio]);
      } catch (err) {
        postMessage({ type: "audio", id: msg.id, error: String(err && err.message ? err.message : err) });
      }
    });
  }
};
