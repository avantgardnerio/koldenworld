// Businesses on their buildings: a cell's points of interest (pois.ts) as signs
// on walls, and which buildings get a shopfront. A business's sign goes on its
// building's outer wall nearest its point (walls at least MIN_WALL long first),
// centered where the point projects onto the wall; several on one wall are laid
// out in order, squeezed to fit. Each sign on a building at street level gets a
// door under it (DOOR), kept inside its wall and clear of the door before it,
// its sill on the ground there. Given the roads, every other building at street
// level (not a shed or garage, nor a part smaller than equipment) gets a front
// door: on the wall facing the nearest road, between two window bays. No door
// opens into another building at street level (a party wall), and a sign goes
// on its business's nearest wall that's open to the outside, if it has one. A
// building's floor level
// is its highest door's sill (without doors, the highest ground under it);
// signs sit just above the shopfront glass, at the top of their door's ground
// floor (streetTop). Pure: the viewer turns them into a mesh.

import { EQUIPMENT_AREA, floorHeight, streetTop, WINDOW_STYLES } from "./building-mesh.ts";
import { buildingGroup, signedArea2, type Buildings } from "./buildings.ts";
import { DOOR, type Doors } from "./doors.ts";
import { POI_CATEGORIES, type Pois } from "./pois.ts";
import { ROAD_STRUCTURES, type RoadGraph } from "./road-graph.ts";

/** Walls shorter than this (m) get a sign only if the building has nothing longer. */
const MIN_WALL = 3;
/** A sign: this tall, this far out from the wall, this thick (m); this wide per character of its name, within limits. */
export const SIGN = { height: 0.6, out: 0.08, thick: 0.06, perChar: 0.28, pad: 0.6, min: 1.6, max: 7, gap: 0.4 };

export interface BusinessSign {
  x: number;
  y: number;
  z: number;          // its center, m in the cell's frame
  dir: number;        // radians: along the wall, the way its text reads
  width: number;
  text: string;
  category: string;   // POI_CATEGORIES
  kind: string;       // "cafe", "bakery", ...
}

/** A front door looks for a road this far from its wall's middle, m; farther, it goes on the longest wall. */
const ROAD_REACH = 80;

/**
 * A cell's business signs, per building row whether it has a shopfront (1), the doors under the signs and (with
 * `roads`) front doors, and each building row's floor level (m in the frame). ground: its height at a point in the
 * frame (default: each building's walls' bottom).
 */
export function businessSigns(
  b: Buildings, p: Pois, roads?: RoadGraph, ground?: (x: number, y: number) => number,
): { signs: BusinessSign[]; shopfront: Uint8Array; doors: Doors; level: Float32Array } {
  const shopfront = new Uint8Array(b.count);
  // A building above the street stands on its walls' bottom.
  const groundAt = (i: number, x: number, y: number) =>
    ground && b.minHeight[i]! <= DOOR.street ? ground(x, y) : b.base[i]! + b.minHeight[i]!;
  // Per sign: its building, and the ground under it (its door's sill).
  const signBuilding: number[] = [], signSill: number[] = [];
  const door = { poi: [] as number[], building: [] as number[], x: [] as number[], y: [] as number[], z: [] as number[], ux: [] as number[], uy: [] as number[] };
  const fp = footprints(b);
  // Each building's businesses, by wall.
  const byWall = new Map<string, { i: number; t: number }[]>();
  for (let k = 0; k < p.count; k++) {
    const i = p.building[k]!;
    shopfront[i] = 1;
    const wall = nearestWall(b, fp, i, p.x[k]!, p.y[k]!);
    if (!wall) continue;
    const key = `${i}:${wall.edge}`;
    if (!byWall.has(key)) byWall.set(key, []);
    byWall.get(key)!.push({ i: k, t: wall.t });
  }

  const signs: BusinessSign[] = [];
  for (const [key, list] of byWall) {
    const [i, edge] = key.split(":").map(Number) as [number, number];
    const r = b.ringStart[i]!, a = b.pointStart[r]!, n = b.pointStart[r + 1]! - a;
    const [px, py, qx, qy] = [
      b.points[2 * (a + edge)]!, b.points[2 * (a + edge) + 1]!,
      b.points[2 * (a + (edge + 1) % n)]!, b.points[2 * (a + (edge + 1) % n) + 1]!,
    ];
    const len = Math.hypot(qx - px, qy - py);
    const [ux, uy] = [(qx - px) / len, (qy - py) / len];
    const [ox, oy] = [uy, -ux];  // outward: rings are CCW, outside on the right
    const text = (k: number) => p.names[p.name[k]!]!;
    // Widths by name, then along the wall in order, pushed apart, then squeezed to fit.
    list.sort((s, t) => s.t - t.t);
    const room = len - 2 * SIGN.gap;
    let widths = list.map(({ i: k }) => Math.min(SIGN.max, Math.max(SIGN.min, SIGN.pad + SIGN.perChar * text(k).length)));
    const total = widths.reduce((s, w) => s + w, 0) + SIGN.gap * (list.length - 1);
    if (total > room) widths = widths.map((w) => (w * Math.max(0, room - SIGN.gap * (list.length - 1))) / (total - SIGN.gap * (list.length - 1)));
    const centers: number[] = [];
    let cursor = SIGN.gap;
    list.forEach(({ t }, j) => {
      const c = Math.max(t * len, cursor + widths[j]! / 2);
      centers.push(c);
      cursor = c + widths[j]! / 2 + SIGN.gap;
    });
    const overflow = cursor - SIGN.gap - (len - SIGN.gap);
    if (overflow > 0) for (let j = 0; j < centers.length; j++) centers[j] = centers[j]! - overflow;
    const out = SIGN.out + SIGN.thick / 2;
    const doors = b.minHeight[i]! <= DOOR.street;
    const [lo, hi] = [DOOR.margin + DOOR.width / 2, len - DOOR.margin - DOOR.width / 2];
    let lastDoor = -Infinity;
    list.forEach(({ i: k }, j) => {
      if (widths[j]! < 0.5) return;  // no room left on this wall
      // Its door: under it, inside the wall, clear of the last one; its height set once its floor level is known.
      const c = Math.min(hi, Math.max(lo, centers[j]!)), [dx, dy] = [px + ux * c, py + uy * c], sill = groundAt(i, dx, dy);
      signs.push({
        x: px + ux * centers[j]! + ox * out, y: py + uy * centers[j]! + oy * out, z: 0,
        dir: Math.atan2(uy, ux), width: widths[j]!, text: text(k),
        category: POI_CATEGORIES[p.category[k]!]!, kind: p.kinds[p.kind[k]!]!,
      });
      signBuilding.push(i);
      signSill.push(sill);
      if (!doors || lo > hi || c - lastDoor < DOOR.width + DOOR.margin || !outside(b, fp, i, dx, dy, ox, oy)) return;
      lastDoor = c;
      door.poi.push(k);
      door.building.push(i);
      door.x.push(dx);
      door.y.push(dy);
      door.z.push(sill);
      door.ux.push(ux);
      door.uy.push(uy);
    });
  }
  if (roads) frontDoors(b, fp, roads, door, (i, x, y) => groundAt(i, x, y));

  // Floor levels: the highest door's sill, else the highest ground under the outer ring.
  const level = new Float32Array(b.count).fill(-Infinity);
  for (let k = 0; k < door.building.length; k++) level[door.building[k]!] = Math.max(level[door.building[k]!]!, door.z[k]!);
  for (let i = 0; i < b.count; i++) {
    if (level[i] !== -Infinity) continue;
    const r = b.ringStart[i]!;
    for (let q = b.pointStart[r]!; q < b.pointStart[r + 1]!; q++) level[i] = Math.max(level[i]!, groundAt(i, b.points[2 * q]!, b.points[2 * q + 1]!));
    if (level[i] === -Infinity || b.minHeight[i]! > DOOR.street) level[i] = b.base[i]! + b.minHeight[i]!;
  }
  signs.forEach((g, n) => {
    const i = signBuilding[n]!;
    g.z = streetTop(level[i]!, floorHeight(b, i), Math.min(signSill[n]!, level[i]!)) - 0.4;
  });
  return {
    signs, shopfront, level,
    doors: {
      count: door.building.length, poi: Int32Array.from(door.poi), building: Int32Array.from(door.building), x: Float32Array.from(door.x),
      y: Float32Array.from(door.y), z: Float32Array.from(door.z), ux: Float32Array.from(door.ux), uy: Float32Array.from(door.uy),
    },
  };
}

/**
 * Front doors (poi −1) for each building at street level that has none, not a utility building nor a part smaller
 * than EQUIPMENT_AREA: on the outer wall whose door would be nearest a road out in front of it (within ROAD_REACH;
 * else on its longest wall), open to the outside, between its two middle window bays (off its middle, where a gable
 * splits the wall), its sill on the ground there.
 */
function frontDoors(
  b: Buildings, fp: Footprints, roads: RoadGraph,
  door: { poi: number[]; building: number[]; x: number[]; y: number[]; z: number[]; ux: number[]; uy: number[] },
  groundAt: (i: number, x: number, y: number) => number,
): void {
  const has = new Uint8Array(b.count);
  for (const i of door.building) has[i] = 1;
  const grid = segmentGrid(roads);
  for (let i = 0; i < b.count; i++) {
    const group = buildingGroup(b.kinds[b.kind[i]!]!);
    if (has[i] || group === "utility" || b.minHeight[i]! > DOOR.street) continue;
    const r = b.ringStart[i]!, a = b.pointStart[r]!, n = b.pointStart[r + 1]! - a;
    if (b.isPart[i] && Math.abs(signedArea2(b.points, a, a + n)) / 2 < EQUIPMENT_AREA) continue;
    const bay = WINDOW_STYLES[group]?.bay ?? 0, half = DOOR.width / 2 + DOOR.margin;
    let best = -1, bestD = Infinity, bestC = 0, bestLen = 0;
    for (let k = 0; k < n; k++) {
      const [px, py] = [b.points[2 * (a + k)]!, b.points[2 * (a + k) + 1]!];
      const [qx, qy] = [b.points[2 * (a + (k + 1) % n)]!, b.points[2 * (a + (k + 1) % n) + 1]!];
      const len = Math.hypot(qx - px, qy - py);
      if (len < 2 * half) continue;
      // Between bays (centered on the wall, as building-mesh lays them out): the bay edge nearest the middle, but not
      // the middle itself; on a wall too short for bays, beside the middle.
      const bays = bay > 0 ? Math.floor(len / bay) : 0;
      const c = Math.min(len - half, len / 2 + (bays % 2 === 1 ? bay / 2 : bays > 0 ? bay : half));
      const [ux, uy] = [(qx - px) / len, (qy - py) / len], [x, y] = [px + ux * c, py + uy * c];
      if (!outside(b, fp, i, x, y, uy, -ux)) continue;
      // Nearest a road; without one in reach, the longest wall.
      const d = nearestInFront(grid, x, y, uy, -ux), score = d < Infinity ? d : ROAD_REACH + 1 / len;
      if (score < bestD) [best, bestD, bestC, bestLen] = [k, score, c, len];
    }
    if (best < 0) continue;
    const [px, py] = [b.points[2 * (a + best)]!, b.points[2 * (a + best) + 1]!];
    const [qx, qy] = [b.points[2 * (a + (best + 1) % n)]!, b.points[2 * (a + (best + 1) % n) + 1]!];
    const [ux, uy] = [(qx - px) / bestLen, (qy - py) / bestLen], [x, y] = [px + ux * bestC, py + uy * bestC];
    door.poi.push(-1);
    door.building.push(i);
    door.x.push(x);
    door.y.push(y);
    door.z.push(groundAt(i, x, y));
    door.ux.push(ux);
    door.uy.push(uy);
  }
}

/** The outer rings of buildings at street level, bucketed by their bounds on a square grid (CSR), for outside. */
interface Footprints { x0: number; y0: number; nx: number; ny: number; start: Uint32Array; items: Uint32Array }

function footprints(b: Buildings): Footprints {
  const bounds = new Float32Array(4 * b.count);
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < b.count; i++) {
    const r = b.ringStart[i]!;
    let [bx0, by0, bx1, by1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let q = b.pointStart[r]!; q < b.pointStart[r + 1]!; q++) {
      [bx0, by0] = [Math.min(bx0, b.points[2 * q]!), Math.min(by0, b.points[2 * q + 1]!)];
      [bx1, by1] = [Math.max(bx1, b.points[2 * q]!), Math.max(by1, b.points[2 * q + 1]!)];
    }
    bounds.set([bx0, by0, bx1, by1], 4 * i);
    if (b.minHeight[i]! <= DOOR.street && bx0 <= bx1) [x0, y0, x1, y1] = [Math.min(x0, bx0), Math.min(y0, by0), Math.max(x1, bx1), Math.max(y1, by1)];
  }
  if (x0 > x1) return { x0: 0, y0: 0, nx: 0, ny: 0, start: new Uint32Array(1), items: new Uint32Array(0) };
  const nx = Math.floor((x1 - x0) / GRID) + 1, ny = Math.floor((y1 - y0) / GRID) + 1;
  const start = new Uint32Array(nx * ny + 1);
  const each = (visit: (cell: number, i: number) => void) => {
    for (let i = 0; i < b.count; i++) {
      if (b.minHeight[i]! > DOOR.street || !(bounds[4 * i]! <= bounds[4 * i + 2]!)) continue;
      const [i0, j0] = [Math.floor((bounds[4 * i]! - x0) / GRID), Math.floor((bounds[4 * i + 1]! - y0) / GRID)];
      const [i1, j1] = [Math.floor((bounds[4 * i + 2]! - x0) / GRID), Math.floor((bounds[4 * i + 3]! - y0) / GRID)];
      for (let j = j0; j <= j1; j++) for (let k = i0; k <= i1; k++) visit(j * nx + k, i);
    }
  };
  each((cell) => start[cell + 1]!++);
  for (let c = 0; c < nx * ny; c++) start[c + 1]! += start[c]!;
  const fill = start.slice(0, nx * ny), items = new Uint32Array(start[nx * ny]!);
  each((cell, i) => { items[fill[cell]!++] = i; });
  return { x0, y0, nx, ny, start, items };
}

/**
 * Out from building i's wall at (x, y) (outward (ox, oy)), every OUT_STEP m to OUT: not inside another building at
 * street level.
 */
function outside(b: Buildings, fp: Footprints, i: number, x: number, y: number, ox: number, oy: number): boolean {
  for (let d = OUT_STEP; d <= OUT + 1e-9; d += OUT_STEP) {
    const [px, py] = [x + d * ox, y + d * oy];
    const [cx, cy] = [Math.floor((px - fp.x0) / GRID), Math.floor((py - fp.y0) / GRID)];
    if (cx < 0 || cy < 0 || cx >= fp.nx || cy >= fp.ny) continue;
    for (let s = fp.start[cy * fp.nx + cx]!; s < fp.start[cy * fp.nx + cx + 1]!; s++) {
      const j = fp.items[s]!;
      if (j !== i && inRing(b, j, px, py)) return false;
    }
  }
  return true;
}
/** How far out from a wall outside looks, m: room to walk up to a door, so none opens onto a gap between buildings. */
const OUT = 2;
const OUT_STEP = 0.5;

/** Whether (x, y) is inside building row j's outer ring (even–odd). */
function inRing(b: Buildings, j: number, x: number, y: number): boolean {
  const r = b.ringStart[j]!, a = b.pointStart[r]!, e = b.pointStart[r + 1]!;
  let inside = false;
  for (let p = a, q = e - 1; p < e; q = p++) {
    const [xi, yi, xj, yj] = [b.points[2 * p]!, b.points[2 * p + 1]!, b.points[2 * q]!, b.points[2 * q + 1]!];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Road segments (not in tunnels) bucketed on a square grid (CSR), for nearestInFront. */
interface SegmentGrid { x0: number; y0: number; nx: number; ny: number; start: Uint32Array; items: Float32Array }
const GRID = 40;

function segmentGrid(g: RoadGraph): SegmentGrid {
  const tunnel = ROAD_STRUCTURES.indexOf("tunnel");
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let q = 0; q < g.points.length; q += 2) {
    [x0, y0] = [Math.min(x0, g.points[q]!), Math.min(y0, g.points[q + 1]!)];
    [x1, y1] = [Math.max(x1, g.points[q]!), Math.max(y1, g.points[q + 1]!)];
  }
  if (x0 > x1) return { x0: 0, y0: 0, nx: 0, ny: 0, start: new Uint32Array(1), items: new Float32Array(0) };
  const nx = Math.floor((x1 - x0) / GRID) + 1, ny = Math.floor((y1 - y0) / GRID) + 1;
  const start = new Uint32Array(nx * ny + 1);
  // Each segment in the bucket of its middle; queries reach a bucket further for segments up to GRID long.
  const each = (visit: (cell: number, p: number) => void) => {
    for (let e = 0; e < g.edges.count; e++) {
      if (g.edges.structure[e] === tunnel) continue;
      for (let p = g.edges.pointStart[e]!; p + 1 < g.edges.pointStart[e + 1]!; p++) {
        const mx = (g.points[2 * p]! + g.points[2 * p + 2]!) / 2, my = (g.points[2 * p + 1]! + g.points[2 * p + 3]!) / 2;
        visit(Math.floor((my - y0) / GRID) * nx + Math.floor((mx - x0) / GRID), p);
      }
    }
  };
  each((cell) => start[cell + 1]!++);
  for (let c = 0; c < nx * ny; c++) start[c + 1]! += start[c]!;
  const fill = start.slice(0, nx * ny), items = new Float32Array(4 * start[nx * ny]!);
  each((cell, p) => items.set(g.points.subarray(2 * p, 2 * p + 4), 4 * fill[cell]!++));
  return { x0, y0, nx, ny, start, items };
}

/** The distance from (x, y) to the nearest road point out in front of it (outward (ox, oy)); Infinity past ROAD_REACH. */
function nearestInFront(g: SegmentGrid, x: number, y: number, ox: number, oy: number): number {
  let best = Infinity;
  const reach = Math.ceil(ROAD_REACH / GRID) + 1, cx = Math.floor((x - g.x0) / GRID), cy = Math.floor((y - g.y0) / GRID);
  for (let j = Math.max(0, cy - reach); j <= Math.min(g.ny - 1, cy + reach); j++) {
    for (let i = Math.max(0, cx - reach); i <= Math.min(g.nx - 1, cx + reach); i++) {
      for (let s = g.start[j * g.nx + i]!; s < g.start[j * g.nx + i + 1]!; s++) {
        const [ax, ay, bx, by] = [g.items[4 * s]!, g.items[4 * s + 1]!, g.items[4 * s + 2]!, g.items[4 * s + 3]!];
        const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
        const [qx, qy] = [ax + t * dx - x, ay + t * dy - y];
        if (qx * ox + qy * oy <= 0) continue;
        const d = Math.hypot(qx, qy);
        if (d < best && d <= ROAD_REACH) best = d;
      }
    }
  }
  return best;
}

/**
 * The outer wall of building row i nearest a point (walls open to the outside at that point first, then walls
 * MIN_WALL long), and where along it (0..1).
 */
function nearestWall(b: Buildings, fp: Footprints, i: number, x: number, y: number): { edge: number; t: number } | null {
  const r = b.ringStart[i]!, a = b.pointStart[r]!, n = b.pointStart[r + 1]! - a;
  let best: { edge: number; t: number } | null = null, bestD = Infinity, bestRank = -1;
  for (let k = 0; k < n; k++) {
    const [px, py] = [b.points[2 * (a + k)]!, b.points[2 * (a + k) + 1]!];
    const [qx, qy] = [b.points[2 * (a + (k + 1) % n)]!, b.points[2 * (a + (k + 1) % n) + 1]!];
    const dx = qx - px, dy = qy - py, len2 = dx * dx + dy * dy;
    if (len2 === 0) continue;
    const t = Math.max(0, Math.min(1, ((x - px) * dx + (y - py) * dy) / len2));
    const d = Math.hypot(x - (px + t * dx), y - (py + t * dy));
    const len = Math.sqrt(len2), open = outside(b, fp, i, px + t * dx, py + t * dy, dy / len, -dx / len);
    const rank = (open ? 2 : 0) + (len >= MIN_WALL ? 1 : 0);
    if (rank > bestRank || (rank === bestRank && d < bestD)) [best, bestD, bestRank] = [{ edge: k, t }, d, rank];
  }
  return best;
}
