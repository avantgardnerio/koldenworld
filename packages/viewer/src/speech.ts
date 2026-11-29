// What people say out loud (a cop's "Drop the weapon!", later a 911 call,
// radio chatter): one place every line goes through, shown as a subtitle
// for a few seconds. Speech synthesis will voice them here too: the line, and
// who says it (their voice), are all it needs. The same line from the same
// voice isn't said again within REPEAT s.

/** s a subtitle shows; s before the same line is said again. */
const SHOW = 3, REPEAT = 6;

const said = new Map<string, number>();  // who + line → when (performance.now() ms)
let el: HTMLElement | undefined, hide = 0;

/** `who` says `line`. */
export function say(who: string, line: string): void {
  const key = `${who}\n${line}`, now = performance.now();
  if (now - (said.get(key) ?? -Infinity) < REPEAT * 1000) return;
  said.set(key, now);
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
