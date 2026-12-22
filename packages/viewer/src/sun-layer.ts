// The sun's disc: a yellow point at infinity toward the sun (world sun.ts, in the view frame: east-north-up at the
// camera), larger than the real sun so it reads as one, softly edged. At the far plane's depth, so terrain and
// buildings in front hide it; drawn after them, blended, without writing depth. The moon's the same, lit as far as its
// phase on the side toward the sun (world moon.ts), the rest of it the sky's. Holds GPU handles only.

import { FOV_Y } from "./camera.ts";
import type { Frame } from "./flat-layer.ts";

/** The disc's diameter, degrees (the real sun is 0.53°). */
const SUN_DIAMETER_DEG = 2.5;

const VERTEX = `#version 300 es
uniform mat4 u_view;
uniform vec3 u_dir;    // toward the sun
uniform float u_size;  // diameter, pixels
void main() {
  gl_Position = u_view * vec4(u_dir, 0.0);               // a direction: no translation, at infinity
  gl_Position.z = gl_Position.w * 0.99999;               // just inside the far plane
  gl_PointSize = u_size;
}`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform vec3 u_color;
uniform float u_alpha;
uniform float u_lit;     // the share of the disc lit (1: all of it)
uniform vec2 u_toward;   // toward its lit side, in the point's coordinates (x right, y down)
out vec4 color;
void main() {
  vec2 q = (gl_PointCoord - 0.5) * 2.0;
  float r = length(q);                                   // 0 at the center, 1 at the edge
  if (r > 1.0) discard;
  float edge = 1.0 - smoothstep(0.8, 1.0, r);
  // The terminator: lit past (1 − 2·lit) of the half chord, along the way toward the sun (an ellipse's half).
  float lit = 1.0;
  if (u_lit < 1.0) {
    float x = dot(q, u_toward), y = dot(q, vec2(-u_toward.y, u_toward.x));
    lit = smoothstep(-0.06, 0.06, x - (1.0 - 2.0 * u_lit) * sqrt(max(0.0, 1.0 - y * y)));
  }
  color = vec4(u_color, edge * lit * u_alpha);
}`;

function compile(gl: WebGL2RenderingContext, type: GLenum, source: string): WebGLShader {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, source);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`shader: ${gl.getShaderInfoLog(s)}`);
  return s;
}

/** A disc that isn't the sun: its colour, opacity, the share of it lit, and the way toward the sun (view frame). */
export interface Body {
  color: Float32Array;
  alpha: number;
  lit: number;
  sun: readonly [number, number, number];
}

export interface SunLayer {
  /** dir: toward the sun (or `body`) in the view frame (any length); heightPx: the drawing buffer's height. */
  draw(f: Frame, dir: readonly [number, number, number], heightPx: number, body?: Body): void;
}

export function createSunLayer(gl: WebGL2RenderingContext): SunLayer {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`program: ${gl.getProgramInfoLog(p)}`);
  const uView = gl.getUniformLocation(p, "u_view"), uDir = gl.getUniformLocation(p, "u_dir");
  const uSize = gl.getUniformLocation(p, "u_size"), uColor = gl.getUniformLocation(p, "u_color");
  const uAlpha = gl.getUniformLocation(p, "u_alpha"), uLit = gl.getUniformLocation(p, "u_lit");
  const uToward = gl.getUniformLocation(p, "u_toward");
  const vao = gl.createVertexArray();  // no attributes: one point, all from uniforms
  const [, maxPoint] = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array;
  /** Where a direction lands on the screen, pixels from the center (y up). */
  const onScreen = (v: Float32Array, x: number, y: number, z: number): [number, number] => {
    const w = v[3]! * x + v[7]! * y + v[11]! * z;
    return [(v[0]! * x + v[4]! * y + v[8]! * z) / w * gl.drawingBufferWidth, (v[1]! * x + v[5]! * y + v[9]! * z) / w * gl.drawingBufferHeight];
  };
  return {
    draw(f, dir, heightPx, body) {
      const n = Math.hypot(dir[0], dir[1], dir[2]);
      if (n === 0 || dir[2] / n < -0.05) return;  // below the horizon
      gl.useProgram(p);
      gl.bindVertexArray(vao);
      gl.uniformMatrix4fv(uView, false, f.view);
      gl.uniform3fv(uColor, body?.color ?? f.light.disc);
      gl.uniform1f(uAlpha, body?.alpha ?? 1);
      gl.uniform1f(uLit, body?.lit ?? 1);
      if (body) {
        // Toward the sun from the disc, on the screen: a step from it that way, projected.
        const [x, y, z] = [dir[0] / n, dir[1] / n, dir[2] / n], s = body.sun, sn = Math.hypot(s[0], s[1], s[2]) || 1;
        const a = onScreen(f.view, x, y, z), b = onScreen(f.view, x + 0.05 * s[0] / sn, y + 0.05 * s[1] / sn, z + 0.05 * s[2] / sn);
        const dx = b[0] - a[0], dy = b[1] - a[1], dl = Math.hypot(dx, dy) || 1;
        gl.uniform2f(uToward, dx / dl, -dy / dl);
      }
      gl.uniform3f(uDir, dir[0] / n, dir[1] / n, dir[2] / n);
      gl.uniform1f(uSize, Math.min(maxPoint, ((SUN_DIAMETER_DEG * Math.PI) / 180 / FOV_Y) * heightPx));
      gl.enable(gl.BLEND);
      // Alpha kept: it's the open sky the god rays shine from (sky-layer.ts, paint.ts).
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      gl.depthMask(false);
      gl.depthFunc(gl.LEQUAL);
      gl.drawArrays(gl.POINTS, 0, 1);
      gl.depthFunc(gl.LESS);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      gl.bindVertexArray(null);
    },
  };
}
