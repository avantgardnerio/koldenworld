// The sky, full screen, in two passes. First, before anything else: a gradient from the horizon's color (the color
// fog fades to) to a deeper blue overhead, warmer toward the sun (at golden hour, light.ts: peach-pink to lavender, an
// amber glow toward the sun); below the horizon, grass, lit as the ground is and
// fogged by how far off the ray meets the Earth (at the height of the ground under the camera), so a gap anywhere in
// what's drawn (a crack at a wall's foot, a seam between tiles, ground not loaded yet) shows ground, not sky. Then, after the scene: the cumulus layer
// (weather.ts), where each pixel's ray meets the layer's height (the Earth's curve counted), with that point's depth,
// so terrain and buildings in front hide it and, from above, it hides the ground. Bases grey where thick, a bright
// rim toward the sun; tops white; at golden hour pink, lavender where thick, lit amber toward the sun; faded into the
// horizon far off. Blended, without writing depth. Holds GPU handles
// only.

import type { Frame as GeoFrame } from "@game/world";
import type { Frame } from "./flat-layer.ts";
import { LIGHT_GLSL, setLightUniforms } from "./light.ts";
import { CLOUD_GLSL, setCloudUniforms, type Clouds } from "./weather.ts";

/** Clouds fade out from here to MAX_CLOUD_M, m along the ray. */
const FADE_CLOUD_M = 60_000;
const MAX_CLOUD_M = 140_000;

const VERTEX = `#version 300 es
out vec2 v_ndc;
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);  // one triangle over the screen
  v_ndc = p;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform mat4 u_view;     // view frame → clip
uniform mat4 u_unview;   // clip → view frame
uniform vec3 u_eye;      // in the view frame: (0, 0, height above the ellipsoid)
uniform vec3 u_sky;      // at the horizon
uniform vec3 u_sun;      // toward the sun, view frame
uniform vec3 u_origin;   // the view frame's origin, ECEF
uniform mat3 u_axes;     // its east, north, up
uniform bool u_clouds;   // the cloud pass (else the gradient)
uniform float u_ground;  // the ground under the camera, m above the ellipsoid
uniform vec3 u_grass;    // its color (the ground's grass)
uniform vec2 u_fog;      // start, end (m), as the scene's
uniform vec3 u_zenith;   // the sky overhead
uniform vec3 u_glow;     // the horizon toward the sun
uniform float u_golden;  // how golden the hour is (light.ts)
${CLOUD_GLSL}
${LIGHT_GLSL}
in vec2 v_ndc;
out vec4 color;
const float R = 6371000.0;
void main() {
  vec4 a = u_unview * vec4(v_ndc, -1.0, 1.0), b = u_unview * vec4(v_ndc, 1.0, 1.0);
  vec3 dir = normalize(b.xyz / b.w - a.xyz / a.w);
  vec3 sun = length(u_sun) > 0.0 ? normalize(u_sun) : vec3(0.0, 0.0, 1.0);
  float toSun = max(dot(dir, sun), 0.0);
  if (!u_clouds) {
    // The ground: where the ray meets the Earth at the ground's height (as the clouds' layer below), if it does.
    float ga = (1.0 - dir.z * dir.z) / (2.0 * R), gc = u_eye.z - u_ground, gd = dir.z * dir.z - 4.0 * ga * gc;
    if (gc > 0.0 && dir.z < 0.0 && gd >= 0.0) {
      float t = 2.0 * gc / (-dir.z + sqrt(gd));
      vec3 lit = u_grass * (0.63 + 0.45 * max(u_sun.z, 0.0)) * tint(max(u_sun.z, 0.0));  // solid-layer's light, facing up
      color = vec4(mix(lit, u_sky, smoothstep(u_fog.x, u_fog.y, t)), 1.0);
      return;
    }
    // The horizon glows toward the sun (broadly, along the horizon), up into the zenith's colour.
    float along = length(dir.xy) > 0.0 && length(sun.xy) > 0.0 ? max(dot(normalize(dir.xy), normalize(sun.xy)), 0.0) : 0.0;
    vec3 horizon = mix(u_sky, u_glow, pow(along, 2.0) * (1.0 - smoothstep(0.0, 0.35, dir.z)));
    vec3 c = mix(horizon, u_zenith, smoothstep(0.0, mix(0.7, 0.55, u_golden), dir.z));
    c += mix(vec3(1.0, 0.94, 0.78), u_sunColor, u_golden) * mix(0.16, 0.3, u_golden) * pow(toSun, mix(6.0, 12.0, u_golden));
    color = vec4(c, 1.0);
    return;
  }
  // Where the ray is at the layer's height: eye.z + t dz + t² (1 - dz²) / 2R = base, the root ahead (the stable form).
  float dz = dir.z, qa = (1.0 - dz * dz) / (2.0 * R), qc = u_eye.z - u_cloudBase;
  float disc = dz * dz - 4.0 * qa * qc;
  if (disc < 0.0 || (qc > 0.0 && dz >= 0.0)) discard;
  float s = sqrt(disc);
  float t = qc < 0.0 ? 2.0 * qc / (-dz - s) : 2.0 * qc / (-dz + s);
  if (t <= 0.0 || t > ${MAX_CLOUD_M.toFixed(1)}) discard;
  vec3 p = u_eye + dir * t;
  float d = cloudDensity(u_origin + u_axes * p, 4);
  float fade = 1.0 - smoothstep(${FADE_CLOUD_M.toFixed(1)}, ${MAX_CLOUD_M.toFixed(1)}, t);
  float alpha = 0.95 * smoothstep(0.0, 0.35, d) * fade;
  if (alpha < 0.004) discard;
  vec3 c;
  if (qc < 0.0) {
    // From below: grey where thick, a bright rim where thin toward the sun.
    c = mix(vec3(0.97, 0.97, 0.98), vec3(0.60, 0.63, 0.69), 0.85 * d);
    c += vec3(1.0, 0.96, 0.86) * 0.35 * pow(toSun, 10.0) * (1.0 - d);
    // Golden hour: the low sun lights them from the side, pink, lavender where thick, amber toward the sun.
    vec3 gold = mix(vec3(1.0, 0.80, 0.74), vec3(0.64, 0.54, 0.72), 0.75 * d);
    gold += vec3(1.0, 0.64, 0.32) * 0.55 * pow(toSun, 3.0) * (1.0 - 0.5 * d);
    c = mix(c, gold, u_golden);
  } else {
    // From above: sunlit tops.
    c = vec3(0.98) * (0.86 + 0.14 * max(sun.z, 0.0)) * (0.92 + 0.08 * d);
    c *= mix(vec3(1.0), vec3(1.04, 0.84, 0.78), u_golden);
  }
  c = mix(c, u_sky, smoothstep(0.3, 1.0, t / ${MAX_CLOUD_M.toFixed(1)}));
  vec4 clip = u_view * vec4(p, 1.0);
  if (clip.w <= 0.0) discard;
  gl_FragDepth = clamp(0.5 * clip.z / clip.w + 0.5, 0.0, 1.0);
  color = vec4(c, alpha);
}`;

export interface SkyLayer {
  /** The gradient, and grass below the horizon (the ground under the camera `ground` m up): first, over the cleared screen. */
  drawSky(f: Frame, vf: GeoFrame, sun: readonly [number, number, number], clouds: Clouds, ground: number): void;
  /** The cloud layer: after the scene, before what's blended over everything. */
  drawClouds(f: Frame, vf: GeoFrame, sun: readonly [number, number, number], clouds: Clouds): void;
}

/** grass: the ground's grass color (rgb, 0..1). */
export function createSkyLayer(gl: WebGL2RenderingContext, grass: readonly [number, number, number]): SkyLayer {
  const p = gl.createProgram()!;
  for (const [type, src] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`sky shader: ${gl.getShaderInfoLog(s)}`);
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`sky program: ${gl.getProgramInfoLog(p)}`);
  const u = (name: string) => gl.getUniformLocation(p, name);
  const uView = u("u_view"), uUnview = u("u_unview"), uEye = u("u_eye"), uSky = u("u_sky"), uSun = u("u_sun");
  const uOrigin = u("u_origin"), uAxes = u("u_axes"), uClouds = u("u_clouds");
  const uGround = u("u_ground"), uGrass = u("u_grass"), uFog = u("u_fog");
  const uZenith = u("u_zenith"), uGlow = u("u_glow"), uGolden = u("u_golden");
  const unview = new Float32Array(16), axes = new Float32Array(9);

  const draw = (f: Frame, vf: GeoFrame, sun: readonly [number, number, number], clouds: Clouds, pass: boolean, ground = 0) => {
    gl.useProgram(p);
    invert(f.view, unview);
    gl.uniformMatrix4fv(uView, false, f.view);
    gl.uniformMatrix4fv(uUnview, false, unview);
    gl.uniform3f(uEye, f.eye[0], f.eye[1], f.eye[2]);
    gl.uniform3fv(uSky, f.sky);
    gl.uniform3f(uSun, sun[0], sun[1], sun[2]);
    gl.uniform3f(uOrigin, vf.origin[0], vf.origin[1], vf.origin[2]);
    axes.set([...vf.east, ...vf.north, ...vf.up]);
    gl.uniformMatrix3fv(uAxes, false, axes);
    gl.uniform1i(uClouds, pass ? 1 : 0);
    gl.uniform1f(uGround, ground);
    gl.uniform3f(uGrass, grass[0], grass[1], grass[2]);
    gl.uniform2f(uFog, f.fog[0], f.fog[1]);
    gl.uniform3fv(uZenith, f.light.zenith);
    gl.uniform3fv(uGlow, f.light.glow);
    gl.uniform1f(uGolden, f.light.golden);
    setLightUniforms(gl, p, f.light);
    setCloudUniforms(gl, p, clouds);
    gl.bindVertexArray(null);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  return {
    drawSky(f, vf, sun, clouds, ground) {
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      draw(f, vf, sun, clouds, false, ground);
      gl.depthMask(true);
      gl.enable(gl.DEPTH_TEST);
    },
    drawClouds(f, vf, sun, clouds) {
      gl.depthFunc(gl.LESS);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      draw(f, vf, sun, clouds, true);
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      gl.depthFunc(gl.LEQUAL);
    },
  };
}

/** The inverse of a column-major 4×4 matrix into `out` (in f64, then cast). */
function invert(m: Float32Array, out: Float32Array): void {
  const a = Array.from(m), r = new Array<number>(16);
  r[0] = a[5]! * a[10]! * a[15]! - a[5]! * a[11]! * a[14]! - a[9]! * a[6]! * a[15]! + a[9]! * a[7]! * a[14]! + a[13]! * a[6]! * a[11]! - a[13]! * a[7]! * a[10]!;
  r[4] = -a[4]! * a[10]! * a[15]! + a[4]! * a[11]! * a[14]! + a[8]! * a[6]! * a[15]! - a[8]! * a[7]! * a[14]! - a[12]! * a[6]! * a[11]! + a[12]! * a[7]! * a[10]!;
  r[8] = a[4]! * a[9]! * a[15]! - a[4]! * a[11]! * a[13]! - a[8]! * a[5]! * a[15]! + a[8]! * a[7]! * a[13]! + a[12]! * a[5]! * a[11]! - a[12]! * a[7]! * a[9]!;
  r[12] = -a[4]! * a[9]! * a[14]! + a[4]! * a[10]! * a[13]! + a[8]! * a[5]! * a[14]! - a[8]! * a[6]! * a[13]! - a[12]! * a[5]! * a[10]! + a[12]! * a[6]! * a[9]!;
  r[1] = -a[1]! * a[10]! * a[15]! + a[1]! * a[11]! * a[14]! + a[9]! * a[2]! * a[15]! - a[9]! * a[3]! * a[14]! - a[13]! * a[2]! * a[11]! + a[13]! * a[3]! * a[10]!;
  r[5] = a[0]! * a[10]! * a[15]! - a[0]! * a[11]! * a[14]! - a[8]! * a[2]! * a[15]! + a[8]! * a[3]! * a[14]! + a[12]! * a[2]! * a[11]! - a[12]! * a[3]! * a[10]!;
  r[9] = -a[0]! * a[9]! * a[15]! + a[0]! * a[11]! * a[13]! + a[8]! * a[1]! * a[15]! - a[8]! * a[3]! * a[13]! - a[12]! * a[1]! * a[11]! + a[12]! * a[3]! * a[9]!;
  r[13] = a[0]! * a[9]! * a[14]! - a[0]! * a[10]! * a[13]! - a[8]! * a[1]! * a[14]! + a[8]! * a[2]! * a[13]! + a[12]! * a[1]! * a[10]! - a[12]! * a[2]! * a[9]!;
  r[2] = a[1]! * a[6]! * a[15]! - a[1]! * a[7]! * a[14]! - a[5]! * a[2]! * a[15]! + a[5]! * a[3]! * a[14]! + a[13]! * a[2]! * a[7]! - a[13]! * a[3]! * a[6]!;
  r[6] = -a[0]! * a[6]! * a[15]! + a[0]! * a[7]! * a[14]! + a[4]! * a[2]! * a[15]! - a[4]! * a[3]! * a[14]! - a[12]! * a[2]! * a[7]! + a[12]! * a[3]! * a[6]!;
  r[10] = a[0]! * a[5]! * a[15]! - a[0]! * a[7]! * a[13]! - a[4]! * a[1]! * a[15]! + a[4]! * a[3]! * a[13]! + a[12]! * a[1]! * a[7]! - a[12]! * a[3]! * a[5]!;
  r[14] = -a[0]! * a[5]! * a[14]! + a[0]! * a[6]! * a[13]! + a[4]! * a[1]! * a[14]! - a[4]! * a[2]! * a[13]! - a[12]! * a[1]! * a[6]! + a[12]! * a[2]! * a[5]!;
  r[3] = -a[1]! * a[6]! * a[11]! + a[1]! * a[7]! * a[10]! + a[5]! * a[2]! * a[11]! - a[5]! * a[3]! * a[10]! - a[9]! * a[2]! * a[7]! + a[9]! * a[3]! * a[6]!;
  r[7] = a[0]! * a[6]! * a[11]! - a[0]! * a[7]! * a[10]! - a[4]! * a[2]! * a[11]! + a[4]! * a[3]! * a[10]! + a[8]! * a[2]! * a[7]! - a[8]! * a[3]! * a[6]!;
  r[11] = -a[0]! * a[5]! * a[11]! + a[0]! * a[7]! * a[9]! + a[4]! * a[1]! * a[11]! - a[4]! * a[3]! * a[9]! - a[8]! * a[1]! * a[7]! + a[8]! * a[3]! * a[5]!;
  r[15] = a[0]! * a[5]! * a[10]! - a[0]! * a[6]! * a[9]! - a[4]! * a[1]! * a[10]! + a[4]! * a[2]! * a[9]! + a[8]! * a[1]! * a[6]! - a[8]! * a[2]! * a[5]!;
  const det = a[0]! * r[0]! + a[1]! * r[4]! + a[2]! * r[8]! + a[3]! * r[12]!;
  for (let i = 0; i < 16; i++) out[i] = r[i]! / det;
}
