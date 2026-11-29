// The game menu: the game pauses under it. Esc opens it (letting go of the
// mouse, as browsers do: whenever the mouse is let go mid-game), M opens it
// at its search. In it: Resume (taking the mouse back), Find (businesses
// near the player: pick one and the phone navigates there), Go to an address
// (the place search), the job they're on (and dropping it), the controls, and the stats line. Keys typed in it stay
// out of the game's own key handling (which listens on the window).

import type { Business } from "./business-search.ts";

/** The controls, by mode: what to press, what it does. */
const CONTROLS: [mode: string, keys: [string, string][]][] = [
  ["On foot", [
    ["W A S D", "move (where the camera looks)"], ["Shift", "run"], ["Space", "jump"], ["Mouse", "look"],
    ["Click by a street sign", "yank it out; click again to swing it"],
    ["Click by someone at a counter", "talk: see what they sell, and buy"], ["1 – 9", "take what you've found in hand (puts a sign down)"],
    ["Right button", "aim; hold it on a car to carjack it"], ["Left button, aiming", "fire"], ["R", "reload"],
    ["F", "get in your car, or a carjacked one"], ["V", "fly"],
  ]],
  ["Driving", [
    ["Mouse", "steer (left–right) and pedal (forward: gas, back: brake, then reverse)"], ["W A S D", "gas, brake, steer"],
    ["Space", "handbrake"], ["F", "get out"], ["V", "fly"],
  ]],
  ["Flying", [
    ["W A S D", "move"], ["E or Space / Q or C", "up / down"], ["Shift", "fast"], ["Mouse", "look"], ["F", "on foot, on the ground below"],
    ["V", "drive from the ground below"],
  ]],
  ["Anywhere", [["Esc", "this menu"], ["M", "find a place to go"], ["/", "go to an address"], ["G", "road graph"], ["`", "stats"]]],
];

export interface MenuHooks {
  /** The businesses near the player matching a query, nearest first. */
  search(query: string): Business[];
  /** A business picked: the phone navigates there. */
  go(b: Business): void;
  /** The place search (an address anywhere). */
  address(): void;
  /** The stats line on or off. */
  stats(on: boolean): void;
  /** The job they're on, as the card says it (none: undefined). */
  job(): string | undefined;
  /** Drops it. */
  dropJob(): void;
  /** It's closed: the game goes on. */
  closed(): void;
}

export class Menu {
  private el: HTMLElement;
  private input: HTMLInputElement;
  private results: HTMLOListElement;
  private canvas: HTMLCanvasElement;
  private hooks: MenuHooks;
  private captured = false;  // had the mouse: letting it go means the menu
  private quiet = false;     // letting go of the mouse on purpose (the place search)
  isOpen = false;

  constructor(canvas: HTMLCanvasElement, hooks: MenuHooks) {
    this.canvas = canvas;
    this.hooks = hooks;
    this.el = document.createElement("div");
    this.el.id = "menu";
    this.el.hidden = true;
    this.el.innerHTML = `<div class="panel">
      <h1>Paused</h1>
      <div class="buttons"><button class="resume">Resume</button><button class="address">Go to an address…</button>
        <label><input type="checkbox" class="stats"> Stats</label></div>
      <div class="job" hidden><h2>Job</h2><p></p><button class="drop">Drop the job</button></div>
      <h2>Find a place to go</h2>
      <input class="find" type="search" placeholder="Nearby: gun store, bagels, REI, coffee…" autocomplete="off">
      <ol class="results"></ol>
      <h2>Controls</h2>
      <div class="controls">${CONTROLS.map(([mode, keys]) => `<section><h3>${mode}</h3><dl>${
        keys.map(([k, what]) => `<dt>${k}</dt><dd>${what}</dd>`).join("")}</dl></section>`).join("")}</div>
    </div>`;
    document.body.append(this.el);
    this.input = this.el.querySelector(".find")!;
    this.results = this.el.querySelector(".results")!;
    const stats = this.el.querySelector<HTMLInputElement>(".stats")!;

    this.el.querySelector(".resume")!.addEventListener("click", () => this.resume());
    this.el.querySelector(".address")!.addEventListener("click", () => {
      this.close();
      hooks.address();
    });
    stats.addEventListener("change", () => hooks.stats(stats.checked));
    this.el.querySelector(".drop")!.addEventListener("click", () => {
      hooks.dropJob();
      this.showJob();
    });
    // Searching as they type; Enter takes the nearest.
    let found: Business[] = [];
    const show = () => {
      found = hooks.search(this.input.value);
      this.results.replaceChildren(...found.map((b) => {
        const li = document.createElement("li"), km = b.distance < 1000 ? `${Math.round(b.distance / 10) * 10} m` : `${(b.distance / 1000).toFixed(1)} km`;
        li.innerHTML = `<b></b> <span class="kind"></span><span class="far">${km}</span>`;
        li.querySelector("b")!.textContent = b.name;
        li.querySelector(".kind")!.textContent = b.kind;
        li.addEventListener("click", () => {
          hooks.go(b);
          this.resume();
        });
        return li;
      }));
      if (this.input.value.trim() && found.length === 0) this.results.innerHTML = `<li class="none">Nothing like that nearby</li>`;
    };
    this.input.addEventListener("input", show);
    this.el.addEventListener("keydown", (e) => {
      e.stopPropagation();  // typed here, not played
      if (e.code === "Enter" && e.target === this.input && found[0]) {
        hooks.go(found[0]);
        this.resume();
      }
      if (e.code === "Escape" && this.isOpen) this.resume();
    });

    // Opening: the mouse let go mid-game (Esc, as browsers do), or Esc / M while it's free.
    document.addEventListener("pointerlockchange", () => {
      const has = document.pointerLockElement === canvas;
      if (!has && this.captured && !this.quiet) this.open();
      this.captured = has;
      this.quiet = false;
    });
    addEventListener("keydown", (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).tagName === "INPUT") return;
      if (e.code === "Escape" && !this.isOpen) this.open();
      if (e.code === "KeyM" && !this.isOpen) this.open(true);
    });
  }

  /** Opens it (at its search, if `find`), letting go of the mouse. */
  open(find = false): void {
    this.isOpen = true;
    this.el.hidden = false;
    this.showJob();
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
    if (find) {
      this.input.focus();
      this.input.select();
    }
  }

  close(): void {
    this.isOpen = false;
    this.el.hidden = true;
    this.hooks.closed();
  }

  /** The job they're on, if any, with its Drop button. */
  private showJob(): void {
    const text = this.hooks.job(), box = this.el.querySelector<HTMLElement>(".job")!;
    box.hidden = !text;
    box.querySelector("p")!.textContent = text ?? "";
  }

  /** Lets the mouse go without opening the menu (for the place search). */
  letGo(): void {
    if (document.pointerLockElement === this.canvas) {
      this.quiet = true;
      document.exitPointerLock();
    }
  }

  /** Back to the game, taking the mouse again. */
  private resume(): void {
    this.close();
    this.canvas.requestPointerLock?.()?.catch?.(() => {});
  }
}
