// Aviation obstruction lights: red lights on top of whatever stands TALL m or more (the FAA's 200 ft, AC 70/7460-1),
// at its corners, so a skyline at night shows its towers. A fine cell's buildings by their footprints and heights; a
// coarse tile's massing (no buildings, only triangles) by its roofs that high over their walls' feet, a light where
// roof corners cluster. A light every SPACING m at most, so a tower gets one at each corner, a slab a row.

import type { Buildings } from "./buildings.ts";

/** Lit from this tall (m); lights at least this far apart (m) on one building. */
export const TALL = 61;
const SPACING = 20;
/** How far above the roof a light sits (m): on its mast, clear of the roof's surface. */
const LIFT = 2;
/** A footprint smaller than this (m²) is something on a roof, lit only if it stands MAST m (a spire, a mast) above it. */
const SMALL = 300, MAST = 10;
/** The massing's roof material (walls 0, roofs 1). */
const ROOF = 1;

/**
 * Lights on a fine cell's tall buildings: x, y, z (cell frame) interleaved; `bottom`: each building's lowest ground.
 * A building's at its footprint's four outermost corners; a small one (a part on a roof: a stair tower, plant, an air
 * conditioner) only if it stands MAST m above whatever it's on, a spire or mast, one light on its top. Then, highest
 * first, none within SPACING of another.
 */
export function buildingBeacons(b: Buildings, bottom: Float32Array): Float32Array {
  const top = (i: number) => Math.max(b.base[i]!, bottom[i]!) + b.height[i]!;
  const big: number[] = [], small: number[] = [];
  for (let i = 0; i < b.count; i++) if (b.height[i]! >= TALL) (area(b, i) >= SMALL ? big : small).push(i);
  const lights: [number, number, number][] = [];
  for (const i of big) {
    const r = b.ringStart[i]!, z = top(i) + LIFT, best = [-Infinity, -Infinity, -Infinity, -Infinity], at: number[][] = [];
    for (let q = b.pointStart[r]!; q < b.pointStart[r + 1]!; q++) {
      const x = b.points[2 * q]!, y = b.points[2 * q + 1]!;
      [x + y, x - y, -x + y, -x - y].forEach((s, k) => { if (s > best[k]!) [best[k], at[k]] = [s, [x, y]]; });
    }
    for (const [x, y] of at) lights.push([x!, y!, z]);
  }
  for (const i of small) {
    const [cx, cy] = centroid(b, i);
    const under = Math.max(-Infinity, ...big.filter((j) => j !== i && inside(b, j, cx, cy)).map(top));
    if (top(i) - under >= MAST) lights.push([cx, cy, top(i) + LIFT]);
  }
  lights.sort((p, q) => q[2] - p[2]);
  const out: number[] = [];
  for (const [x, y, z] of lights) if (!near(out, 0, x, y)) out.push(x, y, z);
  return new Float32Array(out);
}

/**
 * Lights on a coarse tile's massing: its roof vertices TALL m or more over their wall's foot (the lowest vertex at the
 * same spot: a block's walls drop straight from its roof's corners), one per cluster. Also which of its fine cells each
 * is in (`ranges`: triangles per child, as the massing's), to hide where that cell's own are drawn.
 */
export function massingBeacons(
  mesh: { positions: Float32Array; material: Uint8Array; indices: Uint16Array | Uint32Array; ranges: [number, number, number][] },
): { lights: Float32Array; child: Uint8Array } {
  const p = mesh.positions, foot = new Map<string, number>();
  const spot = (v: number) => `${Math.round(p[3 * v]! * 10)},${Math.round(p[3 * v + 1]! * 10)}`;
  for (let v = 0; v < p.length / 3; v++) {
    const k = spot(v), z = p[3 * v + 2]!;
    if (!(z >= (foot.get(k) ?? Infinity))) foot.set(k, z);
  }
  const out: number[] = [], child: number[] = [], seen = new Map<number, number>();
  for (const [c, first, count] of mesh.ranges) {
    for (let i = 3 * first; i < 3 * (first + count); i++) {
      const v = mesh.indices[i]!;
      if (mesh.material[v] !== ROOF) continue;
      const x = p[3 * v]!, y = p[3 * v + 1]!, z = p[3 * v + 2]!;
      const key = Math.round(x / SPACING) * 100_003 + Math.round(y / SPACING);
      if (seen.has(key) || z - foot.get(spot(v))! < TALL) continue;
      seen.set(key, child.length);
      out.push(x, y, z + LIFT);
      child.push(c);
    }
  }
  return { lights: new Float32Array(out), child: Uint8Array.from(child) };
}

/** A building's outer ring's area (m², shoelace). */
function area(b: Buildings, i: number): number {
  const r = b.ringStart[i]!, p = b.points;
  let s = 0;
  for (let q = b.pointStart[r]!, last = b.pointStart[r + 1]! - 1; q <= last; q++) {
    const n = q === last ? b.pointStart[r]! : q + 1;
    s += p[2 * q]! * p[2 * n + 1]! - p[2 * n]! * p[2 * q + 1]!;
  }
  return Math.abs(s) / 2;
}

/** Its outer ring's points' average. */
function centroid(b: Buildings, i: number): [number, number] {
  const r = b.ringStart[i]!, q0 = b.pointStart[r]!, q1 = b.pointStart[r + 1]!;
  let x = 0, y = 0;
  for (let q = q0; q < q1; q++) [x, y] = [x + b.points[2 * q]!, y + b.points[2 * q + 1]!];
  return [x / (q1 - q0), y / (q1 - q0)];
}

/** Whether (x, y) is inside a building's outer ring (even-odd). */
function inside(b: Buildings, i: number, x: number, y: number): boolean {
  const r = b.ringStart[i]!, p = b.points, q0 = b.pointStart[r]!, q1 = b.pointStart[r + 1]!;
  let odd = false;
  for (let q = q0, j = q1 - 1; q < q1; j = q++) {
    const [xi, yi, xj, yj] = [p[2 * q]!, p[2 * q + 1]!, p[2 * j]!, p[2 * j + 1]!];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) odd = !odd;
  }
  return odd;
}

/** Whether (x, y) is within SPACING of a light from out[first] on. */
function near(out: number[], first: number, x: number, y: number): boolean {
  for (let k = first; k < out.length; k += 3) if (Math.hypot(out[k]! - x, out[k + 1]! - y) < SPACING) return true;
  return false;
}
