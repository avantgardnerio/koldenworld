// The light's colours by the sun's height: plain daylight high up; low down, golden hour. Then the sun's light warms to
// amber, shadow (lit only by the sky) leans violet, the horizon turns peach-pink with an amber glow toward the sun, the
// sky overhead lavender-blue, and the clouds pink (sky-layer.ts). The sun never sets (world sun.ts): sunset jumps
// straight to sunrise, both golden, so the seam is the day's best moment, not its dullest.

import { SKY } from "./style.ts";

/** Golden hour: none from this high up (degrees) ... */
const GOLDEN_DEG = 20;
/** ... all of it from here down. */
const GOLDEN_FULL_DEG = 4;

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

/** What the shaders need: colours (rgb) and how golden the hour is (0..1). */
export interface Light {
  golden: number;
  sky: Float32Array;     // the horizon's colour, which fog fades to
  glow: Float32Array;    // the horizon toward the sun
  zenith: Float32Array;
  sun: Float32Array;     // the sun's light, multiplying what it lights directly
  shade: Float32Array;   // the sky's light in shadow
  disc: Float32Array;    // the sun's disc
}

/** The light with the sun `elevation` degrees up. */
export function lightAt(elevation: number, out?: Light): Light {
  const t = Math.min(1, Math.max(0, (GOLDEN_DEG - elevation) / (GOLDEN_DEG - GOLDEN_FULL_DEG)));
  const g = t * t * (3 - 2 * t);
  const l = out ?? {
    golden: 0, sky: new Float32Array(3), glow: new Float32Array(3), zenith: new Float32Array(3),
    sun: new Float32Array(3), shade: new Float32Array(3), disc: new Float32Array(3),
  };
  l.golden = g;
  const mix = (o: Float32Array, a: ArrayLike<number>, b: number[]) => { for (let i = 0; i < 3; i++) o[i] = a[i]! + (b[i]! - a[i]!) * g; };
  mix(l.sky, SKY, GOLD.horizon);
  mix(l.glow, SKY, GOLD.glow);
  mix(l.zenith, ZENITH, GOLD.zenith);
  mix(l.sun, WHITE, GOLD.sun);
  mix(l.shade, WHITE, GOLD.shade);
  mix(l.disc, DAY_DISC, GOLD.disc);
  return l;
}

/** The light's colour on a surface: the shade's, toward the sun's as the sun lights it directly (direct: 0..1, n · sun).
 * Even a little direct light (a low sun skimming the ground) warms it a lot. */
export const LIGHT_GLSL = `
uniform vec3 u_sunColor;
uniform vec3 u_shade;
vec3 tint(float direct) { return mix(u_shade, u_sunColor, sqrt(clamp(direct, 0.0, 1.0))); }`;

const locations = new WeakMap<WebGLProgram, (WebGLUniformLocation | null)[]>();

/** Sets LIGHT_GLSL's uniforms on the program in use. */
export function setLightUniforms(gl: WebGL2RenderingContext, p: WebGLProgram, light: Light): void {
  let l = locations.get(p);
  if (!l) locations.set(p, l = ["u_sunColor", "u_shade"].map((n) => gl.getUniformLocation(p, n)));
  gl.uniform3fv(l[0]!, light.sun);
  gl.uniform3fv(l[1]!, light.shade);
}
