// Trees on a fine cell's forest (landcover.arrow's tree cover), low-poly like everything else: a conifer is a trunk
// under three stacked six-sided cones, a broadleaf tree a trunk under a crown of two lumpy octahedra. Pure and
// deterministic, like every operator: the same cell always grows the same trees.
//
// Placement: a jittered grid SPACING m apart over the cell's land cover grid, a tree wherever its point is tree cover.
// Conifers grow in stands (cedar plantations, spruce groves), not one by one among the broadleaf: where `stand` (a slow
// noise over the ground, STAND m across) is below the forest's conifer share, with a little dither at the edges. Each
// is a conifer or broadleaf by the forest's leaf type there (as often as the ground shader's canopy turns: it's
// always autumn), its size and turn varied by a hash of where it stands, its foot on the ground (`groundAt`). Only
// where the cell's own ground is (`groundAt` NaN elsewhere): the grid reaches past the cell, into its neighbors'.

import type { LandCover } from "./landcover-arrow.ts";
import type { ModelMesh } from "./model-mesh.ts";

/** m between trees (before jitter). */
export const TREE_SPACING = 9.5;
/** Floats per tree: x, y, z (its foot, in the cell's frame), height, width (m), turn (radians), color (an index). */
export const TREE_STRIDE = 7;
/** Broadleaf colors, by index (the viewer's TREE_PALETTE): gold, orange, red, still turning. */
export const BROADLEAF_COLORS = 4;

export interface Trees {
  conifers: Float32Array;   // TREE_STRIDE per tree
  broadleaf: Float32Array;  // TREE_STRIDE per tree
}

/** How big conifer stands are, m (the noise's feature size). */
const STAND = 150;

/** How much of a forest of each leaf type is broadleaf, by landcover.arrow's leaf (as the ground shader's `deciduous`). */
const BROADLEAF_SHARE = [0.5, 0.08, 0.15, 0.95, 0.9, 0.55];

/**
 * The trees on a cell's forest; `groundAt` gives the cell's drawn ground's height in its frame (NaN off it), `clear`
 * whether a tree of crown radius r m may stand at a point (off roads, out of yards and houses).
 */
export function growTrees(
  cover: LandCover, groundAt: (x: number, y: number) => number, clear: (x: number, y: number, r: number) => boolean = () => true,
  stand: (x: number, y: number) => number = () => 0.5,
): Trees {
  const conifers: number[] = [], broadleaf: number[] = [];
  const steps = Math.floor(cover.size / TREE_SPACING), px = cover.size / cover.n;
  for (let j = 0; j < steps; j++) {
    for (let i = 0; i < steps; i++) {
      // Hashed on the grid point's place, so neighbors in different cells don't line up.
      const h = hash(Math.round(cover.x0 / TREE_SPACING) + i, Math.round(cover.y0 / TREE_SPACING) + j);
      const x = cover.x0 + (i + 0.15 + 0.7 * fract(h)) * TREE_SPACING;
      const y = cover.y0 + (j + 0.15 + 0.7 * fract(h * 7.13)) * TREE_SPACING;
      const ci = Math.floor((x - cover.x0) / px), cj = Math.floor((y - cover.y0) / px);
      if (ci < 0 || cj < 0 || ci >= cover.n || cj >= cover.n || cover.classes[cj * cover.n + ci] !== 1) continue;
      const z = groundAt(x, y);
      if (!Number.isFinite(z)) continue;
      const leaf = cover.leaves[cj * cover.n + ci]!;
      const size = 0.75 + 0.5 * fract(h * 3.71), turn = 2 * Math.PI * fract(h * 5.37);
      const conifer = 1 - (BROADLEAF_SHARE[leaf] ?? 0.5);
      const broad = stand(x, y) + 0.12 * (fract(h * 11.3) - 0.5) >= conifer, width = (broad ? 8 : 5.5) * size;
      if (!clear(x, y, width / 2)) continue;
      if (broad) broadleaf.push(x, y, z, 12 * size, width, turn, Math.floor(fract(h * 13.7) * BROADLEAF_COLORS));
      else conifers.push(x, y, z, 17 * size, width, turn, 0);
    }
  }
  return { conifers: Float32Array.from(conifers), broadleaf: Float32Array.from(broadleaf) };
}

/**
 * Where conifer stands are, 0..1, at a point on the ground (degrees): smooth noise over metres north and east, STAND m
 * across, two octaves; spread to about even odds, so a share of the ground below a level is about that level.
 */
export function treeStand(lat: number, lon: number): number {
  const y = (lat * 111_320) / STAND, x = (lon * 111_320 * Math.cos((lat * Math.PI) / 180)) / STAND;
  const n = 0.65 * valueNoise(x, y) + 0.35 * valueNoise(2.1 * x + 17.3, 2.1 * y + 5.1);
  return Math.min(1, Math.max(0, 0.5 + (n - 0.5) * 2.2));
}

/** Smooth value noise, 0..1, a feature per unit. */
function valueNoise(x: number, y: number): number {
  const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j;
  const [su, sv] = [u * u * (3 - 2 * u), v * v * (3 - 2 * v)];
  const a = hash(i, j), b = hash(i + 1, j), c = hash(i, j + 1), d = hash(i + 1, j + 1);
  return a + (b - a) * su + (c - a) * sv + (a - b - c + d) * su * sv;
}

/**
 * A conifer of height 1 and width 1 (scaled per tree): a trunk to 0.25, then three cones (six-sided), each narrower
 * and higher. Material by uv.x: 0 trunk, 1 needles (the viewer colors them).
 */
export function coniferMesh(): ModelMesh {
  const m = new Builder();
  m.prism(0.06, 0, 0.3, 0);
  m.cone(0.5, 0.15, 0.55, 1, true);
  m.cone(0.38, 0.4, 0.8, 1);
  m.cone(0.25, 0.62, 1.0, 1);
  return m.mesh();
}

/** A conifer far off (a few pixels): one cone, no trunk; 6 triangles. */
export function coniferFarMesh(): ModelMesh {
  const m = new Builder();
  m.cone(0.45, 0.1, 1.0, 1);
  return m.mesh();
}

/** A broadleaf tree far off: one lump of crown, no trunk; 8 triangles. */
export function broadleafFarMesh(): ModelMesh {
  const m = new Builder();
  m.lump(0, 0, 0.7, 0.5, 0.32, 1);
  return m.mesh();
}

/** A broadleaf tree of height 1 and width 1: a trunk to 0.45, then a crown of two lumpy octahedra. */
export function broadleafMesh(): ModelMesh {
  const m = new Builder();
  m.prism(0.07, 0, 0.5, 0);
  m.lump(0, 0, 0.68, 0.5, 0.3, 1);
  m.lump(0.12, -0.08, 0.82, 0.34, 0.2, 1);
  return m.mesh();
}

/** Flat-shaded triangles: each face its own vertices and normal. */
class Builder {
  private positions: number[] = [];
  private normals: number[] = [];
  private uvs: number[] = [];

  triangle(a: number[], b: number[], c: number[], material: number): void {
    const [ux, uy, uz] = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!], [vx, vy, vz] = [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!];
    let [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const len = Math.hypot(nx, ny, nz) || 1;
    [nx, ny, nz] = [nx / len, ny / len, nz / len];
    for (const p of [a, b, c]) {
      this.positions.push(p[0]!, p[1]!, p[2]!);
      this.normals.push(nx, ny, nz);
      this.uvs.push(material, 0);
    }
  }

  /** A square trunk of half width r from z0 to z1. */
  prism(r: number, z0: number, z1: number, material: number): void {
    const c = [[-r, -r], [r, -r], [r, r], [-r, r]];
    for (let k = 0; k < 4; k++) {
      const [a, b] = [c[k]!, c[(k + 1) % 4]!];
      this.triangle([a[0]!, a[1]!, z0], [b[0]!, b[1]!, z0], [b[0]!, b[1]!, z1], material);
      this.triangle([a[0]!, a[1]!, z0], [b[0]!, b[1]!, z1], [a[0]!, a[1]!, z1], material);
    }
  }

  /** A six-sided cone of radius r from its base at z0 to its tip at z1; its underside only where it shows (the lowest). */
  cone(r: number, z0: number, z1: number, material: number, underside = false): void {
    for (let k = 0; k < 6; k++) {
      const [a, b] = [k, k + 1].map((q) => [r * Math.cos((q * Math.PI) / 3), r * Math.sin((q * Math.PI) / 3), z0]);
      this.triangle(a!, b!, [0, 0, z1], material);
      if (underside) this.triangle(b!, a!, [0, 0, z0], material);
    }
  }

  /** An octahedron centered at (x, y, z), radius r across and h up and down, its equator turned for lumpiness. */
  lump(x: number, y: number, z: number, r: number, h: number, material: number): void {
    const ring = [0, 1, 2, 3].map((q) => [x + r * Math.cos(0.4 + (q * Math.PI) / 2), y + r * Math.sin(0.4 + (q * Math.PI) / 2), z]);
    const top = [x, y, z + h], bottom = [x, y, z - 0.7 * h];
    for (let k = 0; k < 4; k++) {
      const [a, b] = [ring[k]!, ring[(k + 1) % 4]!];
      this.triangle(a, b, top, material);
      this.triangle(b, a, bottom, material);
    }
  }

  mesh(): ModelMesh {
    const n = this.positions.length / 3;
    return {
      positions: Float32Array.from(this.positions), normals: Float32Array.from(this.normals),
      uvs: Float32Array.from(this.uvs), indices: Uint32Array.from({ length: n }, (_, i) => i),
    };
  }
}

const fract = (v: number) => v - Math.floor(v);

/** A value in [0, 1) per integer point. */
function hash(i: number, j: number): number {
  let h = Math.imul(i | 0, 0x27d4eb2d) ^ Math.imul(j | 0, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
