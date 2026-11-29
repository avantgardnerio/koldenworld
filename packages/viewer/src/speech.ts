// What people say out loud (a cop's "Drop the weapon!", later a 911 call,
// radio chatter): one place every line goes through. Said by someone there
// (a stranger, the pilot: `at`, where they stand), it's a cartoon speech
// bubble over their head, facing the camera and over everything (an HTML
// overlay, placed each frame by placeBubbles); off behind the camera, or
// said by no one there (a teller, a contact, the police), it's a subtitle.
// Speech synthesis will voice them here too: the line, and who says it
// (their voice), are all it needs. The same line from the same voice isn't
// said again within REPEAT s.

/** s a line shows; s before the same line is said again. */
const SHOW = 3, REPEAT = 6;
/** m above their feet the bubble's tail points at (over their head); px kept clear of the window's edges; px its tail. */
const OVER = 2.15, MARGIN = 12, TAIL = 16;

/** Where the speaker stands now (their feet, view frame), or undefined: gone. */
export type Anchor = () => ArrayLike<number> | undefined;

const said = new Map<string, number>();  // who + line → when (performance.now() ms)
const bubbles = new Map<string, { el: HTMLElement; at: Anchor; hide: number }>();  // by who
let el: HTMLElement | undefined, hide = 0;

/** `who` says `line`; standing at `at` (a bubble over them), or not there (a subtitle). */
export function say(who: string, line: string, at?: Anchor): void {
  const key = `${who}\n${line}`, now = performance.now();
  if (now - (said.get(key) ?? -Infinity) < REPEAT * 1000) return;
  said.set(key, now);
  if (at) return bubble(who, line, at);
  if (!el) {
    el = document.createElement("div");
    el.id = "subtitle";
    document.body.append(el);
  }
  el.innerHTML = "<b></b> ";
  el.firstElementChild!.textContent = `${who}:`;
  el.append(line);
  el.hidden = false;
  clearTimeout(hide);
  hide = window.setTimeout(() => (el!.hidden = true), SHOW * 1000);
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

/** A bubble for `who` (theirs replaced, if they're still talking), for SHOW s. */
function bubble(who: string, line: string, at: Anchor): void {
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
  }, SHOW * 1000);
}
