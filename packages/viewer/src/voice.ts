// Voices: what speech.ts says, spoken (Kokoro-82M, made in a worker:
// voice-worker.ts). Each line is heard from where its speaker stands (an HRTF
// panner, moved each frame with them and the camera: hear), or, said by no one
// there, as it is. A voice is picked by a seed from the English ones (by
// gender, if it's known), so the same speaker keeps theirs. The model loads in
// the background as the game starts (warm), and is cached by the browser once
// it has. Making a line takes about as long as saying it, so lines that can be
// are made ahead (prepare) and kept (the last KEEP); a line's words wait for
// its voice however long it takes (speak tells them when it starts), and go
// unspoken only if the model can't load. A speaker's earlier line stops when
// they say another.

import { audioContext } from "./audio.ts";
import type { VoiceAnswer, VoiceAsk } from "./voice-worker.ts";

/** The voices, by gender (as deploy/voices.sh puts them on S3): the English ones graded C− or better. */
export const VOICES = {
  woman: ["af_heart", "af_bella", "af_nicole", "bf_emma", "af_aoede", "af_kore", "af_sarah", "af_nova", "af_alloy", "bf_isabella", "af_sky"],
  man: ["am_fenrir", "am_michael", "am_puck", "bm_george", "bm_fable"],
} as const;
/** Lines kept, made; m at which a voice is as loud as it gets, its gain; m from their feet to their mouth. */
const KEEP = 64, CLOSE = 3, GAIN = 1.4, MOUTH = 1.6;

/** Where the speaker stands now (their feet, view frame), or undefined: gone. */
export type Anchor = () => ArrayLike<number> | undefined;

type Made = { samples: Float32Array; rate: number } | undefined;  // undefined: unspoken
let worker: Worker | undefined, next = 0;
const asked = new Map<number, (made: Made) => void>();  // by id
const made = new Map<string, Promise<Made>>();  // by voice + text, the last KEEP
const playing = new Map<string, { src: AudioBufferSourceNode; panner?: PannerNode; at?: Anchor }>();  // by who

/** The voice for a seed: a woman's, a man's (`woman`), or either (by the seed). */
export function voiceFor(seed: number, woman?: boolean): string {
  const h = Math.imul(seed ^ 0x5bd1e995, 0x9e3779b9) >>> 0;
  const pool = (woman ?? (h & 1) === 1) ? VOICES.woman : VOICES.man;
  return pool[(h >>> 8) % pool.length]!;
}

/** Starts the model loading (in its worker), if it isn't. */
export function warm(): void {
  voices();
}

/** Makes `text` in `voice` ahead (kept), and when it's made. */
export function prepare(text: string, voice: string): Promise<void> {
  return make(text, voice).then(() => undefined);
}

/**
 * `who` says `text` in `voice`, from `at` (or as it is, no one there), once it's made: `start` as it starts, with how
 * long it lasts (s); with nothing, unspoken (no model).
 */
export function speak(who: string, text: string, voice: string, at: Anchor | undefined, start: (seconds?: number) => void): void {
  void make(text, voice).then((m) => start(m && play(who, m.samples, m.rate, at)));
}

/**
 * Each frame: the listener at the camera (`eye`, looking along `fwd` with `up` up, view frame), and each voice where its
 * speaker is now.
 */
export function hear(eye: ArrayLike<number>, fwd: ArrayLike<number>, up: ArrayLike<number>): void {
  if (playing.size === 0) return;
  const c = audioContext(), l = c.listener, t = c.currentTime;
  l.positionX.setValueAtTime(eye[0]!, t);
  l.positionY.setValueAtTime(eye[1]!, t);
  l.positionZ.setValueAtTime(eye[2]!, t);
  l.forwardX.setValueAtTime(fwd[0]!, t);
  l.forwardY.setValueAtTime(fwd[1]!, t);
  l.forwardZ.setValueAtTime(fwd[2]!, t);
  l.upX.setValueAtTime(up[0]!, t);
  l.upY.setValueAtTime(up[1]!, t);
  l.upZ.setValueAtTime(up[2]!, t);
  for (const v of playing.values()) {
    const p = v.at?.();
    if (!v.panner || !p) continue;
    v.panner.positionX.setValueAtTime(p[0]!, t);
    v.panner.positionY.setValueAtTime(p[1]!, t);
    v.panner.positionZ.setValueAtTime(p[2]! + MOUTH, t);
  }
}

/** `text` in `voice`, made (in the worker) or kept. */
function make(text: string, voice: string): Promise<Made> {
  const key = `${voice}\n${text}`;
  let m = made.get(key);
  if (m) {
    made.delete(key);  // to the back: kept longest
  } else {
    const id = next++;
    m = new Promise<Made>((done) => asked.set(id, done));
    voices().postMessage({ id, text, voice } satisfies VoiceAsk);
  }
  made.set(key, m);
  if (made.size > KEEP) made.delete(made.keys().next().value!);
  return m;
}

/** The worker, started on first use. */
function voices(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./voice-worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (e: MessageEvent<VoiceAnswer>) => {
    const a = e.data;
    if ("ready" in a) {
      if (!a.ready) console.warn(`voice: the model didn't load: ${a.error}`);
      return;
    }
    const done = asked.get(a.id);
    asked.delete(a.id);
    if ("error" in a) {
      console.warn(`voice: ${a.error}`);
      return done?.(undefined);
    }
    console.info(`voice: made in ${a.ms.toFixed(0)} ms (${(a.samples.length / a.rate).toFixed(1)} s)`);
    done?.({ samples: a.samples, rate: a.rate });
  };
  return worker;
}

/** Plays a line, `who`'s earlier one stopped; how long it lasts, s. */
function play(who: string, samples: Float32Array, rate: number, at?: Anchor): number {
  const c = audioContext(), buffer = c.createBuffer(1, samples.length, rate);
  buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
  const src = c.createBufferSource(), gain = c.createGain();
  src.buffer = buffer;
  gain.gain.value = GAIN;
  let panner: PannerNode | undefined;
  if (at) {
    const p = at() ?? [0, 0, 0];
    panner = new PannerNode(c, {
      panningModel: "HRTF", distanceModel: "inverse", refDistance: CLOSE, rolloffFactor: 1,
      positionX: p[0]!, positionY: p[1]!, positionZ: p[2]! + MOUTH,
    });
    src.connect(panner).connect(gain);
  } else {
    src.connect(gain);
  }
  gain.connect(c.destination);
  playing.get(who)?.src.stop();
  const v = { src, panner, at };
  playing.set(who, v);
  src.onended = () => {
    if (playing.get(who) === v) playing.delete(who);
  };
  src.start();
  return buffer.duration;
}
