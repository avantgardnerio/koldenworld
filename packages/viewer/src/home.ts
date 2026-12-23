// The prepper's home (day 0: memory day0-prepper-slice): a house a drive from where they are, its front door, and the
// kerb out front. A house: a front door (not a business's) of a building tagged as a home, or untagged and a house's
// size; between NEAREST and FARTHEST m from them, picked at random. And where their pickup's parked when it starts: at
// a kerb a short walk from them (parkNear).

import { edgeHalfWidth, ROAD_CLASSES, type Buildings, type Doors, type RoadGraph } from "@game/world";

/** How far from them it may be (m, straight): a drive, within the cells loaded round them (main.ts FINE_DISTANCE). */
export const NEAREST = 800, FARTHEST = 2500;
/** Their truck, parked a walk from them: at the kerb nearest a point this far off (m), in a random direction. */
const TRUCK_WALK = 60;
/** Building kinds that are homes; untagged ("yes") ones count if they're a house's size (m², m). */
const HOMES = new Set(["house", "detached", "semidetached_house", "terrace", "bungalow", "duplex", "residential"]);
const HOUSE_AREA: [number, number] = [50, 400], HOUSE_HEIGHT = 12;
/** Its front door no farther than this from the street it's parked on (m): on the street, findable from the truck. */
const DOOR_TO_KERB = 30;
/** The parked truck: this far in from the road's edge (m: its middle, half its width and a little). */
const PARK_IN = 1.3;
/** Not parked on a service road (a driveway, an alley, a parking aisle: OSM's often run up to, or through, the house). */
const SERVICE = ROAD_CLASSES.indexOf("service");
/** Out in front of the door (m): where something over it (main.ts's arrow) hangs clear of the wall. */
const OUT_FRONT = 1.5;
/** Houses tried before giving up this time (main.ts tries again a second on). */
const PICK_TRIES = 40;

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
export function pickHome<C extends HomeCell>(
  cells: readonly C[], me: ArrayLike<number>, random: () => number, nearest = NEAREST, farthest = FARTHEST,
): Home<C> | undefined {
  const found: { cell: C; door: number }[] = [];
  for (const cell of cells) {
    const { footprints: b, doors: d, model: m } = cell;
    if (!b || !d || !cell.roads) continue;
    for (let k = 0; k < d.count; k++) {
      if (d.poi[k]! >= 0 || !isHome(b, d.building[k]!)) continue;
      const x = m[0]! * d.x[k]! + m[4]! * d.y[k]! + m[12]!, y = m[1]! * d.x[k]! + m[5]! * d.y[k]! + m[13]!;
      const r = Math.hypot(x - me[0]!, y - me[1]!);
      if (r >= nearest && r <= farthest) found.push({ cell, door: k });
    }
  }
  // At random, of those with a street close in front (DOOR_TO_KERB; a few tries, then none this time).
  for (let tries = 0; tries < PICK_TRIES && found.length > 0; tries++) {
    const { cell, door: k } = found.splice(Math.floor(random() * found.length), 1)[0]!, d = cell.doors!;
    const spot = kerb(cell.roads!, cell.footprints!, d.x[k]!, d.y[k]!);
    if (spot && Math.hypot(spot.x - d.x[k]!, spot.y - d.y[k]!) <= DOOR_TO_KERB) return home(cell, k, spot);
  }
  return undefined;
}

/** The home at cell's door k, its truck parked at `spot` (cell frame), in the view frame. */
function home<C extends HomeCell>(cell: C, k: number, spot: { x: number; y: number; ux: number; uy: number }): Home<C> {
  const d = cell.doors!, m = cell.model;
  const [dx, dy, dz] = [d.x[k]!, d.y[k]!, d.z[k]!];
  const view = (x: number, y: number, z: number): [number, number, number] => [
    m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, m[2]! * x + m[6]! * y + m[10]! * z + m[14]!,
  ];
  const [px, py] = view(spot.x, spot.y, 0), [ax, ay] = view(spot.x + spot.ux, spot.y + spot.uy, 0);
  // Out of the wall: right of its run (doors.ts).
  const front = view(dx + d.uy[k]! * OUT_FRONT, dy - d.ux[k]! * OUT_FRONT, dz);
  return { cell, doorRow: k, door: view(dx, dy, dz), front, park: [px, py], heading: Math.atan2(ay - py, ax - px) };
}

/**
 * Where their truck's parked as it starts, a walk from `me` (view frame): at the kerb nearest a point TRUCK_WALK m off
 * in a random direction, and which way it faces (radians); undefined if there's no street in the cells loaded.
 */
export function parkNear(cells: readonly HomeCell[], me: ArrayLike<number>, random: () => number): { park: [number, number]; heading: number } | undefined {
  const a = 2 * Math.PI * random(), [tx, ty] = [me[0]! + TRUCK_WALK * Math.cos(a), me[1]! + TRUCK_WALK * Math.sin(a)];
  let best: { park: [number, number]; heading: number } | undefined, bd = Infinity;
  for (const cell of cells) {
    const m = cell.model;
    if (!cell.roads || !cell.footprints || Math.hypot(m[12]! - tx, m[13]! - ty) > CELL_NEAR) continue;
    // The point in the cell's frame (its model's a rotation and a shift: back by its transpose).
    const [dx, dy, dz] = [tx - m[12]!, ty - m[13]!, -m[14]!];
    const [x, y] = [m[0]! * dx + m[1]! * dy + m[2]! * dz, m[4]! * dx + m[5]! * dy + m[6]! * dz];
    const spot = kerb(cell.roads, cell.footprints, x, y);
    if (!spot) continue;
    const view = (u: number, v: number) => [m[0]! * u + m[4]! * v + m[12]!, m[1]! * u + m[5]! * v + m[13]!] as [number, number];
    const park = view(spot.x, spot.y), ahead = view(spot.x + spot.ux, spot.y + spot.uy), d = Math.hypot(park[0] - tx, park[1] - ty);
    if (d < bd) [bd, best] = [d, { park, heading: Math.atan2(ahead[1] - park[1], ahead[0] - park[0]) }];
  }
  return best;
}
/** A cell's middle this near a point (m) for its streets to be looked at (a fine cell's half-diagonal and a little). */
const CELL_NEAR = 1000;

/** Whether building i is a home: tagged as one, or untagged and a house's size. */
function isHome(b: Buildings, i: number): boolean {
  const kind = b.kinds[b.kind[i]!]!;
  if (HOMES.has(kind)) return true;
  if (kind !== "yes" || b.height[i]! > HOUSE_HEIGHT) return false;
  const a = area(b, i);
  return a >= HOUSE_AREA[0] && a <= HOUSE_AREA[1];
}

/**
 * The kerb nearest (x, y) (cell frame): on the nearest street (not a SERVICE road), PARK_IN m in from its edge on the
 * side toward the point, not in a building, and the road's way there (a unit vector).
 */
function kerb(g: RoadGraph, b: Buildings, x: number, y: number): { x: number; y: number; ux: number; uy: number } | undefined {
  let best: { x: number; y: number; ux: number; uy: number } | undefined, bd = Infinity;
  for (let e = 0; e < g.edges.count; e++) {
    if (g.edges.class[e] === SERVICE) continue;
    const in_ = Math.max(0, edgeHalfWidth(g, e) - PARK_IN);
    for (let q = g.edges.pointStart[e]!; q + 1 < g.edges.pointStart[e + 1]!; q++) {
      const ax = g.points[2 * q]!, ay = g.points[2 * q + 1]!, bx = g.points[2 * q + 2]!, by = g.points[2 * q + 3]!;
      const len = Math.hypot(bx - ax, by - ay);
      if (len === 0) continue;
      const ux = (bx - ax) / len, uy = (by - ay) / len, t = Math.max(0, Math.min(len, (x - ax) * ux + (y - ay) * uy));
      const cx = ax + ux * t, cy = ay + uy * t, d = Math.hypot(x - cx, y - cy);
      if (d >= bd) continue;
      // Toward the point: left of the run (+) or right (−); parked facing with the traffic on that side (right-hand
      // traffic: on the left, it faces back along the run).
      const side = Math.sign(-(x - cx) * uy + (y - cy) * ux) || 1, px = cx - uy * side * in_, py = cy + ux * side * in_;
      if (inBuilding(b, px, py)) continue;
      bd = d;
      best = { x: px, y: py, ux: -side * ux, uy: -side * uy };
    }
  }
  return best;
}

/** Whether (x, y) (cell frame) is inside any building's outer ring (even-odd). */
function inBuilding(b: Buildings, x: number, y: number): boolean {
  const p = b.points;
  for (let i = 0; i < b.count; i++) {
    const r = b.ringStart[i]!, q0 = b.pointStart[r]!, q1 = b.pointStart[r + 1]!;
    let inside = false;
    for (let q = q0, k = q1 - 1; q < q1; k = q++) {
      const [ax, ay, bx, by] = [p[2 * q]!, p[2 * q + 1]!, p[2 * k]!, p[2 * k + 1]!];
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    }
    if (inside) return true;
  }
  return false;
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
