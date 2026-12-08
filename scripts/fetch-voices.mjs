// Puts the on-device neural voice into the web build:
//   dist/web/tts/     ONNX Runtime (wasm) + Piper phonemizer (espeak-ng data)
//   dist/web/voices/  Piper voice models + index.json listing what is available
// Models are downloaded once into .cache/voices. A voice that cannot be
// downloaded is simply left out of index.json, and the app keeps the phone voice.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const out = path.resolve(process.argv[2] ?? "dist/web");
const cache = path.resolve(".cache/voices");
const require = (p) => path.resolve("node_modules", p);

const RUNTIME = [
  require("onnxruntime-web/dist/ort.wasm.min.js"),
  require("onnxruntime-web/dist/ort-wasm-simd.wasm"),
  require("onnxruntime-web/dist/ort-wasm.wasm"),
  require("@diffusionstudio/piper-wasm/build/piper_phonemize.js"),
  require("@diffusionstudio/piper-wasm/build/piper_phonemize.wasm"),
  require("@diffusionstudio/piper-wasm/build/piper_phonemize.data"),
];

// Piper voices (MIT code; each model's dataset licence is in its MODEL_CARD).
const VOICES = [
  {
    id: "irina",
    label: "Ирина",
    gender: "female",
    tarball: "https://github.com/rhasspy/piper/releases/download/v0.0.2/voice-ru-irinia-medium.tar.gz",
    inner: "ru-irinia-medium.onnx",
  },
  ...[
    ["ruslan", "Руслан"],
    ["dmitri", "Дмитрий"],
    ["denis", "Денис"],
  ].map(([id, label]) => ({
    id,
    label,
    gender: "male",
    onnx: `https://huggingface.co/rhasspy/piper-voices/resolve/main/ru/ru_RU/${id}/medium/ru_RU-${id}-medium.onnx`,
  })),
];

async function download(url, dest) {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  const tmp = `${dest}.part`;
  fs.writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));
  fs.renameSync(tmp, dest);
}

async function ensureVoice(v) {
  const onnx = path.join(cache, `ru-${v.id}.onnx`);
  const json = `${onnx}.json`;
  if (fs.existsSync(onnx) && fs.existsSync(json)) return { onnx, json };
  fs.mkdirSync(cache, { recursive: true });
  if (v.tarball) {
    const tgz = path.join(cache, `${v.id}.tar.gz`);
    await download(v.tarball, tgz);
    const dir = path.join(cache, `${v.id}-x`);
    fs.mkdirSync(dir, { recursive: true });
    execFileSync("tar", ["-xzf", tgz, "-C", dir]);
    fs.renameSync(path.join(dir, `${v.inner}.json`), json);
    fs.renameSync(path.join(dir, v.inner), onnx);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(tgz, { force: true });
  } else {
    await download(`${v.onnx}.json`, json);
    await download(v.onnx, onnx);
  }
  return { onnx, json };
}

fs.mkdirSync(path.join(out, "tts"), { recursive: true });
for (const f of RUNTIME) fs.copyFileSync(f, path.join(out, "tts", path.basename(f)));

fs.mkdirSync(path.join(out, "voices"), { recursive: true });
const index = [];
for (const v of VOICES) {
  try {
    const { onnx, json } = await ensureVoice(v);
    const cfg = JSON.parse(fs.readFileSync(json, "utf8"));
    if (!cfg?.espeak?.voice || !cfg?.audio?.sample_rate) throw new Error("bad model config");
    fs.copyFileSync(onnx, path.join(out, "voices", `ru-${v.id}.onnx`));
    fs.copyFileSync(json, path.join(out, "voices", `ru-${v.id}.onnx.json`));
    const size = ["piper_phonemize.data", "piper_phonemize.wasm", "ort-wasm-simd.wasm"].reduce((n, f) => n + fs.statSync(path.join(out, "tts", f)).size, fs.statSync(onnx).size);
    index.push({ id: v.id, label: v.label, gender: v.gender, model: `/voices/ru-${v.id}.onnx`, size });
    console.log(`voice ${v.id}: ok`);
  } catch (e) {
    console.warn(`voice ${v.id}: skipped (${e.message})`);
  }
}
fs.writeFileSync(path.join(out, "voices", "index.json"), JSON.stringify(index));
