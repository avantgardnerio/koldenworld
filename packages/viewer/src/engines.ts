// Engines: the cars nearest the camera, each heard where it is (an HRTF
// panner, moved each frame) and as fast as it goes. An engine is made on the
// spot (no files): its firing, a sawtooth at the cylinders' rate, with a
// square an octave down for its lope, through a low-pass that opens as it
// revs; and its tires on the road, noise that grows with speed. Revs follow
// speed through the gears (each gear's band, shifting up). Each car's pitch
// rises as it nears and falls as it leaves (Doppler: from how fast the
// distance to it closes, smoothed, so the camera's own speed counts too). A
// pickup's is lower and rougher. The VOICES nearest get one each; a voice
// follows its car (by its row in the traffic) and fades out when another
// takes its place.

import { audioContext } from "./audio.ts";
import { isPickup } from "@game/world";
import { NEAR_STRIDE } from "./traffic-view.ts";

/** Engines heard at once; m at which one is as loud as it gets; m/s of sound; s to smooth the closing speed over. */
const VOICES = 6, CLOSE = 6, SOUND = 343, SMOOTH = 0.15;
/** Revs: idle, where a gear shifts up, where the next starts (rpm); m/s each gear spans; the top gear. */
const REV = { idle: 800, shift: 3200, after: 1900, span: 8, top: 5 } as const;
/** Loudness: idling, more at full revs, the tires at 30 m/s. */
const LOUD = { idle: 0.05, revs: 0.1, tires: 0.06 } as const;

interface Engine {
  row: number;                // the car's row (−1: none)
  model: number;
  dist: number;               // m, last frame
  closing: number;            // m/s, smoothed: how fast the distance shrinks
  pitch: number;              // this engine's own, about 1
  fire: OscillatorNode; lope: OscillatorNode; tone: BiquadFilterNode;
  tires: GainNode; gain: GainNode; panner: PannerNode;
}

const engines: Engine[] = [];
const taken = new Uint8Array(VOICES), mine = new Int8Array(VOICES);  // scratch: engines given out; each car's engine
let noise: AudioBuffer | undefined;

/**
 * Each frame, `dt` s on: the `n` cars nearest the listener as TrafficView.nearest wrote them (`near`, view frame), each
 * an engine heard from it; the rest fall silent.
 */
export function engineSounds(dt: number, near: Float64Array, n: number): void {
  if (n === 0 && engines.length === 0) return;
  const c = audioContext();
  if (c.state !== "running") return;
  while (engines.length < VOICES) engines.push(engine(c));
  const t = c.currentTime;
  n = Math.min(n, VOICES);
  taken.fill(0);
  mine.fill(-1);
  // A car keeps its engine; the others take the free ones.
  for (let k = 0; k < n; k++) {
    for (let e = 0; e < VOICES; e++) {
      if (engines[e]!.row === near[NEAR_STRIDE * k]! && engines[e]!.model === near[NEAR_STRIDE * k + 1]!) [mine[k], taken[e]] = [e, 1];
    }
  }
  for (let k = 0; k < n; k++) {
    if (mine[k]! >= 0) continue;
    const e = taken.indexOf(0);
    if (e < 0) break;
    [mine[k], taken[e]] = [e, 1];
    const fresh = engines[e]!;
    fresh.row = near[NEAR_STRIDE * k]!;
    fresh.model = near[NEAR_STRIDE * k + 1]!;
    fresh.dist = near[NEAR_STRIDE * k + 6]!;
    fresh.closing = 0;
    fresh.gain.gain.cancelScheduledValues(t);
    fresh.gain.gain.setValueAtTime(0, t);  // from silence, where it is
    const o = NEAR_STRIDE * k;
    fresh.panner.positionX.setValueAtTime(near[o + 3]!, t);
    fresh.panner.positionY.setValueAtTime(near[o + 4]!, t);
    fresh.panner.positionZ.setValueAtTime(near[o + 5]! + 0.5, t);
  }
  for (let i = 0; i < VOICES; i++) {
    const e = engines[i]!;
    if (taken[i] || e.row < 0) continue;
    e.row = -1;
    e.gain.gain.setTargetAtTime(0, t, 0.1);
    e.tires.gain.setTargetAtTime(0, t, 0.1);
  }
  for (let k = 0; k < n; k++) {
    const e = engines[mine[k]!];
    if (!e) continue;
    const o = NEAR_STRIDE * k, speed = near[o + 2]!, dist = near[o + 6]!;
    // (A jump: its row went to another car, unseen; that one starts from here.)
    if (dt > 0 && Math.abs(e.dist - dist) < 3 + 80 * dt) {
      const closing = Math.max(-80, Math.min(80, (e.dist - dist) / dt));
      e.closing += (closing - e.closing) * Math.min(1, dt / SMOOTH);
    }
    e.dist = dist;
    e.panner.positionX.setTargetAtTime(near[o + 3]!, t, 0.03);
    e.panner.positionY.setTargetAtTime(near[o + 4]!, t, 0.03);
    e.panner.positionZ.setTargetAtTime(near[o + 5]! + 0.5, t, 0.03);
    const [hz, load] = firing(speed, isPickup(e.model)), doppler = SOUND / (SOUND - e.closing), f = hz * e.pitch * doppler;
    e.fire.frequency.setTargetAtTime(f, t, 0.05);
    e.lope.frequency.setTargetAtTime(f / 2, t, 0.05);
    e.tone.frequency.setTargetAtTime(f * (4 + 6 * load), t, 0.05);
    e.tires.gain.setTargetAtTime(LOUD.tires * Math.min(1.5, speed / 30), t, 0.1);
    e.gain.gain.setTargetAtTime(LOUD.idle + LOUD.revs * load, t, 0.1);
  }
}

/** The firing rate (Hz) at `speed` m/s, and how hard it revs (0 idling, 1 at the shift); a pickup's V8 revs lower. */
function firing(speed: number, pickup: boolean): [number, number] {
  const gear = Math.min(REV.top - 1, Math.floor(speed / REV.span)), into = speed / REV.span - gear;
  const rpm = gear === 0 ? REV.idle + (REV.shift - REV.idle) * into : REV.after + (REV.shift - REV.after) * Math.min(1.6, into);
  const scale = pickup ? 0.8 : 1, cylinders = pickup ? 8 : 4;
  return [(rpm * scale / 60) * (cylinders / 2), Math.max(0, (rpm - REV.idle) / (REV.shift - REV.idle))];
}

/** A silent engine, running: its oscillators, filters and panner. */
function engine(c: AudioContext): Engine {
  const fire = new OscillatorNode(c, { type: "sawtooth" }), lope = new OscillatorNode(c, { type: "square" });
  const tone = new BiquadFilterNode(c, { type: "lowpass", Q: 2 }), lopeGain = new GainNode(c, { gain: 0.4 });
  const gain = new GainNode(c, { gain: 0 }), tires = new GainNode(c, { gain: 0 });
  const panner = new PannerNode(c, { panningModel: "HRTF", distanceModel: "inverse", refDistance: CLOSE, rolloffFactor: 1.2 });
  fire.connect(tone);
  lope.connect(lopeGain).connect(tone);
  tone.connect(gain);
  // The tires: noise, band-passed low, looped.
  noise ??= roar(c);
  const road = new AudioBufferSourceNode(c, { buffer: noise, loop: true }), band = new BiquadFilterNode(c, { type: "bandpass", frequency: 500, Q: 0.7 });
  road.connect(band).connect(tires).connect(panner);
  gain.connect(panner).connect(c.destination);
  fire.start();
  lope.start();
  road.start(c.currentTime, Math.random() * noise.duration);
  return { row: -1, model: 0, dist: 0, closing: 0, pitch: 0.92 + 0.16 * Math.random(), fire, lope, tone, tires, gain, panner };
}

/** 2 s of brown-ish noise (white, low-passed by a leaky running sum), at full scale. */
function roar(c: AudioContext): AudioBuffer {
  const b = c.createBuffer(1, 2 * c.sampleRate, c.sampleRate), d = b.getChannelData(0);
  let last = 0, peak = 0;
  for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i] = last = (last + 0.04 * (Math.random() * 2 - 1)) * 0.98));
  for (let i = 0; i < d.length; i++) d[i] = d[i]! / peak;
  return b;
}
