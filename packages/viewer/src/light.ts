// The light's colours by the sun's height: plain daylight high up; low down, golden hour. Then the sun's light warms to
// amber, shadow (lit only by the sky) leans violet, the horizon turns peach-pink with an amber glow toward the sun, the
// sky overhead lavender-blue, and the clouds pink (sky-layer.ts). Once the sun's down, its direct light goes and the
// blue hour comes: mauve at the horizon, glowing where the sun went, deep blue overhead, everything lit only by the
// sky. Then night, anime-blue, never black: moonlight (the light's direction is the moon's then, main.ts) cool and
// soft, as strong as its phase (none with it down: lit by the night sky alone), shadow a dim blue, the sky navy.

import { SKY } from "./style.ts";

/** Golden hour: none from this high up (degrees) ... */
const GOLDEN_DEG = 20;
/** ... all of it from here down. */
const GOLDEN_FULL_DEG = 4;
/** Below the horizon (degrees): the sun's direct light gone by here; the blue hour full by here; night full by here. */
const SET_DEG = -1, BLUE_DEG = -6, NIGHT_DEG = -12;
/** From here down (degrees) the light comes from the moon, not the sun: neither gives direct light just above it. */
export const MOON_DEG = BLUE_DEG;

const ZENITH = [0.30, 0.52, 0.84];
const WHITE = [1, 1, 1];
const GOLD = {
  horizon: [0.93, 0.72, 0.72],  // peach-pink, and what fog fades to
  glow: [1.0, 0.68, 0.40],      // the horizon toward the sun
  zenith: [0.40, 0.42, 0.76],   // lavender-blue
  sun: [1.22, 0.92, 0.66],      // amber
  shade: [0.76, 0.72, 0.98],    // violet
  disc: [1.0, 0.62, 0.32],
};
const DAY_DISC = [1.0, 0.92, 0.45];
const BLUE = {
  horizon: [0.52, 0.44, 0.62],  // mauve
  glow: [0.86, 0.56, 0.48],     // where the sun went
  zenith: [0.18, 0.22, 0.48],
  shade: [0.46, 0.46, 0.66],    // the sky's light, all there is (the sun's the same: no direct light)
  disc: [0.92, 0.94, 1.0],
};
const NIGHT = {
  horizon: [0.10, 0.13, 0.27],
  glow: [0.12, 0.15, 0.30],
  zenith: [0.03, 0.05, 0.14],
  sun: [0.40, 0.48, 0.74],      // moonlight
  shade: [0.15, 0.18, 0.31],
  disc: [0.92, 0.94, 1.0],
};
/** The moon's disc, the same by day as by night (by day, faint: main.ts). */
export const MOON_DISC = new Float32Array([0.94, 0.95, 1.0]);

/** What the shaders need: colours (rgb), how golden the hour is, how far past sunset, and how far into night (0..1). */
export interface Light {
  golden: number;
  dusk: number;   // 0 with the sun up, 1 once it's the blue hour, and on through night
  night: number;
  mains: number;  // 1: the grid's up (lamps, windows lit); 0: down (collapse.ts). Set by the caller, not lightAt.
  sky: Float32Array;     // the horizon's colour, which fog fades to
  glow: Float32Array;    // the horizon toward the sun
  zenith: Float32Array;
  sun: Float32Array;     // the sun's light, multiplying what it lights directly
  shade: Float32Array;   // the sky's light in shadow
  disc: Float32Array;    // the sun's disc
}

/** The light with the sun `elevation` degrees up, and the moon's light (0..1: its phase, and whether it's up) at night. */
export function lightAt(elevation: number, out?: Light, moonlight = 1): Light {
  const g = ramp(GOLDEN_DEG, GOLDEN_FULL_DEG, elevation), set = ramp(0, SET_DEG, elevation);
  const blue = ramp(0, BLUE_DEG, elevation), night = ramp(BLUE_DEG, NIGHT_DEG, elevation);
  const l = out ?? {
    golden: 0, dusk: 0, night: 0, mains: 1, sky: new Float32Array(3), glow: new Float32Array(3), zenith: new Float32Array(3),
    sun: new Float32Array(3), shade: new Float32Array(3), disc: new Float32Array(3),
  };
  l.golden = g * (1 - night);
  l.dusk = blue;
  l.night = night;
  // Day to golden, golden to the blue hour, the blue hour to night: o = a → b → c → d by g, blue, night.
  const mix = (o: Float32Array, a: ArrayLike<number>, b: number[], c: ArrayLike<number>, d: number[], cw = blue) => {
    for (let i = 0; i < 3; i++) {
      const x = a[i]! + (b[i]! - a[i]!) * g, y = x + (c[i]! - x) * cw;
      o[i] = y + (d[i]! - y) * night;
    }
  };
  mix(l.sky, SKY, GOLD.horizon, BLUE.horizon, NIGHT.horizon);
  mix(l.glow, SKY, GOLD.glow, BLUE.glow, NIGHT.glow);
  mix(l.zenith, ZENITH, GOLD.zenith, BLUE.zenith, NIGHT.zenith);
  mix(l.disc, DAY_DISC, GOLD.disc, BLUE.disc, NIGHT.disc);
  // The sun's direct light goes fast as it sets, to the shade's (lit only by the sky, so walls still facing where it
  // went aren't lit by it); the moon's comes up with night. The shade before night, as the sun's in between.
  const shade = BLUE.shade.map((c, i) => {
    const x = WHITE[i]! + (GOLD.shade[i]! - WHITE[i]!) * g;
    return x + (c - x) * blue;
  });
  mix(l.shade, shade, shade, shade, NIGHT.shade);
  const moon = NIGHT.sun.map((c, i) => NIGHT.shade[i]! + (c - NIGHT.shade[i]!) * moonlight);
  mix(l.sun, WHITE, GOLD.sun, shade, moon, set);
  return l;
}

/** 0 at `from`, 1 at `to` (degrees, either way round), smooth between. */
function ramp(from: number, to: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/** The light's colour on a surface: the shade's, toward the sun's as the sun lights it directly (direct: 0..1, n · sun).
 * Even a little direct light (a low sun skimming the ground) warms it a lot. */
export const LIGHT_GLSL = `
uniform vec3 u_sunColor;
uniform vec3 u_shade;
uniform float u_lamps;  // how far lamps are on (0..1): from sunset into the blue hour
uniform float u_mains;  // 1: the grid's up; 0: down (what runs on the mains is dark)
vec3 tint(float direct) { return mix(u_shade, u_sunColor, sqrt(clamp(direct, 0.0, 1.0))); }`;

const locations = new WeakMap<WebGLProgram, (WebGLUniformLocation | null)[]>();

/** Sets LIGHT_GLSL's uniforms on the program in use. */
export function setLightUniforms(gl: WebGL2RenderingContext, p: WebGLProgram, light: Light): void {
  let l = locations.get(p);
  if (!l) locations.set(p, l = ["u_sunColor", "u_shade", "u_lamps", "u_mains"].map((n) => gl.getUniformLocation(p, n)));
  gl.uniform3fv(l[0]!, light.sun);
  gl.uniform3fv(l[1]!, light.shade);
  gl.uniform1f(l[2]!, light.dusk);
  gl.uniform1f(l[3]!, light.mains);
}
