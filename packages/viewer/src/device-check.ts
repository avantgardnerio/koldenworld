// Before anything loads: whether this device can take the game. Phones and
// tablets can't (it crashes their browsers), nor a browser without WebGL2, nor
// a machine with too little memory or too few cores (as far as the browser
// says). Such a one gets a note instead (and a way to try anyway).

/** The least memory (GB, navigator.deviceMemory: Chromium only, rounded down) and cores the game runs on. */
const LEAST = { memory: 4, cores: 4 } as const;

/** Why this device can't take the game; undefined, it can. */
export function tooWeak(): string | undefined {
  const nav = navigator as Navigator & { userAgentData?: { mobile: boolean }; deviceMemory?: number };
  const touchOnly = matchMedia("(pointer: coarse)").matches && !matchMedia("(any-pointer: fine)").matches;
  if (nav.userAgentData?.mobile || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || touchOnly) return "a phone or tablet";
  if (!webgl2()) return "this browser has no WebGL2";
  if (nav.deviceMemory !== undefined && nav.deviceMemory < LEAST.memory) return `${nav.deviceMemory} GB of memory`;
  if (navigator.hardwareConcurrency && navigator.hardwareConcurrency < LEAST.cores) return `${navigator.hardwareConcurrency} cores`;
  return undefined;
}

/** The note, over everything; resolves if they choose to try anyway. */
export function tooWeakNote(why: string): Promise<void> {
  const el = document.createElement("div");
  el.id = "too-weak";
  el.innerHTML = `<div><h1>This game is intense</h1><p>Please play on a laptop or desktop.</p><p class="why"></p>
    <button>Try anyway</button></div>`;
  el.querySelector(".why")!.textContent = `(${why})`;
  document.body.append(el);
  return new Promise((go) => el.querySelector("button")!.addEventListener("click", () => {
    el.remove();
    go();
  }));
}

/** Whether a WebGL2 context can be had (the one made to see is let go at once). */
function webgl2(): boolean {
  const gl = document.createElement("canvas").getContext("webgl2");
  gl?.getExtension("WEBGL_lose_context")?.loseContext();
  return !!gl;
}
