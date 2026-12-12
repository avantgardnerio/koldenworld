// The watercolour look (P): the frame drawn off screen (multisampled, colour and depth), then painted onto the screen
// in one full-screen pass. Edges wobble as if brushed, colour settles into a few soft washes (shadows cooler, lights
// warmer), pigment pools darker where washes meet, soft coloured lines (never black) follow jumps in depth, and the
// paper's grain shows through. The paper and the wobble are pinned to the screen, like a painting's. The sky (and
// clouds, drawn at its depth) keeps its gradient: paper only. Lines and washes fade out with distance, so far
// cities don't turn to mush. Holds GPU handles only.

import { FAR } from "./camera.ts";
import { compile } from "./car-layer.ts";

/** Samples for the off-screen frame's antialiasing (at most what the GPU offers). */
const SAMPLES = 4;

const VERTEX = `#version 300 es
out vec2 v_uv;
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);  // one triangle over the screen
  v_uv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D u_color;
uniform highp sampler2D u_depth;  // samplers default to lowp: depth would come back as 16-bit floats, in bands
uniform vec2 u_px;     // one pixel, in uv
uniform float u_dpr;   // pixels per CSS pixel: brush and paper keep their size on any screen
uniform vec2 u_clip;   // near, far (m)
uniform int u_show;    // 0: the painting; 1: only the lines; 2: only the pooling (white: none); 3: the frame as drawn;
                       // 4: only the god rays
uniform sampler2D u_rays;    // the god rays (RAYS), a quarter the size
uniform vec3 u_raysColor;    // their colour and strength
in vec2 v_uv;
out vec4 color;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) {
  return 0.5 * noise(p) + 0.25 * noise(p * 2.03 + 17.0) + 0.125 * noise(p * 4.01 + 31.0) + 0.125 * noise(p * 8.05 + 5.0);
}
// Metres from the eye, from the depth buffer.
float dist(vec2 uv) {
  float z = texture(u_depth, uv).r * 2.0 - 1.0;
  float n = u_clip.x, f = u_clip.y;
  return 2.0 * n * f / (f + n - z * (f - n));
}
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
// How much a pixel (1 / distance w, its neighbours a and b on either side) sits on a break: one side's change many
// times the other's, and big enough to be more than the depth buffer's noise.
float brk(float w, float a, float b) {
  float da = abs(w - a), db = abs(b - w), big = max(da, db);
  float ratio = big / (min(da, db) + 0.002 * w);
  return smoothstep(3.0, 6.0, ratio) * smoothstep(0.01, 0.04, big / w);
}

void main() {
  vec2 paper = gl_FragCoord.xy / u_dpr;  // CSS pixels, pinned to the screen
  // The brush: shapes pushed a pixel or two by slow noise.
  vec2 wobble = (vec2(fbm(paper / 14.0), fbm(paper / 14.0 + 9.7)) - 0.5) * 3.0 * u_dpr * u_px;
  vec2 uv = v_uv + wobble;
  float d = dist(uv);
  bool sky = d > 0.9 * u_clip.y;
  float near = 1.0 - smoothstep(800.0, 6000.0, d);  // how much of the brushwork shows (none far off)

  // The wash: a soft blur, then the light stepped into a few levels.
  vec3 c = texture(u_color, uv).rgb * 0.4;
  vec3 ring = vec3(0.0);
  for (int k = 0; k < 8; k++) {
    float a = float(k) * 0.7854;
    vec2 o = vec2(cos(a), sin(a)) * u_px * u_dpr;
    c += texture(u_color, uv + o * 1.2).rgb * 0.075;
    ring += texture(u_color, uv + o * 3.5).rgb;
  }
  ring /= 8.0;
  vec3 base = c;
  // The broad light (the surroundings' average) is stepped; detail finer than that (brush strokes in the grass) rides
  // on top, as it would in a wash painted over.
  float l = max(luma(ring), 1e-3);
  float levels = 5.0, s = l * levels, i = floor(s);
  float stepped = (i + smoothstep(0.35, 0.65, fract(s))) / levels;
  c *= mix(1.0, stepped / l, 0.8);
  // Shadows lean cool (blue-violet), lights warm (cream); colours a little fuller.
  float lit = luma(c);
  c = mix(c, c * vec3(0.78, 0.84, 1.12), (1.0 - smoothstep(0.15, 0.55, lit)) * 0.6);
  c = mix(c, c * vec3(1.08, 1.03, 0.9), smoothstep(0.55, 0.95, lit) * 0.5);
  c = mix(vec3(luma(c)), c, 1.15);
  // Pigment pools at the edge of a wash: darker where the colour differs from its surroundings.
  float pool = clamp(length(base - ring) * 1.6, 0.0, 0.3);
  c *= 1.0 - pool;

  // Lines: where the surface breaks (an outline, a corner), drawn in the colour itself, darkened and cooled. 1 / distance
  // changes evenly across a flat surface, so at a break it changes far more on one side of a pixel than on the other;
  // the ground's gentle folds, seen at a grazing angle, change it by much the same on both sides (within ~2x) and get
  // no line, however fast it changes there.
  vec2 ox = vec2(u_px.x * u_dpr, 0.0), oy = vec2(0.0, u_px.y * u_dpr);
  float w = 1.0 / d;
  float line = max(brk(w, 1.0 / dist(uv - ox), 1.0 / dist(uv + ox)), brk(w, 1.0 / dist(uv - oy), 1.0 / dist(uv + oy)));
  line *= (0.6 + 0.8 * noise(paper / 6.0)) * near;  // the line's weight wanders
  c = mix(c, c * vec3(0.38, 0.36, 0.45), line * 0.75);

  vec3 painted = sky ? texture(u_color, v_uv).rgb : mix(texture(u_color, v_uv).rgb, c, mix(0.55, 1.0, near));

  // The paper: grain, pigment settling into its pits (more where the paint is dense), and an uneven wash over all.
  float grain = fbm(paper / 1.6);
  float dense = 1.0 - luma(painted);
  painted *= 0.95 + 0.07 * grain;
  painted *= 1.0 - 0.14 * dense * (0.5 - grain);
  painted *= 0.97 + 0.06 * fbm(paper / 180.0);
  painted = mix(painted, vec3(0.97, 0.95, 0.89), 0.06);  // the paper's warmth through thin paint
  // God rays (RAYS), screened over the painting in the sun's light.
  painted = 1.0 - (1.0 - painted) * (1.0 - clamp(texture(u_rays, v_uv).r * u_raysColor, 0.0, 1.0));
  color = vec4(painted, 1.0);
  if (u_show == 1) color = vec4(vec3(1.0 - line), 1.0);
  if (u_show == 2) color = vec4(vec3(1.0 - pool / 0.3), 1.0);
  if (u_show == 3) color = texture(u_color, v_uv);
  if (u_show == 4) color = vec4(texture(u_rays, v_uv).rrr, 1.0);
}`;

// God rays: open sky bright enough (the glow around the sun), blurred out from the sun along the screen, so whatever
// stands in front of it (ridges, trees, clouds) leaves shafts of shadow through the light, and gaps let shafts through. A quarter the frame's size; the painting adds them in the sun's colour.
const RAYS = `#version 300 es
precision highp float;
uniform sampler2D u_color;
uniform highp sampler2D u_depth;
uniform vec2 u_sun;  // the sun on the screen, uv (may be off it)
in vec2 v_uv;
out vec4 color;
const int SAMPLES = 48;
// Open sky, bright enough: not the scene in front of it, and only as much as the clouds over it let through (the
// cloud pass leaves that in alpha, sky-layer.ts).
float source(vec2 uv) {
  if (texture(u_depth, uv).r < 1.0) return 0.0;
  vec4 c = texture(u_color, uv);
  // The sun's disc (amber, darker than the glow around it) shines most of all.
  float disc = 1.0 - smoothstep(0.015, 0.03, distance(uv, u_sun));
  return c.a * max(disc, smoothstep(0.55, 0.9, dot(c.rgb, vec3(0.299, 0.587, 0.114))));
}
void main() {
  vec2 to = u_sun - v_uv;
  float sum = 0.0, weight = 1.0, total = 0.0;
  for (int i = 0; i < SAMPLES; i++) {
    vec2 uv = v_uv + to * (float(i) / float(SAMPLES));
    if (uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0) sum += source(uv) * weight;
    total += weight;
    weight *= 0.97;
  }
  // Strongest near the sun.
  float near = 1.0 - 0.6 * smoothstep(0.0, 0.9, length(to));
  color = vec4(vec3(sum / total * near), 1.0);
}`;

/** The god rays for a frame: where the sun is on the screen (uv), and their colour times strength (0: none). */
export interface Rays {
  sun: readonly [number, number];
  color: readonly [number, number, number];
}

export interface Paint {
  /** Directs the frame's drawing off screen, at this size (px). */
  begin(width: number, height: number): void;
  /** Paints the frame onto the screen; near: this frame's near plane (m); rays: the god rays, if any. */
  end(near: number, show?: number, rays?: Rays): void;
}

export function createPaint(gl: WebGL2RenderingContext): Paint {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`program: ${gl.getProgramInfoLog(p)}`);
  const uColor = gl.getUniformLocation(p, "u_color"), uDepth = gl.getUniformLocation(p, "u_depth");
  const uPx = gl.getUniformLocation(p, "u_px"), uDpr = gl.getUniformLocation(p, "u_dpr");
  const uClip = gl.getUniformLocation(p, "u_clip"), uShow = gl.getUniformLocation(p, "u_show");
  const uRays = gl.getUniformLocation(p, "u_rays"), uRaysColor = gl.getUniformLocation(p, "u_raysColor");
  const r = gl.createProgram();
  gl.attachShader(r, compile(gl, gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(r, compile(gl, gl.FRAGMENT_SHADER, RAYS));
  gl.linkProgram(r);
  if (!gl.getProgramParameter(r, gl.LINK_STATUS)) throw new Error(`program: ${gl.getProgramInfoLog(r)}`);
  const rColor = gl.getUniformLocation(r, "u_color"), rDepth = gl.getUniformLocation(r, "u_depth"), rSun = gl.getUniformLocation(r, "u_sun");
  const raysFb = gl.createFramebuffer(), raysTex = gl.createTexture();
  let rw = 1, rh = 1;
  const vao = gl.createVertexArray();  // no attributes: the triangle comes from the vertex ids
  const samples = Math.min(SAMPLES, gl.getParameter(gl.MAX_SAMPLES) as number);
  // Drawn into (multisampled renderbuffers), then resolved into textures to paint from.
  const drawn = gl.createFramebuffer(), resolved = gl.createFramebuffer();
  const colorRb = gl.createRenderbuffer(), depthRb = gl.createRenderbuffer();
  const colorTex = gl.createTexture(), depthTex = gl.createTexture();
  let w = 0, h = 0;

  const resize = (width: number, height: number) => {
    [w, h] = [width, height];
    gl.bindRenderbuffer(gl.RENDERBUFFER, colorRb);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, w, h);
    gl.bindRenderbuffer(gl.RENDERBUFFER, depthRb);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH24_STENCIL8, w, h);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, drawn);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, colorRb);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, depthRb);
    gl.bindTexture(gl.TEXTURE_2D, colorTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    clampTo(gl, gl.LINEAR);
    gl.bindTexture(gl.TEXTURE_2D, depthTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH24_STENCIL8, w, h, 0, gl.DEPTH_STENCIL, gl.UNSIGNED_INT_24_8, null);
    clampTo(gl, gl.NEAREST);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, resolved);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, colorTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.TEXTURE_2D, depthTex, 0);
    [rw, rh] = [Math.max(1, w >> 2), Math.max(1, h >> 2)];
    gl.bindTexture(gl.TEXTURE_2D, raysTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, rw, rh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    clampTo(gl, gl.LINEAR);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, raysFb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, raysTex, 0);
  };

  return {
    begin(width, height) {
      if (width !== w || height !== h) resize(width, height);
      gl.bindFramebuffer(gl.FRAMEBUFFER, drawn);
    },
    end(near, show = 0, rays) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, drawn);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, resolved);
      gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT, gl.NEAREST);
      gl.disable(gl.DEPTH_TEST);
      gl.bindVertexArray(vao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, colorTex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, depthTex);
      const raying = !!rays && rays.color.some((c) => c > 0);
      if (raying) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, raysFb);
        gl.viewport(0, 0, rw, rh);
        gl.useProgram(r);
        gl.uniform1i(rColor, 0);
        gl.uniform1i(rDepth, 1);
        gl.uniform2f(rSun, rays.sun[0], rays.sun[1]);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.viewport(0, 0, w, h);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, raysTex);
      gl.useProgram(p);
      gl.uniform1i(uRays, 2);
      gl.uniform3fv(uRaysColor, raying ? rays.color : [0, 0, 0]);
      gl.uniform1i(uColor, 0);
      gl.uniform1i(uDepth, 1);
      gl.uniform2f(uPx, 1 / w, 1 / h);
      gl.uniform1f(uDpr, devicePixelRatio);
      gl.uniform2f(uClip, near, FAR);
      gl.uniform1i(uShow, show);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.bindVertexArray(null);
      gl.enable(gl.DEPTH_TEST);
    },
  };
}

function clampTo(gl: WebGL2RenderingContext, filter: GLenum): void {
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}
