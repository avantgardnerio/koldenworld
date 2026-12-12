// A fine cell's trees (world trees.ts): one instanced draw per kind (conifers, broadleaf), the instances uploaded once
// and placed with the cell's model matrix like its ground; far off, each kind's far mesh (a shape of a few triangles). Lit like the cars, fogged; colors from TREE_PALETTE (it's
// always autumn: broadleaf in gold, orange and red, conifers dark green). Holds GPU handles only.

import { broadleafFarMesh, broadleafMesh, coniferFarMesh, coniferMesh, TREE_STRIDE, type ModelMesh, type Trees } from "@game/world";
import { compile } from "./car-layer.ts";
import type { Frame } from "./flat-layer.ts";
import { LIGHT_GLSL, setLightUniforms } from "./light.ts";
import { depthProgram, SHADOW_GLSL } from "./shadow.ts";
import { CONIFER, TREE_PALETTE, TRUNK } from "./style.ts";

const VERTEX = `#version 300 es
uniform mat4 u_view;
uniform mat4 u_model;
in vec3 a_pos;
in vec3 a_normal;
in vec2 a_uv;
in vec4 i_foot;  // x, y, z, height
in vec3 i_form;  // width, turn, color
out vec3 v_world;
out vec3 v_normal;
flat out float v_material;
flat out float v_color;
flat out float v_shade;
void main() {
  float c = cos(i_form.y), s = sin(i_form.y);
  mat2 turn = mat2(c, s, -s, c);
  vec3 p = vec3(turn * (a_pos.xy * i_form.x), a_pos.z * i_foot.w);
  vec4 world = u_model * vec4(i_foot.xyz + p, 1.0);
  v_world = world.xyz;
  gl_Position = u_view * world;
  v_normal = mat3(u_model) * vec3(turn * a_normal.xy, a_normal.z);
  v_material = a_uv.x;
  v_color = i_form.z;
  v_shade = 0.88 + 0.24 * fract(i_form.y * 3.7);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform vec3 u_eye;
uniform vec3 u_sky;
uniform vec2 u_fog;
uniform vec3 u_sun;
uniform bool u_conifer;
uniform vec3 u_trunk;
uniform vec3 u_needles;
uniform vec3 u_leaves[${TREE_PALETTE.length / 3}];
${LIGHT_GLSL}
${SHADOW_GLSL}
in vec3 v_world;
in vec3 v_normal;
flat in float v_material;
flat in float v_color;
flat in float v_shade;
out vec4 color;
void main() {
  vec3 n = normalize(v_normal);
  if (!gl_FrontFacing) n = -n;
  // In another tree's (or a building's) shadow (shadow.ts): no direct sun, and a little dimmer.
  float facing = max(dot(n, u_sun), 0.0);
  float sunlight = facing > 0.0 ? sunlit(v_world, n) : 1.0;
  float direct = facing * sunlight;
  float light = (0.55 + 0.45 * direct + 0.08 * n.z) * (1.0 - 0.25 * (1.0 - sunlight));
  vec3 c = v_material < 0.5 ? u_trunk : u_conifer ? u_needles : u_leaves[int(v_color)];
  c *= v_shade * light * tint(direct);
  float d = distance(v_world, u_eye);
  color = vec4(mix(c, u_sky, smoothstep(u_fog.x, u_fog.y, d)), 1.0);
}`;

// The same placement, for the sun's shadow map (shadow.ts): depth only.
const DEPTH_VERTEX = `#version 300 es
uniform mat4 u_light;
uniform mat4 u_model;
in vec3 a_pos;
in vec4 i_foot;
in vec3 i_form;
void main() {
  float c = cos(i_form.y), s = sin(i_form.y);
  vec3 p = vec3(mat2(c, s, -s, c) * (a_pos.xy * i_form.x), a_pos.z * i_foot.w);
  gl_Position = u_light * u_model * vec4(i_foot.xyz + p, 1.0);
}`;

export interface TreeLayer {
  count: number;  // trees
  /** far: as their far meshes. */
  draw(f: Frame, model: Float32Array, sun: readonly [number, number, number], far: boolean): number;  // triangles drawn
  /** Into the sun's shadow map (shadow.ts), as their near meshes: light, the view frame → its clip space. */
  drawDepth(light: Float32Array, model: Float32Array): void;
  dispose(): void;
}

interface Shared {
  program: WebGLProgram;
  depth: { p: WebGLProgram; light: WebGLUniformLocation | null; model: WebGLUniformLocation | null };
  meshes: { buffers: WebGLBuffer[]; count: number }[];  // conifer, broadleaf; then their far meshes
}
const shared = new WeakMap<WebGL2RenderingContext, Shared>();

export function createTreeLayer(gl: WebGL2RenderingContext, trees: Trees): TreeLayer {
  const { program: p, meshes, depth } = sharedOf(gl);
  const u = (name: string) => gl.getUniformLocation(p, name);
  const uView = u("u_view"), uModel = u("u_model"), uEye = u("u_eye"), uSky = u("u_sky"), uFog = u("u_fog");
  const uSun = u("u_sun"), uConifer = u("u_conifer"), uTrunk = u("u_trunk"), uNeedles = u("u_needles"), uLeaves = u("u_leaves");
  // Per kind its trees as instances, and a vertex array for each of its meshes (near, far) over them.
  const kinds = [trees.conifers, trees.broadleaf].map((data, k) => {
    const ibuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, ibuf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    const vaos = [meshes[k]!, meshes[k + 2]!].map((mesh) => {
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      mesh.buffers.forEach((b, a) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.enableVertexAttribArray(a);
        gl.vertexAttribPointer(a, a === 2 ? 2 : 3, gl.FLOAT, false, 0, 0);
      });
      gl.bindBuffer(gl.ARRAY_BUFFER, ibuf);
      for (const [a, size, off] of [[3, 4, 0], [4, 3, 16]] as const) {
        gl.enableVertexAttribArray(a);
        gl.vertexAttribPointer(a, size, gl.FLOAT, false, 4 * TREE_STRIDE, off);
        gl.vertexAttribDivisor(a, 1);
      }
      gl.bindVertexArray(null);
      return { vao, vertices: mesh.count };
    });
    return { ibuf, vaos, n: data.length / TREE_STRIDE };
  });
  return {
    count: kinds[0]!.n + kinds[1]!.n,
    draw(f, model, sun, far) {
      gl.useProgram(p);
      gl.uniformMatrix4fv(uView, false, f.view);
      gl.uniformMatrix4fv(uModel, false, model);
      gl.uniform3f(uEye, f.eye[0], f.eye[1], f.eye[2]);
      gl.uniform3fv(uSky, f.sky);
      setLightUniforms(gl, p, f.light);
      f.shadows?.bind(p);
      gl.uniform2f(uFog, f.fog[0], f.fog[1]);
      gl.uniform3f(uSun, sun[0], sun[1], sun[2]);
      gl.uniform3fv(uTrunk, TRUNK);
      gl.uniform3fv(uNeedles, CONIFER);
      gl.uniform3fv(uLeaves, TREE_PALETTE);
      gl.depthFunc(gl.LEQUAL);
      let tris = 0;
      kinds.forEach((k, i) => {
        if (k.n === 0) return;
        gl.uniform1i(uConifer, i === 0 ? 1 : 0);
        const { vao, vertices } = k.vaos[far ? 1 : 0]!;
        gl.bindVertexArray(vao);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, vertices, k.n);
        tris += (vertices / 3) * k.n;
      });
      gl.bindVertexArray(null);
      return tris;
    },
    drawDepth(light, model) {
      gl.useProgram(depth.p);
      gl.uniformMatrix4fv(depth.light, false, light);
      gl.uniformMatrix4fv(depth.model, false, model);
      for (const k of kinds) {
        if (k.n === 0) continue;
        const { vao, vertices } = k.vaos[0]!;
        gl.bindVertexArray(vao);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, vertices, k.n);
      }
      gl.bindVertexArray(null);
    },
    dispose() {
      for (const k of kinds) {
        gl.deleteBuffer(k.ibuf);
        for (const v of k.vaos) gl.deleteVertexArray(v.vao);
      }
    },
  };
}

/** The program and the two meshes, made once per context. */
function sharedOf(gl: WebGL2RenderingContext): Shared {
  let s = shared.get(gl);
  if (s) return s;
  const program = gl.createProgram();
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
  ["a_pos", "a_normal", "a_uv", "i_foot", "i_form"].forEach((name, i) => gl.bindAttribLocation(program, i, name));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`program: ${gl.getProgramInfoLog(program)}`);
  const upload = (m: ModelMesh) => ({
    buffers: [m.positions, m.normals, m.uvs].map((data) => {
      const b = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      return b;
    }),
    count: m.positions.length / 3,
  });
  const dp = depthProgram(gl, DEPTH_VERTEX, ["a_pos", "", "", "i_foot", "i_form"]);
  const depth = { p: dp, light: gl.getUniformLocation(dp, "u_light"), model: gl.getUniformLocation(dp, "u_model") };
  s = { program, depth, meshes: [coniferMesh(), broadleafMesh(), coniferFarMesh(), broadleafFarMesh()].map(upload) };
  shared.set(gl, s);
  return s;
}
