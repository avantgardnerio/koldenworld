// The sun's shadows near the camera: one depth map seen from the sun (orthographic), over the ground SHADOW_RADIUS m
// around a point a little ahead of the camera, drawn each frame from the buildings and trees there (their drawDepth);
// the ground, buildings and trees then read it (SHADOW_GLSL's sunlit) to take the sun's direct light away where
// something stands between them and the sun, soft-edged, fading out toward the map's edge. A low sun stretches the map
// along its azimuth on the ground, so golden hour's long shadows still fit.

import { frustumPlanes, type Planes } from "./frustum.ts";

/** Texels across the map. */
const SIZE = 2048;
/** Ground covered around its center (m, each way). */
export const SHADOW_RADIUS = 200;
/** How far ahead of the camera, along the ground, its center is (m). */
const AHEAD = 0.5 * SHADOW_RADIUS;
/** The tallest caster it's sized for, m above the ground under the camera, and how far toward the sun casters reach. */
const TALLEST = 150, SUNWARD = 1500;
/** The sun's lowest elevation for shadows (radians): lower, they'd stretch toward infinity. */
const MIN_SUN = 2 * Math.PI / 180;
/** No shadows from higher than this above the ground (m): the map couldn't cover what's in view. */
export const SHADOW_CEILING = 1500;
const SHADOW_UNIT = 5;

/** Read by receivers: v_world (view frame) and its normal give how much of the sun's direct light reaches it (0..1). */
export const SHADOW_GLSL = `
uniform highp sampler2DShadow u_shadowMap;
uniform mat4 u_shadowMatrix;  // view frame → the map's texture coordinates and depth
uniform bool u_shadows;
uniform float u_shadowTexel;  // m per texel across the map
float sunlit(vec3 world, vec3 n) {
  if (!u_shadows) return 1.0;
  // Pushed off the surface along its normal (a texel and a half) so it doesn't shadow itself.
  vec4 s = u_shadowMatrix * vec4(world + n * 1.5 * u_shadowTexel, 1.0);
  vec2 edge = abs(s.xy - 0.5) * 2.0;
  float fade = smoothstep(0.8, 1.0, max(edge.x, edge.y));
  if (fade >= 1.0 || s.z >= 1.0) return 1.0;
  // Five filtered taps (each a 2 × 2 compare): soft edges, a couple of texels wide.
  vec2 t = vec2(1.2 / ${SIZE}.0);
  float lit = texture(u_shadowMap, s.xyz) + texture(u_shadowMap, vec3(s.xy + vec2(t.x, t.y), s.z))
    + texture(u_shadowMap, vec3(s.xy + vec2(-t.x, t.y), s.z)) + texture(u_shadowMap, vec3(s.xy + vec2(t.x, -t.y), s.z))
    + texture(u_shadowMap, vec3(s.xy - t, s.z));
  return mix(lit / 5.0, 1.0, fade);
}`;

/**
 * Things posed and drawn later in the frame than the map (cars, people) cast as they were drawn the frame before: each
 * renderer keeps its draws' instances (keep) and registers a replay (castLastFrame), which draws those kept that frame.
 */
export type Replay = (light: Float32Array, frame: number) => void;
const replays = new WeakMap<WebGL2RenderingContext, Replay[]>();

export function castLastFrame(gl: WebGL2RenderingContext, replay: Replay): void {
  let r = replays.get(gl);
  if (!r) replays.set(gl, r = []);
  r.push(replay);
}

/** One instanced draw's instances over a frame (its draws that frame, appended), for its shadows the frame after. */
export interface Kept {
  data: Float32Array;
  length: number;  // floats
  frame: number;
}

export function kept(): Kept {
  return { data: new Float32Array(0), length: 0, frame: -1 };
}

/** Appends a draw's instances to k for `frame` (starting over on a new frame). */
export function keep(k: Kept, frame: number, src: Float32Array): void {
  if (k.frame !== frame) [k.frame, k.length] = [frame, 0];
  if (k.data.length < k.length + src.length) {
    const grown = new Float32Array(Math.max(2 * k.data.length, k.length + src.length));
    grown.set(k.data.subarray(0, k.length));
    k.data = grown;
  }
  k.data.set(src, k.length);
  k.length += src.length;
}

export interface Shadows {
  /** Whether the map holds this frame's shadows. */
  on: boolean;
  /** Counts maps drawn: what Kept instances belong to. */
  frame: number;
  /** View frame → the map's clip space, this frame. */
  light: Float32Array;
  /** Its planes, for picking the casters to draw. */
  planes: Planes;
  /**
   * Starts this frame's map: the sun (toward it, view frame, any length), the ground's height under the camera (view
   * frame z), the camera's height and its forward. False (and `on` false) when there are no shadows to draw.
   */
  begin(sun: readonly number[], ground: number, eyeZ: number, forward: readonly number[]): boolean;
  /** Ends it, after the last frame's cars and people (castLastFrame): the framebuffer and viewport back as they were. */
  end(): void;
  /** Sets SHADOW_GLSL's uniforms on the program in use. */
  bind(p: WebGLProgram): void;
}

export function createShadows(gl: WebGL2RenderingContext): Shadows {
  const map = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0 + SHADOW_UNIT);
  gl.bindTexture(gl.TEXTURE_2D, map);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SIZE, SIZE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
  gl.activeTexture(gl.TEXTURE0);
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, map, 0);
  gl.drawBuffers([gl.NONE]);
  gl.readBuffer(gl.NONE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  const light = new Float32Array(16), texture = new Float32Array(16);
  let texel = 1, previous: WebGLFramebuffer | null = null;
  const viewport = new Int32Array(4);
  const locations = new WeakMap<WebGLProgram, (WebGLUniformLocation | null)[]>();

  const shadows: Shadows = {
    on: false,
    frame: 0,
    light,
    planes: frustumPlanes(light),
    begin(sun, ground, eyeZ, forward) {
      shadows.frame++;
      const len = Math.hypot(sun[0]!, sun[1]!, sun[2]!);
      shadows.on = len > 0 && eyeZ - ground < SHADOW_CEILING;
      if (!shadows.on) return false;
      // Toward the sun, no lower than MIN_SUN; across it (level), and the third axis.
      let [sx, sy, sz] = [sun[0]! / len, sun[1]! / len, sun[2]! / len];
      if (sz < Math.sin(MIN_SUN)) {
        const h = Math.hypot(sx, sy) || 1, c = Math.cos(MIN_SUN);
        [sx, sy, sz] = [sx / h * c, sy / h * c, Math.sin(MIN_SUN)];
      }
      const level = Math.hypot(sx, sy);
      const ax = level > 1e-3 ? [-sy / level, sx / level, 0] : [1, 0, 0];
      const ay = [sy * ax[2]! - sz * ax[1]!, sz * ax[0]! - sx * ax[2]!, sx * ax[1]! - sy * ax[0]!];
      const az = [sx, sy, sz];
      // The box it covers: the ground around a point ahead of the camera, up to the tallest caster; its extent on each axis.
      const fl = Math.hypot(forward[0]!, forward[1]!) || 1;
      const cx = (forward[0]! / fl) * AHEAD, cy = (forward[1]! / fl) * AHEAD;
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (const dx of [-1, 1]) for (const dy of [-1, 1]) for (const z of [ground - 20, ground + TALLEST]) {
        const p = [cx + dx * SHADOW_RADIUS, cy + dy * SHADOW_RADIUS, z];
        [ax, ay, az].forEach((a, i) => {
          const d = a[0]! * p[0]! + a[1]! * p[1]! + a[2]! * p[2]!;
          lo[i] = Math.min(lo[i]!, d);
          hi[i] = Math.max(hi[i]!, d);
        });
      }
      hi[2]! += SUNWARD;
      // Orthographic: x and y across the box to −1..1; depth from the sunward end (−1) to the far one (1).
      const hx = (hi[0]! - lo[0]!) / 2, hy = (hi[1]! - lo[1]!) / 2, zr = hi[2]! - lo[2]!;
      const mx = (hi[0]! + lo[0]!) / 2, my = (hi[1]! + lo[1]!) / 2;
      light.fill(0);
      for (let k = 0; k < 3; k++) {
        light[4 * k] = ax[k]! / hx;
        light[4 * k + 1] = ay[k]! / hy;
        light[4 * k + 2] = -2 * az[k]! / zr;
      }
      light[12] = -mx / hx;
      light[13] = -my / hy;
      light[14] = (hi[2]! + lo[2]!) / zr;
      light[15] = 1;
      // The texture's: clip space's −1..1 to 0..1.
      for (let c = 0; c < 4; c++) for (let r = 0; r < 3; r++) texture[4 * c + r] = 0.5 * light[4 * c + r]! + 0.5 * light[4 * c + 3]!;
      for (let c = 0; c < 4; c++) texture[4 * c + 3] = light[4 * c + 3]!;
      texel = (2 * Math.max(hx, hy)) / SIZE;
      shadows.planes = frustumPlanes(light);

      previous = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
      viewport.set(gl.getParameter(gl.VIEWPORT) as Int32Array);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.viewport(0, 0, SIZE, SIZE);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      // Slope-scaled, so surfaces the sun grazes don't shadow themselves.
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(2, 4);
      return true;
    },
    end() {
      for (const replay of replays.get(gl) ?? []) replay(light, shadows.frame - 1);
      gl.bindVertexArray(null);
      gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.bindFramebuffer(gl.FRAMEBUFFER, previous);
      gl.viewport(viewport[0]!, viewport[1]!, viewport[2]!, viewport[3]!);
    },
    bind(p) {
      let l = locations.get(p);
      if (!l) locations.set(p, l = ["u_shadowMap", "u_shadowMatrix", "u_shadows", "u_shadowTexel"].map((n) => gl.getUniformLocation(p, n)));
      gl.activeTexture(gl.TEXTURE0 + SHADOW_UNIT);
      gl.bindTexture(gl.TEXTURE_2D, map);
      gl.activeTexture(gl.TEXTURE0);
      gl.uniform1i(l[0]!, SHADOW_UNIT);
      gl.uniformMatrix4fv(l[1]!, false, texture);
      gl.uniform1i(l[2]!, shadows.on ? 1 : 0);
      gl.uniform1f(l[3]!, texel);
    },
  };
  return shadows;
}

/** A depth-only program over a_pos at location 0 (and whatever else `vertex` declares, bound by `attributes`). */
export function depthProgram(gl: WebGL2RenderingContext, vertex: string, attributes: string[]): WebGLProgram {
  const shader = (type: GLenum, source: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`shader: ${gl.getShaderInfoLog(s)}`);
    return s;
  };
  const p = gl.createProgram();
  gl.attachShader(p, shader(gl.VERTEX_SHADER, vertex));
  gl.attachShader(p, shader(gl.FRAGMENT_SHADER, "#version 300 es\nprecision mediump float;\nvoid main() {}"));
  attributes.forEach((name, i) => { if (name) gl.bindAttribLocation(p, i, name); });
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`program: ${gl.getProgramInfoLog(p)}`);
  return p;
}
