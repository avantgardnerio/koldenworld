// The prepper's home (day 0: memory day0-prepper-slice): a house near where they are, its front door, and the kerb
// out front where their pickup's parked. A house: a front door (not a business's) of a building tagged as a home, or
// untagged and a house's size; between NEAREST and FARTHEST m from them (a run, not a drive), picked at random.

import { edgeHalfWidth, type Buildings, type Doors, type RoadGraph } from "@game/world";

/** How far from them it may be (m, straight). */
const NEAREST = 120, FARTHEST = 500;
/** Building kinds that are homes; untagged ("yes") ones count if they're a house's size (m², m). */
const HOMES = new Set(["house", "detached", "semidetached_house", "terrace", "bungalow", "duplex", "residential"]);
const HOUSE_AREA: [number, number] = [50, 400], HOUSE_HEIGHT = 12;
/** The parked truck: this far in from the road's edge (m: its middle, half its width and a little). */
const PARK_IN = 1.3;
/** Out in front of the door (m): where something over it (main.ts's arrow) hangs clear of the wall. */
const OUT_FRONT = 1.5;

/** What it needs of a fine cell: its buildings, doors, roads, and its cell → view transform. */
export interface HomeCell {
  footprints?: Buildings;
  doors?: Doors;
  roads?: RoadGraph;
  model: Float32Array;
}

/**
 * A home, in the view frame at the time: its front door, a point just out in front of it (OUT_FRONT m), where the
 * truck's parked and which way it faces (radians).
 */
export interface Home<C extends HomeCell = HomeCell> {
  cell: C;      // the cell it's in
  doorRow: number;  // its front door: a row of the cell's doors
  door: [number, number, number];
  front: [number, number, number];
  park: [number, number];
  heading: number;
}

/** A home near `me` (view frame) among `cells`, at random (`random`: 0..1); undefined if none's loaded near. */
export function pickHome<C extends HomeCell>(cells: readonly C[], me: ArrayLike<number>, random: () => number): Home<C> | undefined {
  const found: { cell: C; door: number }[] = [];
  for (const cell of cells) {
    const { footprints: b, doors: d, model: m } = cell;
    if (!b || !d || !cell.roads) continue;
    for (let k = 0; k < d.count; k++) {
      if (d.poi[k]! >= 0 || !isHome(b, d.building[k]!)) continue;
      const x = m[0]! * d.x[k]! + m[4]! * d.y[k]! + m[12]!, y = m[1]! * d.x[k]! + m[5]! * d.y[k]! + m[13]!;
      const r = Math.hypot(x - me[0]!, y - me[1]!);
      if (r >= NEAREST && r <= FARTHEST) found.push({ cell, door: k });
    }
  }
  if (found.length === 0) return undefined;
  const { cell, door: k } = found[Math.floor(random() * found.length)]!, d = cell.doors!, m = cell.model;
  const [dx, dy, dz] = [d.x[k]!, d.y[k]!, d.z[k]!];
  const spot = kerb(cell.roads!, dx, dy);
  if (!spot) return undefined;
  const view = (x: number, y: number, z: number): [number, number, number] => [
    m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, m[2]! * x + m[6]! * y + m[10]! * z + m[14]!,
  ];
  const [px, py] = view(spot.x, spot.y, 0), [ax, ay] = view(spot.x + spot.ux, spot.y + spot.uy, 0);
  // Out of the wall: right of its run (doors.ts).
  const front = view(dx + d.uy[k]! * OUT_FRONT, dy - d.ux[k]! * OUT_FRONT, dz);
  return { cell, doorRow: k, door: view(dx, dy, dz), front, park: [px, py], heading: Math.atan2(ay - py, ax - px) };
}

/** Whether building i is a home: tagged as one, or untagged and a house's size. */
function isHome(b: Buildings, i: number): boolean {
  const kind = b.kinds[b.kind[i]!]!;
  if (HOMES.has(kind)) return true;
  if (kind !== "yes" || b.height[i]! > HOUSE_HEIGHT) return false;
  const a = area(b, i);
  return a >= HOUSE_AREA[0] && a <= HOUSE_AREA[1];
}

/**
 * The kerb nearest (x, y) (cell frame): on the nearest road, PARK_IN m in from its edge on the side toward the point,
 * and the road's way there (a unit vector).
 */
function kerb(g: RoadGraph, x: number, y: number): { x: number; y: number; ux: number; uy: number } | undefined {
  let best: { x: number; y: number; ux: number; uy: number } | undefined, bd = Infinity;
  for (let e = 0; e < g.edges.count; e++) {
    const in_ = edgeHalfWidth(g, e) - PARK_IN;
    for (let q = g.edges.pointStart[e]!; q + 1 < g.edges.pointStart[e + 1]!; q++) {
      const ax = g.points[2 * q]!, ay = g.points[2 * q + 1]!, bx = g.points[2 * q + 2]!, by = g.points[2 * q + 3]!;
      const len = Math.hypot(bx - ax, by - ay);
      if (len === 0) continue;
      const ux = (bx - ax) / len, uy = (by - ay) / len, t = Math.max(0, Math.min(len, (x - ax) * ux + (y - ay) * uy));
      const cx = ax + ux * t, cy = ay + uy * t, d = Math.hypot(x - cx, y - cy);
      if (d >= bd) continue;
      // Toward the point: left of the run (+) or right (−); parked facing with the traffic on that side (right-hand
      // traffic: on the left, it faces back along the run).
      const side = Math.sign(-(x - cx) * uy + (y - cy) * ux) || 1;
      bd = d;
      best = { x: cx - uy * side * in_, y: cy + ux * side * in_, ux: -side * ux, uy: -side * uy };
    }
  }
  return best;
}

/** A building's outer ring's area (m², shoelace). */
function area(b: Buildings, i: number): number {
  const r = b.ringStart[i]!, q0 = b.pointStart[r]!, q1 = b.pointStart[r + 1]!, p = b.points;
  let s = 0;
  for (let q = q0; q < q1; q++) {
    const k = q + 1 < q1 ? q + 1 : q0;
    s += p[2 * q]! * p[2 * k + 1]! - p[2 * k]! * p[2 * q + 1]!;
  }
  return Math.abs(s) / 2;
}
