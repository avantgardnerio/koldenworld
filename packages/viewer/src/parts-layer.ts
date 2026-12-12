// Broken figures: each part of a figure (world's PART) on its own, flying or
// lying where it fell. The figure's triangles grouped by part, uploaded once;
// each part an instanced draw, an instance its middle's place and its turn
// (about the middle as it stood: partMids), in the view frame. No new
// triangles: a broken figure costs what a whole one does. Same lighting and
// fog as the people (car-layer's fragment shader). Holds GPU handles only.

import { PART, type PersonMesh } from "@game/world";
import { compile, FRAGMENT } from "./car-layer.ts";
import { LOOK_UV } from "./person-layer.ts";
import type { Frame } from "./flat-layer.ts";
import { setLightUniforms } from "./light.ts";

/** Floats per instance: the part's middle (x, y, z), then its turn (3×3, column-major), then whose look (sim's ancestry). */
export const PART_STRIDE = 13;
export const PART_COUNT = Object.keys(PART).length;

const VERTEX = `#version 300 es
uniform mat4 u_view;
uniform vec3 u_eye;
uniform float u_bias;
uniform vec3 u_mid;
in vec3 a_pos;
in vec3 a_normal;
in vec2 a_uv;
in vec3 i_pos;
in vec3 i_x;
in vec3 i_y;
in vec3 i_z;
in float i_look;
out vec3 v_world;
out vec3 v_normal;
out vec2 v_uv;
${LOOK_UV}
void main() {
  mat3 turn = mat3(i_x, i_y, i_z);
  vec3 world = i_pos + turn * (a_pos - u_mid);
  v_world = world;
  v_normal = turn * a_normal;
  v_uv = lookUv(a_uv, i_look);
  vec3 toEye = u_eye - world;
  float d = length(toEye);
  world += toEye / d * min(d * 0.5, u_bias + 0.001 * d);
  gl_Position = u_view * vec4(world, 1.0);
}`;

/** Per part: PART_STRIDE floats an instance, and how many. */
export interface PartInstances {
  data: Float32Array[];
  count: number[];
}

export const emptyParts = (): PartInstances => ({
  data: Array.from({ length: PART_COUNT }, () => new Float32Array(PART_STRIDE * 8)),
  count: new Array<number>(PART_COUNT).fill(0),
});

/** Each part's middle as the figure stands (x, y, z per part): the mean of its vertices. */
export function partMids(mesh: PersonMesh): Float64Array {
  const sum = new Float64Array(4 * PART_COUNT), out = new Float64Array(3 * PART_COUNT);
  for (let v = 0; v < mesh.parts.length; v++) {
    const k = mesh.parts[v]!;
    for (let c = 0; c < 3; c++) sum[4 * k + c]! += mesh.positions[3 * v + c]!;
    sum[4 * k + 3]!++;
  }
  for (let k = 0; k < PART_COUNT; k++) for (let c = 0; c < 3; c++) out[3 * k + c] = sum[4 * k + c]! / Math.max(1, sum[4 * k + 3]!);
  return out;
}

export interface PartsRenderer {
  draw(f: Frame, sun: readonly [number, number, number], bias: number, parts: PartInstances): number;  // triangles drawn
}

/** Uploads a figure, its triangles grouped by part, and its palette texture once. */
export function createPartsRenderer(gl: WebGL2RenderingContext, mesh: PersonMesh, image: TexImageSource): PartsRenderer {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
  ["a_pos", "a_normal", "a_uv", "i_pos", "i_x", "i_y", "i_z", "i_look"].forEach((name, i) => gl.bindAttribLocation(p, i, name));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`program: ${gl.getProgramInfoLog(p)}`);
  const u = (name: string) => gl.getUniformLocation(p, name);
  const uView = u("u_view"), uEye = u("u_eye"), uBias = u("u_bias"), uMid = u("u_mid"), uTex = u("u_tex");
  const uSky = u("u_sky"), uFog = u("u_fog"), uSun = u("u_sun");

  // The triangles, by part (a triangle's part: its first vertex's); each part's run of indices.
  const tris = mesh.indices.length / 3, order: number[][] = Array.from({ length: PART_COUNT }, () => []);
  for (let t = 0; t < tris; t++) order[mesh.parts[mesh.indices[3 * t]!]!]!.push(t);
  const indices = new Uint32Array(mesh.indices.length), runs: [number, number][] = [];
  let at = 0;
  for (const list of order) {
    runs.push([at, 3 * list.length]);
    for (const t of list) {
      indices.set(mesh.indices.subarray(3 * t, 3 * t + 3), at);
      at += 3;
    }
  }
  const mids = partMids(mesh);

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  [[mesh.positions, 3], [mesh.normals, 3], [mesh.uvs, 2]].forEach(([data, size], a) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, data as Float32Array, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, size as number, gl.FLOAT, false, 0, 0);
  });
  const ibuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, ibuf);
  for (let k = 0; k < 4; k++) {
    gl.enableVertexAttribArray(3 + k);
    gl.vertexAttribPointer(3 + k, 3, gl.FLOAT, false, 4 * PART_STRIDE, 12 * k);
    gl.vertexAttribDivisor(3 + k, 1);
  }
  gl.enableVertexAttribArray(7);
  gl.vertexAttribPointer(7, 1, gl.FLOAT, false, 4 * PART_STRIDE, 48);
  gl.vertexAttribDivisor(7, 1);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  gl.bindVertexArray(null);

  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  return {
    draw(f, sun, bias, parts) {
      if (parts.count.every((n) => n === 0)) return 0;
      gl.useProgram(p);
      gl.uniformMatrix4fv(uView, false, f.view);
      gl.uniform3f(uEye, f.eye[0], f.eye[1], f.eye[2]);
      gl.uniform1f(uBias, bias);
      gl.uniform3fv(uSky, f.sky);
      setLightUniforms(gl, p, f.light);
      f.shadows?.bind(p);
      gl.uniform2f(uFog, f.fog[0], f.fog[1]);
      gl.uniform3f(uSun, sun[0], sun[1], sun[2]);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1i(uTex, 0);
      gl.depthFunc(gl.LEQUAL);
      gl.bindVertexArray(vao);
      let drawn = 0;
      for (let k = 0; k < PART_COUNT; k++) {
        const n = parts.count[k]!, [first, count] = runs[k]!;
        if (n === 0 || count === 0) continue;
        gl.uniform3f(uMid, mids[3 * k]!, mids[3 * k + 1]!, mids[3 * k + 2]!);
        gl.bindBuffer(gl.ARRAY_BUFFER, ibuf);
        gl.bufferData(gl.ARRAY_BUFFER, parts.data[k]!.subarray(0, PART_STRIDE * n), gl.DYNAMIC_DRAW);
        gl.drawElementsInstanced(gl.TRIANGLES, count, gl.UNSIGNED_INT, 4 * first, n);
        drawn += (count / 3) * n;
      }
      gl.bindVertexArray(null);
      return drawn;
    },
  };
}
