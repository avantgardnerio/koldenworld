// Shop units: each business's door gets its share of its building's ground
// floor, from its door's sill up to the floor line above it (streetTop). A unit is the building's outer ring clipped by half-planes, all
// convex (Sutherland–Hodgman, clipConvex): toward its own door from every
// other door in the building (the perpendicular bisector between them, so a
// point belongs to its nearest door: on one wall, the frontage splits halfway
// between doors), behind its door's wall, and at most UNIT.depth m in from it.
// A concave footprint can leave a unit in pieces joined along a clip line.
// Courtyards are ignored. Pure.

import { floorHeight, streetTop } from "./building-mesh.ts";
import type { Buildings } from "./buildings.ts";
import { doorIndex, type Doors } from "./doors.ts";
import { clipConvex } from "./roofs.ts";

/** A unit reaches at most this far in from its door's wall, m; smaller than this (m²), there's none. */
export const UNIT = { depth: 20, minArea: 4 };

/** Units, as columns: each its door's (a row of Doors), its outline points[pointStart[u] .. pointStart[u + 1]) (x, y
 * pairs, m in the cell's frame, counterclockwise, open), its floor at height z and its ceiling `height` m above. */
export interface Units {
  count: number;
  door: Uint32Array;
  z: Float32Array;
  height: Float32Array;
  pointStart: Uint32Array;
  points: Float32Array;
}

/** level: per building row, its floor level (businessSigns'); default each unit a whole floor tall. */
export function shopUnits(b: Buildings, d: Doors, level?: Float32Array): Units {
  const index = doorIndex(d, b.count);
  const out = { door: [] as number[], z: [] as number[], height: [] as number[], pointStart: [0], points: [] as number[] };
  for (let i = 0; i < b.count; i++) {
    const n0 = index.start[i]!, n1 = index.start[i + 1]!;
    if (n0 === n1) continue;
    const r = b.ringStart[i]!, ring = Array.from(b.points.subarray(2 * b.pointStart[r]!, 2 * b.pointStart[r + 1]!));
    for (let n = n0; n < n1; n++) {
      const k = index.order[n]!, [kx, ky] = [d.x[k]!, d.y[k]!], [ix, iy] = [-d.uy[k]!, d.ux[k]!];  // inward
      if (d.poi[k]! < 0) continue;  // a front door: shut, nothing behind it yet
      let poly = ring;
      // Behind its wall, and not too deep.
      poly = clipConvex(poly, (x, y) => (x - kx) * ix + (y - ky) * iy);
      poly = clipConvex(poly, (x, y) => UNIT.depth - ((x - kx) * ix + (y - ky) * iy));
      // Nearer its door than any other: |p − j|² − |p − k|² ≥ 0, linear in p.
      for (let m = n0; m < n1 && poly.length >= 6; m++) {
        const j = index.order[m]!;
        if (j === k) continue;
        const [jx, jy] = [d.x[j]!, d.y[j]!], c = jx * jx + jy * jy - kx * kx - ky * ky;
        poly = clipConvex(poly, (x, y) => 2 * (x * (kx - jx) + y * (ky - jy)) + c);
      }
      if (poly.length < 6 || area(poly) < UNIT.minArea) continue;
      out.door.push(k);
      out.z.push(d.z[k]!);
      out.height.push(level ? streetTop(level[i]!, floorHeight(b, i), d.z[k]!) - d.z[k]! : floorHeight(b, i));
      out.points.push(...poly);
      out.pointStart.push(out.points.length / 2);
    }
  }
  return {
    count: out.door.length, door: Uint32Array.from(out.door), z: Float32Array.from(out.z), height: Float32Array.from(out.height),
    pointStart: Uint32Array.from(out.pointStart), points: Float32Array.from(out.points),
  };
}

/**
 * `u` and one more: front door k's (a home's, not a business's), its whole building's ground floor (the outer ring, a
 * floor tall), so it opens and there's an inside behind it.
 */
export function withHome(u: Units, b: Buildings, d: Doors, k: number): Units {
  const i = d.building[k]!, r = b.ringStart[i]!, ring = b.points.subarray(2 * b.pointStart[r]!, 2 * b.pointStart[r + 1]!);
  const points = new Float32Array(u.points.length + ring.length);
  points.set(u.points);
  points.set(ring, u.points.length);
  return {
    count: u.count + 1, door: Uint32Array.from([...u.door, k]), z: Float32Array.from([...u.z, d.z[k]!]),
    height: Float32Array.from([...u.height, floorHeight(b, i)]),
    pointStart: Uint32Array.from([...u.pointStart, points.length / 2]), points,
  };
}

/** A ring's area (x y interleaved, counterclockwise positive). */
/** The unit whose outline (x, y: m in the cell's frame) is in, or −1 (even–odd, each piece's ring). */
export function unitAt(u: Units, x: number, y: number): number {
  for (let k = 0; k < u.count; k++) {
    const a = u.pointStart[k]!, e = u.pointStart[k + 1]!;
    let inside = false;
    for (let p = a, q = e - 1; p < e; q = p++) {
      const [xi, yi, xj, yj] = [u.points[2 * p]!, u.points[2 * p + 1]!, u.points[2 * q]!, u.points[2 * q + 1]!];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    if (inside) return k;
  }
  return -1;
}

function area(p: number[]): number {
  let s = 0;
  for (let i = 0, n = p.length / 2; i < n; i++) {
    const j = (i + 1) % n;
    s += p[2 * i]! * p[2 * j + 1]! - p[2 * j]! * p[2 * i + 1]!;
  }
  return s / 2;
}
