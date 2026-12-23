// The voices' worker: Kokoro-82M (kokoro-js, on ONNX Runtime Web: on the GPU,
// WebGPU, its full model, where the browser has it; else wasm, its 8-bit one),
// off the main thread so speaking never stalls a frame. Everything it loads comes
// from /world/kokoro/ (deploy/voices.sh put it on S3): the model, its
// tokenizer, the runtime's wasm, and each voice. kokoro-js fetches a voice
// from Hugging Face by a fixed URL, unless its "kokoro-voices" cache already
// holds it under that URL: so ours is put there first. One line at a time,
// in the order asked; each one's samples back (transferred), or its error.

import { env } from "@huggingface/transformers";
import { KokoroTTS } from "kokoro-js";

/** Where the files are (by the model's name), and the voices' URL kokoro-js asks its cache for. */
const ROOT = `${self.location.origin}/world/kokoro/`, MODEL = "kokoro-82m-v1.0";
const HUB = "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/voices/";

/** A line to say: its id (to match the answer), the text, the voice's name. */
export interface VoiceAsk { id: number; text: string; voice: string }
/** Its samples (mono, at `rate` Hz) and how long making them took (ms); or why not. Or: the model's loaded (or not). */
export type VoiceAnswer =
  | { id: number; samples: Float32Array; rate: number; ms: number }
  | { id: number; error: string }
  | { ready: boolean; error?: string };

env.allowLocalModels = false;
env.remoteHost = ROOT;
env.remotePathTemplate = "{model}/";
env.backends.onnx.wasm!.wasmPaths = `${ROOT}${MODEL}/ort/`;

// The model loads as the worker starts (voice.ts' warm): on the GPU if it can (a line in a fraction of a second, not
// a second or two), else (no WebGPU, no adapter, or the full model not there) on the CPU.
const tts = gpu().then((on) => on
  ? KokoroTTS.from_pretrained(MODEL, { dtype: "fp32", device: "webgpu" }).catch((err) => {
    console.warn(`voice: on the GPU, it didn't load (${String(err)}); on the CPU`);
    return cpu();
  })
  : cpu());
function cpu() {
  return KokoroTTS.from_pretrained(MODEL, { dtype: "q8", device: "wasm" });
}
/** Whether there's a WebGPU adapter here (a worker has navigator.gpu where the page does). */
async function gpu(): Promise<boolean> {
  const nav = self.navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } };
  try {
    return !!(await nav.gpu?.requestAdapter());
  } catch {
    return false;
  }
}
tts.then(() => post({ ready: true }), (err) => post({ ready: false, error: String(err) }));
let queue = Promise.resolve();

self.onmessage = (e: MessageEvent<VoiceAsk>) => {
  const ask = e.data;
  queue = queue.then(() => say(ask)).catch((err) => post({ id: ask.id, error: String(err) }));
};

async function say({ id, text, voice }: VoiceAsk): Promise<void> {
  const [model] = await Promise.all([tts, ours(voice)]);
  const t0 = performance.now();
  const audio = await model.generate(text, { voice: voice as never });
  post({ id, samples: audio.audio, rate: audio.sampling_rate, ms: performance.now() - t0 });
}

/** Voice `name` in kokoro-js' cache under its Hugging Face URL, fetched from ours (once). */
async function ours(name: string): Promise<void> {
  const cache = await caches.open("kokoro-voices"), key = `${HUB}${name}.bin`;
  if (await cache.match(key)) return;
  const res = await fetch(`${ROOT}${MODEL}/voices/${name}.bin`);
  if (!res.ok) throw new Error(`voice ${name}: ${res.status}`);
  await cache.put(key, res);
}

function post(answer: VoiceAnswer): void {
  (self as unknown as Worker).postMessage(answer, "samples" in answer ? [answer.samples.buffer] : []);
}
