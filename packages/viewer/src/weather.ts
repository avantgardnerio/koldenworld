// Weather, for the sky only (fair weather, never gloom): one layer of cumulus at a real-ish height and cover,
// drifting with the real wind. From Open-Meteo (open data, CC BY 4.0, no key; asked straight from the browser) for
// where the camera is, every REFRESH_MS or after moving MOVE_DEG: low and mid cloud cover, the cloud base from the
// spread between temperature and dew point (the lifting condensation level, about 125 m per °C), and the wind at the
// pressure level just above it. Cover is held between MIN_COVER (a few fair-weather puffs even on clear days) and
// MAX_COVER (mostly cloudy at worst): no overcast, rain or fog. The sky (sky-layer.ts) and the ground's cloud shadows
// (solid-layer.ts) share CLOUD_GLSL, so shadows fall under the clouds drawn.

import type { Frame as GeoFrame } from "@game/world";

const SOURCE = "https://api.open-meteo.com/v1/forecast";
const REFRESH_MS = 15 * 60_000;
const MOVE_DEG = 0.5;
const MIN_COVER = 0.08;
const MAX_COVER = 0.6;
/** The cloud base, m above the ground: in the sky, over the hills (not a fog bank down the valley), not out of sight. */
const BASE_AGL: [number, number] = [1200, 3000];
/** The noise texture's side, texels: its pattern repeats every NOISE_SIZE features (64: 115 km for the clouds). */
const NOISE_SIZE = 64;
/** The texture unit it stays bound to (the other layers use unit 0). */
const NOISE_UNIT = 3;

/** Before any answer (or without one): a fair day, the base 1.5 km up, a light westerly. */
const FAIR = { cover: 0.25, baseAgl: 1500, wind: [4, 0] as [number, number] };

/** What the shaders need each frame: CLOUD_GLSL's uniforms. */
export interface Clouds {
  cover: number;           // 0..1 of the sky
  base: number;            // the layer's height above the ellipsoid, m
  offset: Float32Array;    // how far the wind has carried the clouds, ECEF m (subtracted before sampling)
  sun: Float32Array;       // toward the sun, ECEF (unit, or shorter as its light fades)
}

/** No clouds: for frames without weather (tests, the fixed sun). */
export const NO_CLOUDS: Clouds = { cover: 0, base: 0, offset: new Float32Array(3), sun: new Float32Array(3) };

export class Weather {
  private cover = FAIR.cover;
  private baseAgl = FAIR.baseAgl;
  private ground = 0;      // the answer's ground height, m (above sea level: near enough the ellipsoid for clouds)
  private wind = FAIR.wind;  // east, north, m/s
  private asked?: { at: number; lat: number; lon: number };
  private drift = [0, 0, 0];  // ECEF m, in f64
  private last?: number;      // when the drift last advanced, ms
  readonly clouds: Clouds = { cover: FAIR.cover, base: 0, offset: new Float32Array(3), sun: new Float32Array(3) };

  private readonly fixedCover?: number;

  /** cover: the cloud cover to keep, whatever the weather says (the base and wind still real). */
  constructor(cover?: number) {
    this.fixedCover = cover;
  }

  /** Advances the drift (by the clock: idle frames come with no time step) and fills `clouds` for a camera over
   * (lat, lon) with view frame `vf`; asks for fresh weather when due. `ground`: the ground's height there, until an
   * answer gives one. */
  update(lat: number, lon: number, ground: number, vf: GeoFrame, sun: readonly [number, number, number]): Clouds {
    const now = Date.now(), a = this.asked;
    const dt = Math.min(60, (now - (this.last ?? now)) / 1000);
    this.last = now;
    if (!a || now - a.at > REFRESH_MS || Math.abs(lat - a.lat) > MOVE_DEG || Math.abs(lon - a.lon) > MOVE_DEG) {
      this.asked = { at: now, lat, lon };
      this.fetch(lat, lon).catch((err: unknown) => console.warn("weather:", err));
    }
    const [we, wn] = this.wind;
    for (let i = 0; i < 3; i++) this.drift[i]! += (vf.east[i]! * we + vf.north[i]! * wn) * dt;
    const c = this.clouds;
    c.cover = this.fixedCover ?? this.cover;
    c.base = (this.ground || ground) + this.baseAgl;
    c.offset.set(this.drift);
    for (let i = 0; i < 3; i++) c.sun[i] = vf.east[i]! * sun[0] + vf.north[i]! * sun[1] + vf.up[i]! * sun[2];
    return c;
  }

  private async fetch(lat: number, lon: number): Promise<void> {
    const vars = ["cloud_cover_low", "cloud_cover_mid", "temperature_2m", "dew_point_2m",
      ...[850, 700, 600].flatMap((p) => [`wind_speed_${p}hPa`, `wind_direction_${p}hPa`])];
    const url = `${SOURCE}?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&current=${vars.join(",")}&wind_speed_unit=ms`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
    const body = await res.json() as { elevation: number; current: Record<string, number> };
    const c = body.current;
    const cover = Math.max(c.cloud_cover_low!, 0.7 * c.cloud_cover_mid!) / 100;
    this.cover = Math.min(MAX_COVER, Math.max(MIN_COVER, cover));
    this.baseAgl = Math.min(BASE_AGL[1], Math.max(BASE_AGL[0], 125 * (c.temperature_2m! - c.dew_point_2m!)));
    this.ground = body.elevation;
    // The wind at the first pressure level above the base (standard heights: 850 hPa ~1.5 km, 700 ~3 km, 600 ~4.2 km).
    const base = this.ground + this.baseAgl;
    const p = base < 1700 ? 850 : base < 3400 ? 700 : 600;
    const speed = c[`wind_speed_${p}hPa`], from = c[`wind_direction_${p}hPa`];
    if (Number.isFinite(speed) && Number.isFinite(from)) {
      const to = (from! + 180) * Math.PI / 180;  // meteorological: the direction it blows from, clockwise from north
      this.wind = [speed! * Math.sin(to), speed! * Math.cos(to)];
    }
  }
}

/** Value noise (0..1, a feature per unit: NOISE_SIZE³ random values, blended by the GPU's trilinear filtering, so a
 * call is one texture fetch) and the cloud layer's density at a point (ECEF m). */
export const CLOUD_GLSL = `
uniform float u_cloudCover;
uniform float u_cloudBase;
uniform vec3 u_cloudOffset;
uniform vec3 u_sunEcef;
uniform highp sampler3D u_noise;
float noise(vec3 p) {
  return texture(u_noise, fract(p / ${NOISE_SIZE}.0)).r;
}
// 0 (clear) .. 1 (thick): octaves of noise, cut so about u_cloudCover of the sky is cloud; octaves past the first
// 'octaves' are left out (shadows need less detail than the sky).
float cloudDensity(vec3 ecef, int octaves) {
  vec3 q = (ecef - u_cloudOffset) / 1800.0;
  float n = 0.0, amp = 0.5, sum = 0.0;
  for (int i = 0; i < 4; i++) {
    if (i >= octaves) break;
    n += amp * noise(q);
    sum += amp;
    q = q * 2.03 + 17.0;
    amp *= 0.5;
  }
  n /= sum;
  float edge = 0.66 - 0.3 * u_cloudCover;
  return smoothstep(edge, edge + 0.14, n);
}`;

const locations = new WeakMap<WebGLProgram, (WebGLUniformLocation | null)[]>();
const textures = new WeakMap<WebGL2RenderingContext, WebGLTexture>();

/** Sets CLOUD_GLSL's uniforms on the program in use, and binds the noise (made once per context). */
export function setCloudUniforms(gl: WebGL2RenderingContext, p: WebGLProgram, c: Clouds): void {
  if (!textures.has(gl)) textures.set(gl, noiseTexture(gl));
  let l = locations.get(p);
  if (!l) locations.set(p, l = ["u_cloudCover", "u_cloudBase", "u_cloudOffset", "u_sunEcef", "u_noise"].map((n) => gl.getUniformLocation(p, n)));
  gl.uniform1i(l[4]!, NOISE_UNIT);
  gl.uniform1f(l[0]!, c.cover);
  gl.uniform1f(l[1]!, c.base);
  gl.uniform3fv(l[2]!, c.offset);
  gl.uniform3fv(l[3]!, c.sun);
}

/** NOISE_SIZE³ random bytes (the same everywhere: a fixed seed), filtered and repeating, on NOISE_UNIT. */
function noiseTexture(gl: WebGL2RenderingContext): WebGLTexture {
  const n = NOISE_SIZE, values = new Uint8Array(n * n * n);
  let x = 0x9e3779b9;
  for (let i = 0; i < values.length; i++) {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;  // xorshift32
    values[i] = x >>> 24;
  }
  const t = gl.createTexture()!;
  gl.activeTexture(gl.TEXTURE0 + NOISE_UNIT);
  gl.bindTexture(gl.TEXTURE_3D, t);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, n, n, n, 0, gl.RED, gl.UNSIGNED_BYTE, values);
  for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, wrap, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.activeTexture(gl.TEXTURE0);
  return t;
}
