// What people say out loud (a cop's "Drop the weapon!", later a 911 call,
// radio chatter): one place every line goes through. Said by someone there
// (a stranger, the pilot: `at`, where they stand), it's a cartoon speech
// bubble over their head, facing the camera and over everything (an HTML
// overlay, placed each frame by placeBubbles); off behind the camera, or
// said by no one there (a teller, a contact, the police), it's a subtitle.
// Each is spoken too (voice.ts), in the speaker's voice (`voice`: a seed,
// and their gender if it's known; else by who they are), from where they
// stand. The same line from the same voice isn't said again within REPEAT s.

import { prepare as make, speak, voiceFor, type Anchor } from "./voice.ts";

export type { Anchor };

/** s a line shows at least (spoken, as long as its voice and a beat); s before the same line is said again. */
const SHOW = 3, REPEAT = 6;
/** m above their feet the bubble's tail points at (over their head); px kept clear of the window's edges; px its tail. */
const OVER = 2.15, MARGIN = 12, TAIL = 16;

const said = new Map<string, number>();  // who + line → when (performance.now() ms)
const bubbles = new Map<string, { el: HTMLElement; at: Anchor; hide: number }>();  // by who
let el: HTMLElement | undefined, hide = 0;

/** Who's speaking, for their voice: a seed, and whether they're a woman (undefined: either). */
export interface Voice { seed: number; woman?: boolean }

/**
 * `who` says `line` in `voice`; standing at `at` (a bubble over them), or not there (a subtitle): its words shown as its
 * voice starts.
 */
export function say(who: string, line: string, at?: Anchor, voice: Voice = { seed: seedOf(who) }): void {
  const key = `${who}\n${line}`, now = performance.now();
  if (now - (said.get(key) ?? -Infinity) < REPEAT * 1000) return;
  said.set(key, now);
  speak(who, line, voiceFor(voice.seed, voice.woman), at, (seconds = 0) => show(who, line, at, Math.max(SHOW, seconds + 0.5)));
}

/** The player's own thoughts (an inner monologue: what to do next), in their voice, an italic subtitle without a name. */
export const think = (line: string, voice: Voice = { seed: seedOf("You") }): void => say("", line, undefined, voice);

/** `line` in `voice`, made ahead (so it's said at once), and when it's made. */
export const prepare = (line: string, voice: Voice): Promise<void> => make(line, voiceFor(voice.seed, voice.woman));

/** A line's words, for `seconds` s: a bubble over `at`, or a subtitle. */
function show(who: string, line: string, at: Anchor | undefined, seconds: number): void {
  if (at) return bubble(who, line, at, seconds);
  if (!el) {
    el = document.createElement("div");
    el.id = "subtitle";
    document.body.append(el);
  }
  el.innerHTML = who ? "<b></b> " : "<i></i>";
  if (who) {
    el.firstElementChild!.textContent = `${who}:`;
    el.append(line);
  } else el.firstElementChild!.textContent = line;
  el.hidden = false;
  clearTimeout(hide);
  hide = window.setTimeout(() => (el!.hidden = true), seconds * 1000);
}

/**
 * Each bubble over its speaker's head, by `view` (view frame → clip, column-major) on a `width` × `height` px window:
 * kept inside the window; hidden while they're behind the camera (or gone).
 */
export function placeBubbles(view: ArrayLike<number>, width: number, height: number): void {
  for (const b of bubbles.values()) {
    const p = b.at();
    const [x, y, z] = p ? [p[0]!, p[1]!, p[2]! + OVER] : [0, 0, 0];
    const w = view[3]! * x + view[7]! * y + view[11]! * z + view[15]!;
    if (!p || w <= 0.1) {
      b.el.hidden = true;
      continue;
    }
    const cx = (view[0]! * x + view[4]! * y + view[8]! * z + view[12]!) / w;
    const cy = (view[1]! * x + view[5]! * y + view[9]! * z + view[13]!) / w;
    b.el.hidden = false;
    // The tail's tip at their head; the bubble above it, slid along (not past the window's edges).
    const sx = ((cx + 1) / 2) * width, sy = ((1 - cy) / 2) * height, bw = b.el.offsetWidth, bh = b.el.offsetHeight;
    const left = Math.max(MARGIN, Math.min(width - MARGIN - bw, sx - bw / 2)), top = Math.max(MARGIN, Math.min(height - MARGIN, sy) - TAIL - bh);
    b.el.style.transform = `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px)`;
    b.el.style.setProperty("--tail", `${Math.max(14, Math.min(bw - 14, sx - left)).toFixed(1)}px`);
  }
}

/** A bubble for `who` (theirs replaced, if they're still talking), for `seconds` s. */
function bubble(who: string, line: string, at: Anchor, seconds: number): void {
  let b = bubbles.get(who);
  if (!b) {
    const el = document.createElement("div");
    el.className = "bubble";
    el.hidden = true;  // till it's placed
    document.body.append(el);
    b = { el, at, hide: 0 };
    bubbles.set(who, b);
  }
  b.at = at;
  b.el.textContent = line;
  clearTimeout(b.hide);
  b.hide = window.setTimeout(() => {
    b.el.remove();
    bubbles.delete(who);
  }, seconds * 1000);
}

/** A seed from a name (a voice for whoever has it). */
export function seedOf(name: string): number {
  let h = 0;
  for (const ch of name) h = (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0;
  return h;
}
