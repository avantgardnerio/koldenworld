// Light from lamps around the camera: textures seen from above (as the sun's shadow map, shadow.ts, but straight
// down), into which every light (street lamps, shop windows, porch lights: LIGHT) draws its pool, a soft disc of its
// kind's size and colour, added up where pools overlap: a fine one RADIUS m
// each way around the camera, and a coarse one FAR m each way (the fine cells' reach), so streets far off still glow.
// The ground, buildings, cars and people then read them (LAMP_GLSL's lamplight) at where they are (the fine one where
// it reaches, fading into the coarse one at its edge), less the higher above the ground they are, and add it to what
// lights them; a lamp's head itself is a glowing point (drawHeads). Lamps come on with dusk (light.ts u_lamps). Holds
// GPU handles only.

import { GLOW_STRIDE } from "@game/world";
import type { Frame } from "./flat-layer.ts";

/** Texels across each map, and the ground each covers around its center (m, each way). */
const SIZE = 1024, FAR_SIZE = 2048;
export const LAMP_RADIUS = 260;
const FAR = 3000;
/** The coarse map fades out from this share of the way to its edge: from SKY_FADE[0] m, gone at FAR (solid-layer's
 * ground skyglow fading in over the same). */
const FAR_FADE = 0.8;
export const SKY_FADE: [number, number] = [FAR_FADE * FAR, FAR];
/** The maps hold light at 1 / HEADROOM of its strength, so it can add up past 1 (a headlight's, on a lamp's pool). */
const HEADROOM = 3;
/** A city's skyglow at full strength, the same near (here) and far (solid-layer's ground). */
export const SKYGLOW = [0.12, 0.1, 0.085];
/**
 * The kinds of light, each how far (m) its light reaches past its shape (a point's: its pool's radius) and its colour
 * at full strength: a street lamp's (warm-white LED, ~3000 K; its head glows: drawHeads), a shop's window spilling
 * across the sidewalk, a porch light (an incandescent's amber), a building's lit windows all round it, a car's
 * headlights (cool white) down the road ahead, a flashlight's beam (an LED's, tighter). A beam's radius is how wide
 * it starts (m to either side, at its lamps: BEAMS for the rest).
 */
export const LIGHT = { street: 0, shop: 1, porch: 2, building: 3, headlight: 4, sky: 5, flashlight: 6 } as const;
const KINDS = [
  { radius: 15, color: [1.0, 0.8, 0.55] },
  { radius: 9, color: [0.95, 0.82, 0.6] },
  { radius: 5, color: [0.75, 0.52, 0.3] },
  { radius: 7, color: [0.34, 0.26, 0.17] },
  { radius: 0.9, color: [2.4, 2.3, 2.0] },
  // A city's skyglow (its lights off the sky, back down on everything): over a cell, by how built up it is; its
  // radius here how far it blends into the next cell's.
  { radius: 150, color: SKYGLOW },
  { radius: 0.2, color: [2.2, 2.25, 2.3] },
];
/** Skyglow: a fine cell's half-width (m: an S2 level-13 cell, ~1.27 km²), and the share built over at full glow. */
const CELL_HALF = 563, BUILT_FULL = 0.35;
/**
 * Beams on the ground, cones: from this far ahead of where they're from (m: a car's middle to its nose; someone's
 * middle to their hand), this long, this wide at the far end. A car's headlights, a flashlight's.
 */
export const BEAMS = {
  headlight: { from: 2.2, length: 24, width: 11 },
  flashlight: { from: 0.4, length: 35, width: 7 },
};
const POOL = Math.max(...KINDS.map((k) => k.radius));
const STREET_COLOR = KINDS[LIGHT.street]!.color;
/** How high above the ground (m) their light is gone (a pool lights the street, and walls up to about the lamps). */
const REACH_UP = 14;
const LAMP_UNIT = 6, FAR_UNIT = 7;
/** How far a cell's lights can be from its frame's origin (m): a fine cell's half diagonal, and some. */
const CELL_SPAN = 1200;
/**
 * Floats per light in the instance buffer: x, y, z (view frame), kind (LIGHT); its shape, a box (half its length as a
 * vector, half its width: a point's all 0), and how bright (0..1).
 */
const STRIDE = 8;
/** The longest a box's half-length can be (m), for the cells' reach. */
const LONGEST = 150;

/** Read by receivers: how much lamplight reaches a point (view frame), rgb, to multiply its surface by and add. */
export const LAMP_GLSL = `
uniform sampler2D u_lampMap;
uniform sampler2D u_lampFar;
uniform vec4 u_lampArea;  // the maps' center (view frame x, y), 1 / the fine one's width (m), the ground's height under the camera
uniform float u_lampFarScale;  // 1 / the coarse one's width (m)
uniform float u_lampOn;   // 0..1
vec3 lamplight(vec3 world) {
  if (u_lampOn <= 0.0) return vec3(0.0);
  vec2 d = world.xy - u_lampArea.xy, uv = d * u_lampArea.z + 0.5, far = d * u_lampFarScale + 0.5;
  if (any(lessThan(far, vec2(0.0))) || any(greaterThan(far, vec2(1.0)))) return vec3(0.0);
  float up = clamp(1.0 - (world.z - u_lampArea.w) / ${REACH_UP.toFixed(1)}, 0.0, 1.0);
  vec2 edge = abs(uv - 0.5) * 2.0;
  float near = 1.0 - smoothstep(0.8, 1.0, max(edge.x, edge.y));
  // The coarse map fades out toward its edge (into the ground's own skyglow there: solid-layer's a_glow).
  vec2 farEdge = abs(far - 0.5) * 2.0;
  vec3 l = texture(u_lampFar, far).rgb * (1.0 - smoothstep(${FAR_FADE.toFixed(2)}, 1.0, max(farEdge.x, farEdge.y)));
  if (near > 0.0) l = mix(l, texture(u_lampMap, uv).rgb, near);
  l *= ${HEADROOM.toFixed(1)};  // stored at 1 / HEADROOM of its strength
  return l * up * u_lampOn;
}`;

// A light's quad covers its box and its reach past it; each texel, how far it is outside the box (a rounded box's
// distance), its light falling off over the reach.
const POOL_VERTEX = `#version 300 es
uniform vec3 u_center;    // the map's center (x, y), half its width (m)
uniform vec4 u_kinds[${KINDS.length}];  // per kind: colour, reach
uniform bool u_coarse;    // drawing the coarse map
in vec2 a_corner;         // −1..1
in vec4 i_lamp;           // x, y, z, kind
in vec4 i_shape;          // half-length vector, half-width, brightness
out vec2 v_at;            // m from the center, along and across the box
flat out vec3 v_box;      // half-length, half-width, reach
flat out float v_mode;    // 1: a headlight's beam (a cone down the box); 2: skyglow (blending into the next box's)
out vec3 v_color;
void main() {
  vec4 k = u_kinds[int(i_lamp.w)];
  v_mode = i_lamp.w == ${LIGHT.headlight}.0 || i_lamp.w == ${LIGHT.flashlight}.0 ? 1.0 : i_lamp.w == ${LIGHT.sky}.0 ? 2.0 : 0.0;
  // The coarse map has only street lamps and skyglow: the rest are details, near only.
  if (u_coarse && i_lamp.w != ${LIGHT.street}.0 && i_lamp.w != ${LIGHT.sky}.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float len = length(i_shape.xy);
  vec2 u = len > 0.0 ? i_shape.xy / len : vec2(1.0, 0.0), n = vec2(-u.y, u.x);
  v_box = vec3(len, i_shape.z, k.w);
  v_at = a_corner * (v_box.xy + k.w);
  v_color = k.rgb * i_shape.w / ${HEADROOM.toFixed(1)};
  vec2 at = i_lamp.xy + u * v_at.x + n * v_at.y;
  gl_Position = vec4((at - u_center.xy) / u_center.z, 0.0, 1.0);
}`;

const POOL_FRAGMENT = `#version 300 es
precision highp float;
in vec2 v_at;
flat in vec3 v_box;
flat in float v_mode;
in vec3 v_color;
out vec4 color;
void main() {
  if (v_mode > 1.5) {
    // Across each edge, down from 1 to 0 over the reach either side of it: next to a neighbour's, they add up to 1.
    vec2 e = 1.0 - smoothstep(-v_box.z, v_box.z, abs(v_at) - v_box.xy);
    color = vec4(v_color * e.x * e.y, 1.0);
    return;
  }
  if (v_mode > 0.5) {
    // From the nose (u 0) down the road (u 1): widening from the lamps' width to the box's, soft at the sides,
    // fading with distance.
    float u = (v_at.x + v_box.x) / (2.0 * v_box.x);
    if (u <= 0.0 || u >= 1.0) discard;
    float t = abs(v_at.y) / mix(v_box.z, v_box.y, u);  // a beam's reach: how wide it starts
    if (t >= 1.0) discard;
    color = vec4(v_color * (1.0 - smoothstep(0.45, 1.0, t)) * pow(1.0 - u, 1.4) * smoothstep(0.0, 0.06, u), 1.0);
    return;
  }
  float t = length(max(abs(v_at) - v_box.xy, 0.0)) / v_box.z;
  if (t >= 1.0) discard;
  float f = (1.0 - t * t) * (1.0 - t * t);
  color = vec4(v_color * f, 1.0);
}`;

// Only street lamps have heads to see: the rest are put off screen.
const HEAD_VERTEX = `#version 300 es
uniform mat4 u_view;
uniform vec3 u_eye;
uniform float u_px;       // pixels a head 1 m away spans
in vec4 i_lamp;
void main() {
  gl_Position = i_lamp.w == ${LIGHT.street}.0 ? u_view * vec4(i_lamp.xyz, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
  gl_PointSize = clamp(u_px / distance(i_lamp.xyz, u_eye), 2.0, 48.0);
}`;

const HEAD_FRAGMENT = `#version 300 es
precision highp float;
uniform vec3 u_color;
uniform float u_alpha;
out vec4 color;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  if (r > 1.0) discard;
  color = vec4(mix(vec3(1.0), u_color, r), u_alpha * (1.0 - smoothstep(0.3, 1.0, r)));
}`;

function program(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`lamplight shader: ${gl.getShaderInfoLog(s)}`);
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`lamplight program: ${gl.getProgramInfoLog(p)}`);
  return p;
}

export interface Lamplight {
  /** Starts gathering this frame's lamps around (x, y), the camera (view frame). */
  begin(x: number, y: number): void;
  /** Adds a cell's lights of a kind (LIGHT; cell frame x, y, z interleaved), placed by its cell → view `model`. */
  add(lamps: Float32Array, model: Float32Array, kind?: number): void;
  /** Adds a cell's buildings' glows (world buildingGlows: GLOW_STRIDE floats each), placed by `model`. */
  addGlows(glows: Float32Array, model: Float32Array): void;
  /** Adds a car's headlights' beam: the car's middle (x, y, z) and level forward (unit x, y), in the view frame. */
  /** …a flashlight's, `scale` of its length and brightness (a lower mode). */
  addBeam(x: number, y: number, z: number, fx: number, fy: number, kind?: "headlight" | "flashlight", scale?: number): void;
  /** Adds a fine cell's skyglow, placed by its cell → view `model`: `built`, the ground its buildings cover (m²). */
  addSky(model: Float32Array, built: number): void;
  /** Draws the map from the lamps gathered; on: how far lamps are on (0..1), ground: the ground's height under the camera. */
  end(on: number, ground: number): void;
  /** Sets LAMP_GLSL's uniforms on the program in use. */
  bind(p: WebGLProgram): void;
  /** Draws the lamps' heads, glowing (after the scene, before the clouds: blended, depth tested and written). */
  drawHeads(f: Frame, heightPx: number): void;
}

export function createLamplight(gl: WebGL2RenderingContext): Lamplight {
  const target = (size: number) => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, size, size);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { texture: t, fb, size };
  };
  const near = target(SIZE), far = target(FAR_SIZE);
  gl.bindTexture(gl.TEXTURE_2D, null);

  const pools = program(gl, POOL_VERTEX, POOL_FRAGMENT), heads = program(gl, HEAD_VERTEX, HEAD_FRAGMENT);
  const uCenter = gl.getUniformLocation(pools, "u_center"), uKinds = gl.getUniformLocation(pools, "u_kinds");
  const uCoarse = gl.getUniformLocation(pools, "u_coarse");
  const kinds = new Float32Array(KINDS.flatMap((k) => [...k.color, k.radius]));
  const hu = (n: string) => gl.getUniformLocation(heads, n);
  const uView = hu("u_view"), uEye = hu("u_eye"), uPx = hu("u_px"), uHeadColor = hu("u_color"), uAlpha = hu("u_alpha");
  const corners = gl.createBuffer(), instances = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, corners);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const vao = (p: WebGLProgram, quad: boolean) => {
    const v = gl.createVertexArray();
    gl.bindVertexArray(v);
    if (quad) {
      const a = gl.getAttribLocation(p, "a_corner");
      gl.bindBuffer(gl.ARRAY_BUFFER, corners);
      gl.enableVertexAttribArray(a);
      gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, instances);
    for (const [name, offset] of quad ? [["i_lamp", 0], ["i_shape", 16]] as const : [["i_lamp", 0]] as const) {
      const i = gl.getAttribLocation(p, name);
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, STRIDE * 4, offset);
      if (quad) gl.vertexAttribDivisor(i, 1);
    }
    gl.bindVertexArray(null);
    return v;
  };
  const poolVao = vao(pools, true), headVao = vao(heads, false);

  let data = new Float32Array(STRIDE * 1024), count = 0, cx = 0, cy = 0, lampOn = 0, groundZ = 0;
  const viewport = new Int32Array(4);
  const locations = new WeakMap<WebGLProgram, (WebGLUniformLocation | null)[]>();
  const reach = FAR + POOL;
  /** Room for one more light. */
  const room = () => {
    if (data.length >= STRIDE * (count + 1)) return;
    const grown = new Float32Array(2 * data.length);
    grown.set(data);
    data = grown;
  };
  /** Whether a cell's lights are all out of reach (its origin farther than they could be from it). */
  const outOfReach = (m: Float32Array) => Math.abs(m[12]! - cx) > reach + CELL_SPAN || Math.abs(m[13]! - cy) > reach + CELL_SPAN;
  /** Draws every lamp's pool into a map covering `radius` m each way. */
  const fill = (t: { fb: WebGLFramebuffer; size: number }, radius: number) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
    gl.viewport(0, 0, t.size, t.size);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (count === 0) return;
    gl.useProgram(pools);
    gl.uniform3f(uCenter, cx, cy, radius);
    gl.uniform4fv(uKinds, kinds);
    gl.uniform1i(uCoarse, t === far ? 1 : 0);
    gl.bindVertexArray(poolVao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    gl.bindVertexArray(null);
  };

  return {
    begin(x, y) {
      [cx, cy, count] = [x, y, 0];
    },
    add(lamps, m, kind = LIGHT.street) {
      if (outOfReach(m)) return;
      for (let i = 0; i < lamps.length; i += 3) {
        const a = lamps[i]!, b = lamps[i + 1]!, c = lamps[i + 2]!;
        const x = m[0]! * a + m[4]! * b + m[8]! * c + m[12]!, y = m[1]! * a + m[5]! * b + m[9]! * c + m[13]!;
        if (Math.abs(x - cx) > reach || Math.abs(y - cy) > reach) continue;
        room();
        data.set([x, y, m[2]! * a + m[6]! * b + m[10]! * c + m[14]!, kind, 0, 0, 0, 1], STRIDE * count++);
      }
    },
    addBeam(x, y, z, fx, fy, kind = "headlight", scale = 1) {
      if (Math.abs(x - cx) > reach || Math.abs(y - cy) > reach) return;
      room();
      const b = BEAMS[kind], half = (b.length * scale) / 2, ahead = b.from + half;
      data.set([x + fx * ahead, y + fy * ahead, z, LIGHT[kind], fx * half, fy * half, (b.width * scale) / 2, scale], STRIDE * count++);
    },
    addSky(m, built) {
      const glow = Math.min(1, built / (4 * CELL_HALF * CELL_HALF) / BUILT_FULL);
      if (glow <= 0 || outOfReach(m)) return;
      room();
      const ex = m[0]!, ey = m[1]!, el = Math.hypot(ex, ey) || 1;
      data.set([m[12]!, m[13]!, m[14]!, LIGHT.sky, (ex / el) * CELL_HALF, (ey / el) * CELL_HALF, CELL_HALF, glow], STRIDE * count++);
    },
    addGlows(glows, m) {
      if (outOfReach(m)) return;
      for (let i = 0; i < glows.length; i += GLOW_STRIDE) {
        const a = glows[i]!, b = glows[i + 1]!, c = glows[i + 2]!, ha = glows[i + 3]!, hb = glows[i + 4]!;
        const x = m[0]! * a + m[4]! * b + m[8]! * c + m[12]!, y = m[1]! * a + m[5]! * b + m[9]! * c + m[13]!;
        if (Math.abs(x - cx) > reach + LONGEST || Math.abs(y - cy) > reach + LONGEST) continue;
        room();
        data.set([
          x, y, m[2]! * a + m[6]! * b + m[10]! * c + m[14]!, LIGHT.building,
          m[0]! * ha + m[4]! * hb, m[1]! * ha + m[5]! * hb, glows[i + 5]!, glows[i + 6]!,
        ], STRIDE * count++);
      }
    },
    end(on, ground) {
      [lampOn, groundZ] = [on, ground];
      if (on <= 0) return;
      gl.bindBuffer(gl.ARRAY_BUFFER, instances);
      gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, STRIDE * count), gl.DYNAMIC_DRAW);
      const previous = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
      viewport.set(gl.getParameter(gl.VIEWPORT) as Int32Array);
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      fill(near, LAMP_RADIUS);
      fill(far, FAR);
      gl.disable(gl.BLEND);
      gl.enable(gl.DEPTH_TEST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, previous);
      gl.viewport(viewport[0]!, viewport[1]!, viewport[2]!, viewport[3]!);
    },
    bind(p) {
      let l = locations.get(p);
      if (!l) {
        locations.set(p, l = ["u_lampMap", "u_lampFar", "u_lampArea", "u_lampFarScale", "u_lampOn"].map((n) => gl.getUniformLocation(p, n)));
      }
      gl.activeTexture(gl.TEXTURE0 + LAMP_UNIT);
      gl.bindTexture(gl.TEXTURE_2D, near.texture);
      gl.activeTexture(gl.TEXTURE0 + FAR_UNIT);
      gl.bindTexture(gl.TEXTURE_2D, far.texture);
      gl.activeTexture(gl.TEXTURE0);
      gl.uniform1i(l[0]!, LAMP_UNIT);
      gl.uniform1i(l[1]!, FAR_UNIT);
      gl.uniform4f(l[2]!, cx, cy, 1 / (2 * LAMP_RADIUS), groundZ);
      gl.uniform1f(l[3]!, 1 / (2 * FAR));
      gl.uniform1f(l[4]!, lampOn);
    },
    drawHeads(f, heightPx) {
      if (lampOn <= 0 || count === 0) return;
      gl.useProgram(heads);
      gl.uniformMatrix4fv(uView, false, f.view);
      gl.uniform3f(uEye, f.eye[0], f.eye[1], f.eye[2]);
      gl.uniform1f(uPx, 0.5 * heightPx);
      gl.uniform3fv(uHeadColor, STREET_COLOR);
      gl.uniform1f(uAlpha, lampOn);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      // Depth written: the clouds (drawn after, depth tested) don't cover a head in front of them.
      gl.bindVertexArray(headVao);
      gl.drawArrays(gl.POINTS, 0, count);
      gl.bindVertexArray(null);
      gl.disable(gl.BLEND);
    },
  };
}
