// Light from lamps around the camera: textures seen from above (as the sun's shadow map, shadow.ts, but straight
// down), into which every lamp draws its pool of light, a soft disc, added up where pools overlap: a fine one RADIUS m
// each way around the camera, and a coarse one FAR m each way (the fine cells' reach), so streets far off still glow.
// The ground, buildings, cars and people then read them (LAMP_GLSL's lamplight) at where they are (the fine one where
// it reaches, fading into the coarse one at its edge), less the higher above the ground they are, and add it to what
// lights them; a lamp's head itself is a glowing point (drawHeads). Lamps come on with dusk (light.ts u_lamps). Holds
// GPU handles only.

import type { Frame } from "./flat-layer.ts";

/** Texels across each map, and the ground each covers around its center (m, each way). */
const SIZE = 1024, FAR_SIZE = 2048;
export const LAMP_RADIUS = 260;
const FAR = 3000;
/** A street lamp's pool: its radius (m) and colour (warm-white LED, ~3000 K) at full strength. */
const POOL = 15;
const LAMP_COLOR = [1.0, 0.8, 0.55];
/** How high above the ground (m) their light is gone (a pool lights the street, and walls up to about the lamps). */
const REACH_UP = 14;
const LAMP_UNIT = 6, FAR_UNIT = 7;
/** Floats per lamp in the instance buffer: x, y, z (view frame). */
const STRIDE = 3;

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
  vec3 l = texture(u_lampFar, far).rgb;
  if (near > 0.0) l = mix(l, texture(u_lampMap, uv).rgb, near);
  return l * up * u_lampOn;
}`;

const POOL_VERTEX = `#version 300 es
uniform vec3 u_center;    // the map's center (x, y), half its width (m)
in vec2 a_corner;         // −1..1
in vec3 i_lamp;
out vec2 v_at;
void main() {
  v_at = a_corner;
  gl_Position = vec4((i_lamp.xy + a_corner * ${POOL.toFixed(1)} - u_center.xy) / u_center.z, 0.0, 1.0);
}`;

const POOL_FRAGMENT = `#version 300 es
precision highp float;
uniform vec3 u_color;
in vec2 v_at;
out vec4 color;
void main() {
  float d2 = dot(v_at, v_at);
  if (d2 >= 1.0) discard;
  float f = (1.0 - d2) * (1.0 - d2);
  color = vec4(u_color * f, 1.0);
}`;

const HEAD_VERTEX = `#version 300 es
uniform mat4 u_view;
uniform vec3 u_eye;
uniform float u_px;       // pixels a head 1 m away spans
in vec3 i_lamp;
void main() {
  gl_Position = u_view * vec4(i_lamp, 1.0);
  gl_PointSize = clamp(u_px / distance(i_lamp, u_eye), 2.0, 48.0);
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
  /** Adds a cell's lamps (cell frame x, y, z interleaved), placed by its cell → view `model`. */
  add(lamps: Float32Array, model: Float32Array): void;
  /** Draws the map from the lamps gathered; on: how far lamps are on (0..1), ground: the ground's height under the camera. */
  end(on: number, ground: number): void;
  /** Sets LAMP_GLSL's uniforms on the program in use. */
  bind(p: WebGLProgram): void;
  /** Draws the lamps' heads, glowing (after the scene, blended, depth tested). */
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
  const uCenter = gl.getUniformLocation(pools, "u_center"), uPoolColor = gl.getUniformLocation(pools, "u_color");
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
    const i = gl.getAttribLocation(p, "i_lamp");
    gl.bindBuffer(gl.ARRAY_BUFFER, instances);
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, 3, gl.FLOAT, false, STRIDE * 4, 0);
    if (quad) gl.vertexAttribDivisor(i, 1);
    gl.bindVertexArray(null);
    return v;
  };
  const poolVao = vao(pools, true), headVao = vao(heads, false);

  let data = new Float32Array(STRIDE * 1024), count = 0, cx = 0, cy = 0, lampOn = 0, groundZ = 0;
  const viewport = new Int32Array(4);
  const locations = new WeakMap<WebGLProgram, (WebGLUniformLocation | null)[]>();
  const reach = FAR + POOL;
  /** Draws every lamp's pool into a map covering `radius` m each way. */
  const fill = (t: { fb: WebGLFramebuffer; size: number }, radius: number) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
    gl.viewport(0, 0, t.size, t.size);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (count === 0) return;
    gl.useProgram(pools);
    gl.uniform3f(uCenter, cx, cy, radius);
    gl.uniform3fv(uPoolColor, LAMP_COLOR);
    gl.bindVertexArray(poolVao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    gl.bindVertexArray(null);
  };

  return {
    begin(x, y) {
      [cx, cy, count] = [x, y, 0];
    },
    add(lamps, m) {
      for (let i = 0; i < lamps.length; i += 3) {
        const a = lamps[i]!, b = lamps[i + 1]!, c = lamps[i + 2]!;
        const x = m[0]! * a + m[4]! * b + m[8]! * c + m[12]!, y = m[1]! * a + m[5]! * b + m[9]! * c + m[13]!;
        if (Math.abs(x - cx) > reach || Math.abs(y - cy) > reach) continue;
        if (data.length < STRIDE * (count + 1)) {
          const grown = new Float32Array(2 * data.length);
          grown.set(data);
          data = grown;
        }
        data.set([x, y, m[2]! * a + m[6]! * b + m[10]! * c + m[14]!], STRIDE * count++);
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
      gl.uniform3fv(uHeadColor, LAMP_COLOR);
      gl.uniform1f(uAlpha, lampOn);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      gl.depthMask(false);
      gl.bindVertexArray(headVao);
      gl.drawArrays(gl.POINTS, 0, count);
      gl.bindVertexArray(null);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    },
  };
}
