// The night's stars: the bright stars (world stars.ts) as points at infinity, turned over the place by the sidereal
// time in the vertex shader, sized and lit by their magnitude, tinted by their colour (blue-white to orange). They come
// out with night; a bright moon washes out the faint ones; they fade into the haze near the horizon. At the far
// plane's depth, so terrain and buildings in front hide them, and the clouds (drawn after) cover them. Holds GPU
// handles only.

import type { Stars } from "@game/world";
import type { Frame } from "./flat-layer.ts";

/** The faintest magnitude shown on a moonless night, and how many magnitudes a full moon takes off it. */
const LIMIT = 5.0, MOON_WASH = 2.5;

const VERTEX = `#version 300 es
uniform mat4 u_view;
uniform float u_lat;      // radians
uniform float u_lst;      // the local sidereal time, radians
uniform float u_limit;    // the faintest magnitude shown
uniform float u_alpha;    // how much of them there are (night)
uniform float u_px;       // pixels per size unit
in vec4 a_star;           // right ascension, declination (radians), magnitude, B−V
out vec4 v_color;
void main() {
  float h = u_lst - a_star.x, d = a_star.y, sl = sin(u_lat), cl = cos(u_lat);
  vec3 dir = vec3(-cos(d) * sin(h), cl * sin(d) - sl * cos(d) * cos(h), sl * sin(d) + cl * cos(d) * cos(h));
  gl_Position = u_view * vec4(dir, 0.0);                 // a direction: no translation, at infinity
  gl_Position.z = gl_Position.w * 0.99999;               // just inside the far plane
  float m = a_star.z, bv = a_star.w;
  gl_PointSize = u_px * clamp(4.2 - 0.5 * m, 2.0, 5.0);
  // Blue-white (B−V below 0) through white (0.4) to orange (1.5 and up).
  vec3 tint = bv < 0.4 ? mix(vec3(0.78, 0.86, 1.0), vec3(1.0), clamp((bv + 0.3) / 0.7, 0.0, 1.0))
                       : mix(vec3(1.0), vec3(1.0, 0.76, 0.52), clamp((bv - 0.4) / 1.1, 0.0, 1.0));
  float bright = max(0.55, min(1.0, pow(10.0, -0.4 * (m - 2.0))));
  float seen = smoothstep(u_limit + 0.4, u_limit - 0.4, m) * smoothstep(0.0, 0.12, dir.z);
  v_color = vec4(tint, u_alpha * seen * bright);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec4 v_color;
out vec4 color;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  if (r > 1.0) discard;
  color = vec4(v_color.rgb, v_color.a * (1.0 - smoothstep(0.6, 1.0, r)));
}`;

function compile(gl: WebGL2RenderingContext, type: GLenum, source: string): WebGLShader {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, source);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`stars shader: ${gl.getShaderInfoLog(s)}`);
  return s;
}

export interface StarsLayer {
  /** lat (degrees), lst (radians); night and moonlight 0..1 (light.ts, main.ts); heightPx: the drawing buffer's. */
  draw(f: Frame, lat: number, lst: number, night: number, moonlight: number, heightPx: number): void;
}

export function createStarsLayer(gl: WebGL2RenderingContext, stars: Stars): StarsLayer {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`stars program: ${gl.getProgramInfoLog(p)}`);
  const u = (name: string) => gl.getUniformLocation(p, name);
  const uView = u("u_view"), uLat = u("u_lat"), uLst = u("u_lst"), uLimit = u("u_limit"), uAlpha = u("u_alpha"), uPx = u("u_px");
  const data = new Float32Array(stars.count * 4);
  for (let i = 0; i < stars.count; i++) data.set([stars.ra[i]!, stars.dec[i]!, stars.mag[i]!, stars.bv[i]!], i * 4);
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  const a = gl.getAttribLocation(p, "a_star");
  gl.enableVertexAttribArray(a);
  gl.vertexAttribPointer(a, 4, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);
  return {
    draw(f, lat, lst, night, moonlight, heightPx) {
      if (night <= 0) return;
      gl.useProgram(p);
      gl.bindVertexArray(vao);
      gl.uniformMatrix4fv(uView, false, f.view);
      gl.uniform1f(uLat, (lat * Math.PI) / 180);
      gl.uniform1f(uLst, lst);
      gl.uniform1f(uLimit, LIMIT - MOON_WASH * moonlight);
      gl.uniform1f(uAlpha, night);
      gl.uniform1f(uPx, Math.max(1, heightPx / 1000));
      gl.enable(gl.BLEND);
      // Alpha kept: it's the open sky the god rays shine from (as the sun's disc, sun-layer.ts).
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      gl.depthMask(false);
      gl.depthFunc(gl.LEQUAL);
      gl.drawArrays(gl.POINTS, 0, stars.count);
      gl.depthFunc(gl.LESS);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      gl.bindVertexArray(null);
    },
  };
}
