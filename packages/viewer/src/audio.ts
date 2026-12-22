// Sounds, made on the spot with Web Audio (no files): a gunshot is a burst of
// noise, bright at first and darkening as it dies away, over a low thump; a
// rifle's is sharper, louder and rings on longer; suppressed, either is a
// short muffled thump, a subsonic 300blk's a whoosh. Glass breaking is a
// thud, a bright crash of noise and a scatter of tinkles; a blow on someone,
// a dull thwack. Sirens wail, one for each car: a tone sweeping up and down,
// each at its own pace (so they drift in and out of step), louder the nearer
// its car (sirens). A phone's emergency alert, the attention signal's two
// tones in pulses (alertTone); its notifications, a quick two-note ding. The audio context starts on the first sound
// (after a click, so the browser allows it).

let ctx: AudioContext | undefined;
let noise: AudioBuffer | undefined;

/** How each gun sounds: loudness, how bright the crack starts (Hz), how long it rings (s), the thump's pitch (Hz). */
const SHOT = {
  pistol: { gain: 0.9, bright: 9000, ring: 0.45, thump: 140 },
  rifle: { gain: 1.0, bright: 14000, ring: 0.7, thump: 110 },
  suppressed: { gain: 0.35, bright: 2200, ring: 0.16, thump: 90 },
  // Subsonic .300 Blackout through a can: hardly more than the action cycling, a soft whoosh.
  whoosh: { gain: 0.16, bright: 1200, ring: 0.12, thump: 60 },
} as const;

// Sounds that don't follow a click (a voice, made in a worker) play only once the context is running: so it's started,
// or resumed, on their first key or click.
for (const event of ["pointerdown", "keydown"]) {
  window.addEventListener(event, () => void audio().c.resume(), { capture: true });
}

/** The audio context (started on first use), for sounds made elsewhere (voice.ts). */
export const audioContext = (): AudioContext => audio().c;

/** Each frame: the listener at the camera (`eye`, looking along `fwd` with `up` up, view frame). */
export function listen(eye: ArrayLike<number>, fwd: ArrayLike<number>, up: ArrayLike<number>): void {
  if (!ctx) return;
  const l = ctx.listener, t = ctx.currentTime;
  l.positionX.setValueAtTime(eye[0]!, t);
  l.positionY.setValueAtTime(eye[1]!, t);
  l.positionZ.setValueAtTime(eye[2]!, t);
  l.forwardX.setValueAtTime(fwd[0]!, t);
  l.forwardY.setValueAtTime(fwd[1]!, t);
  l.forwardZ.setValueAtTime(fwd[2]!, t);
  l.upX.setValueAtTime(up[0]!, t);
  l.upY.setValueAtTime(up[1]!, t);
  l.upZ.setValueAtTime(up[2]!, t);
}

/** The audio context, and the shared buffer of white noise. */
function audio(): { c: AudioContext; noise: AudioBuffer } {
  ctx ??= new AudioContext();
  if (!noise) {
    noise = ctx.createBuffer(1, Math.round(ctx.sampleRate * 0.8), ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return { c: ctx, noise };
}

/** A shot from a gun, now. */
export function gunshot(gun: keyof typeof SHOT = "pistol"): void {
  const s = SHOT[gun];
  const { c, noise } = audio(), t = c.currentTime;
  // The crack: noise through a low-pass that closes, fading fast.
  const crack = c.createBufferSource(), filter = c.createBiquadFilter(), gain = c.createGain();
  crack.buffer = noise;
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(s.bright, t);
  filter.frequency.exponentialRampToValueAtTime(400, t + s.ring * 0.8);
  gain.gain.setValueAtTime(s.gain, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + s.ring);
  crack.connect(filter).connect(gain).connect(c.destination);
  crack.start(t);
  crack.stop(t + s.ring + 0.05);
  // The thump: a low tone dropping in pitch.
  const thump = c.createOscillator(), tg = c.createGain();
  thump.frequency.setValueAtTime(s.thump, t);
  thump.frequency.exponentialRampToValueAtTime(45, t + 0.12);
  tg.gain.setValueAtTime(0.7, t);
  tg.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
  thump.connect(tg).connect(c.destination);
  thump.start(t);
  thump.stop(t + 0.2);
}

/** A car window smashed, now: the blow's thud, the glass's crash (high noise, fading), then bits of it tinkling down. */
export function glassBreak(): void {
  const { c, noise } = audio(), t = c.currentTime;
  const thud = c.createOscillator(), tg = c.createGain();
  thud.frequency.setValueAtTime(180, t);
  thud.frequency.exponentialRampToValueAtTime(60, t + 0.1);
  tg.gain.setValueAtTime(0.6, t);
  tg.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
  thud.connect(tg).connect(c.destination);
  thud.start(t);
  thud.stop(t + 0.16);
  const crash = c.createBufferSource(), hp = c.createBiquadFilter(), cg = c.createGain();
  crash.buffer = noise;
  hp.type = "highpass";
  hp.frequency.value = 2500;
  cg.gain.setValueAtTime(0.8, t);
  cg.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
  crash.connect(hp).connect(cg).connect(c.destination);
  crash.start(t);
  crash.stop(t + 0.45);
  for (let k = 0; k < 7; k++) {
    const at = t + 0.05 + Math.random() * 0.5, tink = c.createOscillator(), g = c.createGain();
    tink.frequency.value = 3000 + Math.random() * 4000;
    g.gain.setValueAtTime(0.12, at);
    g.gain.exponentialRampToValueAtTime(0.001, at + 0.06);
    tink.connect(g).connect(c.destination);
    tink.start(at);
    tink.stop(at + 0.07);
  }
}

/** A blow landing on someone, now: a dull low knock and a short burst of muffled noise. */
export function thwack(): void {
  const { c, noise } = audio(), t = c.currentTime;
  const knock = c.createOscillator(), kg = c.createGain();
  knock.frequency.setValueAtTime(120, t);
  knock.frequency.exponentialRampToValueAtTime(50, t + 0.12);
  kg.gain.setValueAtTime(0.9, t);
  kg.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
  knock.connect(kg).connect(c.destination);
  knock.start(t);
  knock.stop(t + 0.18);
  const hit = c.createBufferSource(), lp = c.createBiquadFilter(), hg = c.createGain();
  hit.buffer = noise;
  lp.type = "lowpass";
  lp.frequency.value = 900;
  hg.gain.setValueAtTime(0.7, t);
  hg.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
  hit.connect(lp).connect(hg).connect(c.destination);
  hit.start(t);
  hit.stop(t + 0.12);
}

/** A phone's notification: two short chimed notes (Hz, s each), this loud. */
const DING = { notes: [1319, 1760], each: 0.09, gain: 0.08 };

/** A phone's notification sound: two quick notes, chimed (bright, dying away). */
export function ding(): void {
  const { c } = audio(), t0 = c.currentTime;
  DING.notes.forEach((f, k) => {
    const o = c.createOscillator(), g = c.createGain(), t = t0 + k * DING.each;
    o.type = "sine";
    o.frequency.value = f;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(DING.gain, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + DING.each * 3);
    o.connect(g).connect(c.destination);
    o.start(t);
    o.stop(t + DING.each * 3 + 0.02);
  });
}

/** An emergency alert's attention signal: two tones at once (Hz, the EAS pair), in pulses (on, off, s), this loud. */
const ALERT = { tones: [853, 960], pulses: [2, 0.5, 1, 0.5, 1, 0.5, 2, 0.5, 1, 0.5, 1], gain: 0.12 };

/** A phone's emergency alert (a Wireless Emergency Alert): the attention signal's pulses, about 10 s. */
export function alertTone(): void {
  const { c } = audio(), t0 = c.currentTime, g = c.createGain();
  g.gain.setValueAtTime(0, t0);
  let t = t0;
  ALERT.pulses.forEach((s, k) => {
    if (k % 2 === 0) {
      g.gain.setValueAtTime(ALERT.gain, t);
      g.gain.setValueAtTime(ALERT.gain, t + s - 0.02);
      g.gain.linearRampToValueAtTime(0, t + s);
    }
    t += s;
  });
  g.connect(c.destination);
  for (const f of ALERT.tones) {
    const o = c.createOscillator();
    o.frequency.value = f;
    o.connect(g);
    o.start(t0);
    o.stop(t);
  }
}

/**
 * A siren: its tone's lowest and highest pitch (Hz), how long a sweep up and back takes (s, give or take `spread` of
 * it, siren by siren), its loudest; m off at which it's down to half.
 */
const SIREN = { low: 650, high: 1450, sweep: 4, spread: 0.15, loudest: 0.2, half: 40 };
const sirenVoices: GainNode[] = [];

/** A siren for each car `distances` m off: wailing, each quieter the farther it is; the rest fall silent. */
export function sirens(distances: readonly number[]): void {
  if (!ctx && distances.length === 0) return;
  const { c } = audio();
  while (sirenVoices.length < distances.length) {
    // A sawtooth, softened, whose pitch a triangle LFO sweeps between low and high, at its own pace, from its own start.
    const tone = c.createOscillator(), lfo = c.createOscillator(), depth = c.createGain(), gain = c.createGain();
    tone.type = "sawtooth";
    tone.frequency.value = (SIREN.low + SIREN.high) / 2;
    lfo.type = "triangle";
    lfo.frequency.value = 1 / (SIREN.sweep * (1 + SIREN.spread * (2 * Math.random() - 1)));
    depth.gain.value = (SIREN.high - SIREN.low) / 2;
    lfo.connect(depth).connect(tone.frequency);
    const soft = c.createBiquadFilter();
    soft.type = "lowpass";
    soft.frequency.value = 3000;
    gain.gain.value = 0;
    tone.connect(soft).connect(gain).connect(c.destination);
    tone.start();
    lfo.start(c.currentTime + Math.random() * SIREN.sweep);
    sirenVoices.push(gain);
  }
  sirenVoices.forEach((gain, k) => {
    const d = distances[k], level = d === undefined ? 0 : SIREN.loudest / (1 + (d / SIREN.half) ** 2);
    gain.gain.setTargetAtTime(Number.isFinite(level) ? level : 0, c.currentTime, 0.1);
  });
}
