// Aviation lights (world beacons.ts) at night: red points on the tall buildings' tops, sized by distance, flashing
// about every two seconds (an L-864's 30 a minute, on a third of the time) in real time, a building's lights together
// (their phase by where they are, to 60 m), its neighbours' not. Gathered every frame from the cells near (view frame)
// and drawn after the scene, before the clouds: blended, depth tested and written (so clouds behind don't cover them).
// Holds GPU handles only.

import type { Frame } from "./flat-layer.ts";

/** Seconds a flash cycle takes, and the share of it lit. */
const PERIOD = 2, LIT = 0.35;
const RED = [1.0, 0.12, 0.08];

const VERTEX = `#version 300 es
uniform mat4 u_view;
uniform vec3 u_eye;
uniform float u_px;      // pixels a light 1 m away spans
uniform float u_time;    // s
in vec3 i_light;
out float v_on;
void main() {
  gl_Position = u_view * vec4(i_light, 1.0);
  gl_PointSize = clamp(u_px / distance(i_light, u_eye), 4.5, 18.0);
  vec2 cell = floor(i_light.xy / 60.0);
  float phase = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
  float t = fract(u_time / ${PERIOD.toFixed(1)} + phase);
  v_on = smoothstep(0.0, 0.05, t) * (1.0 - smoothstep(${LIT.toFixed(2)}, ${(LIT + 0.08).toFixed(2)}, t));
}`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform vec3 u_color;
uniform float u_alpha;
in float v_on;
out vec4 color;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  if (r > 1.0 || v_on <= 0.0) discard;
  color = vec4(mix(vec3(1.0, 0.7, 0.6), u_color, r), u_alpha * v_on * (1.0 - smoothstep(0.5, 1.0, r)));
}`;

function compile(gl: WebGL2RenderingContext, type: GLenum, source: string): WebGLShader {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, source);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`beacons shader: ${gl.getShaderInfoLog(s)}`);
  return s;
}

export interface BeaconsLayer {
  /** Starts this frame's lights. */
  begin(): void;
  /** Adds lights (cell frame x, y, z interleaved), placed by the cell → view `model`; `skip(k)`: leave light k out. */
  add(lights: Float32Array, model: Float32Array, skip?: (k: number) => boolean): void;
  /** Draws them; on: how far into the night lights are on (0..1). */
  draw(f: Frame, on: number, heightPx: number): void;
}

export function createBeaconsLayer(gl: WebGL2RenderingContext): BeaconsLayer {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`beacons program: ${gl.getProgramInfoLog(p)}`);
  const u = (n: string) => gl.getUniformLocation(p, n);
  const uView = u("u_view"), uEye = u("u_eye"), uPx = u("u_px"), uTime = u("u_time"), uColor = u("u_color"), uAlpha = u("u_alpha");
  const buffer = gl.createBuffer(), vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  const a = gl.getAttribLocation(p, "i_light");
  gl.enableVertexAttribArray(a);
  gl.vertexAttribPointer(a, 3, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);
  let data = new Float32Array(3 * 256), count = 0;
  return {
    begin() {
      count = 0;
    },
    add(lights, m, skip) {
      for (let i = 0, k = 0; i < lights.length; i += 3, k++) {
        if (skip?.(k)) continue;
        if (data.length < 3 * (count + 1)) {
          const grown = new Float32Array(2 * data.length);
          grown.set(data);
          data = grown;
        }
        const x = lights[i]!, y = lights[i + 1]!, z = lights[i + 2]!;
        data.set([
          m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, m[1]! * x + m[5]! * y + m[9]! * z + m[13]!,
          m[2]! * x + m[6]! * y + m[10]! * z + m[14]!,
        ], 3 * count++);
      }
    },
    draw(f, on, heightPx) {
      if (on <= 0 || count === 0) return;
      gl.useProgram(p);
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, 3 * count), gl.DYNAMIC_DRAW);
      gl.uniformMatrix4fv(uView, false, f.view);
      gl.uniform3f(uEye, f.eye[0], f.eye[1], f.eye[2]);
      gl.uniform1f(uPx, 1.2 * heightPx);
      gl.uniform1f(uTime, performance.now() / 1000);
      gl.uniform3fv(uColor, RED);
      gl.uniform1f(uAlpha, on);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      // Depth written: the clouds (drawn after, depth tested) don't cover a light in front of them.
      gl.drawArrays(gl.POINTS, 0, count);
      gl.disable(gl.BLEND);
      gl.bindVertexArray(null);
    },
  };
}
