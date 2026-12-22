// Night vision (N): the frame through white-phosphor tubes, in their field of view only: two circles, a little apart
// (the two eyes' views never quite merge into one), feathered at the edge (the housing, an inch from the eye, is a
// blur); around them the naked eye's view, the night as it is. Inside, what's behind is turned grey and amplified, more
// the darker it is (the tubes' auto-gain: by day they show little more than it is), tinted a faint blue-white, with
// the tubes' grain (noise, moved every frame). All CSS over the canvas (a backdrop filter, masked to the circles): no
// render pass of its own.

import { FOV_Y } from "./camera.ts";

/** How much brighter the tubes make it: 1 + GAIN at full night. Contrast, a touch up. */
const GAIN = 7, CONTRAST = 1.15;
/** The tubes' field of view (PVS-14, PVS-31: 40°), and each circle's radius as a share of the screen's height. */
const TUBE_FOV = (40 * Math.PI) / 180;
const TUBE_RADIUS = Math.tan(TUBE_FOV / 2) / (2 * Math.tan(FOV_Y / 2));
/** How far apart the two circles' centers are, as a share of a circle's diameter; the feathered edge, of its radius. */
const APART = 0.23, FEATHER = 0.04;

/** Noise for the grain, as an SVG data URL (fractal noise, grey). */
const GRAIN = `url("data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns='http://www.w3.org/2000/svg' width='256' height='256'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/><feColorMatrix type='saturate' values='0'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>`,
)}")`;

/** Hours a PVS-14 runs on its one AA. */
const BATTERY_HOURS = 50;

export interface Nods {
  readonly on: boolean;
  /** Its AA's charge, 0..1. */
  readonly battery: number;
  toggle(): void;
  /** Every frame: how far into night it is (light.ts), for the gain. */
  update(night: number): void;
  /** Runs it `hours` (real time; on, it drains); whether it just went flat (and so off). */
  drain(hours: number): boolean;
}

export function createNods(canvas: HTMLCanvasElement): Nods {
  const r = TUBE_RADIUS * 100, apart = 2 * r * APART;  // vh
  const lens = document.createElement("div");
  Object.assign(lens.style, {
    position: "fixed", left: "50%", top: "50%", width: `${2 * r + apart}vh`, height: `${2 * r}vh`,
    transform: "translate(-50%, -50%)", pointerEvents: "none", display: "none",
  });
  // Shown inside either circle (mask layers add up), fading out over the feather.
  const circle = (x: string) => `radial-gradient(circle ${r}vh at ${x} 50%, black ${100 * (1 - FEATHER)}%, transparent 100%)`;
  lens.style.setProperty("mask-image", `${circle(`${r}vh`)}, ${circle(`${r + apart}vh`)}`);
  const grain = document.createElement("div");
  Object.assign(grain.style, { position: "absolute", inset: "0", backgroundImage: GRAIN, opacity: "0.14" });
  // Its battery, low in the view, as a tube's readout.
  const readout = document.createElement("div");
  Object.assign(readout.style, {
    position: "absolute", left: "0", right: "0", bottom: "12%", textAlign: "center", font: "600 12px system-ui, sans-serif",
    color: "rgb(230 240 255 / 0.7)", letterSpacing: "0.05em",
  });
  lens.append(grain, readout);
  canvas.parentElement!.append(lens);
  let on = false, gain = -1, battery = 1;
  return {
    get on() { return on; },
    get battery() { return battery; },
    toggle() {
      on = !on && battery > 0;
      lens.style.display = on ? "block" : "none";
      gain = -1;
    },
    drain(hours) {
      if (!on) return false;
      battery = Math.max(0, battery - hours / BATTERY_HOURS);
      readout.textContent = `▮ ${Math.ceil(100 * battery)}%`;
      if (battery > 0) return false;
      on = false;
      lens.style.display = "none";
      return true;
    },
    update(night) {
      if (!on) return;
      grain.style.backgroundPosition = `${Math.floor(Math.random() * 256)}px ${Math.floor(Math.random() * 256)}px`;
      const g = Math.round((1 + GAIN * night) * 20) / 20;
      if (g === gain) return;
      gain = g;
      // Grey, amplified, then a faint cool tint (sepia turned toward blue, mostly taken out again).
      lens.style.setProperty("backdrop-filter",
        `grayscale(1) brightness(${g}) contrast(${CONTRAST}) sepia(0.25) hue-rotate(185deg) saturate(0.6)`);
    },
  };
}
