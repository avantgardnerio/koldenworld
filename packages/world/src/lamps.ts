// Street lamps along a cell's roads: OSM maps few of them (highway=street_lamp is patchy), so they're placed the way
// towns light their streets: along the streets people live and drive on, every SPACING m by the road's class, at the
// kerb on the right (looking from → to), staggered to both kerbs on wide roads; none where the block group's rural
// (its people's mix says), on service roads and tracks, nor in tunnels (lit their own way). The lamp's head is HEIGHT m
// over the ground. And the light buildings give the street: their lit windows' glow all round them, brighter at
// shops' windows, and front doors' porch lights.
//
// Not lit yet: surface parking lots (among the brightest ground in a US city). cellgen doesn't keep amenity=parking
// areas (only named points of interest), so there's nothing to place their lamps on; that needs it to extract them.

import type { Buildings } from "./buildings.ts";
import type { Doors } from "./doors.ts";
import { edgeHalfWidth } from "./road-surface.ts";
import { NO_MIX, ROAD_CLASSES, ROAD_STRUCTURES, type RoadClass, type RoadGraph } from "./road-graph.ts";

/** Metres between lamps, by class; a class not here isn't lit. */
const SPACING: Partial<Record<RoadClass, number>> = {
  motorway: 50, motorway_link: 45, trunk: 40, trunk_link: 40, primary: 32, primary_link: 32, secondary: 32, secondary_link: 32,
  tertiary: 35, tertiary_link: 35, unclassified: 40, residential: 38, living_street: 30,
};
/** The head's height over the ground (m); how far behind the kerb the post stands (m). */
export const LAMP_HEIGHT = 8;
const SETBACK = 0.6;
/** From this many lanes, lamps alternate kerbs. */
const STAGGER_LANES = 4;
const TUNNEL = ROAD_STRUCTURES.indexOf("tunnel");

/**
 * The lamps' heads, x, y, z (cell frame) interleaved, of the edges the cell owns (by their first point). `urban`: the
 * cell's built up (its buildings say), so it's lit wherever few live (a highway, an industrial strip, a rail corridor:
 * a rural block group by its people).
 */
export function streetLamps(
  g: RoadGraph, owns: (x: number, y: number) => boolean, groundAt: (x: number, y: number) => number, urban = false,
): Float32Array {
  const out: number[] = [];
  const { edges, points } = g;
  for (let e = 0; e < edges.count; e++) {
    const spacing = SPACING[ROAD_CLASSES[edges.class[e]!]!];
    if (!spacing || edges.structure[e] === TUNNEL || (!urban && rural(g, e))) continue;
    const p0 = edges.pointStart[e]!, p1 = edges.pointStart[e + 1]!;
    if (!owns(points[2 * p0]!, points[2 * p0 + 1]!)) continue;
    const off = edgeHalfWidth(g, e) + SETBACK, stagger = edges.lanesFwd[e]! + edges.lanesBack[e]! >= STAGGER_LANES;
    // Walk the points, a lamp every `spacing` m, the first half a spacing in (none crowding the intersections).
    let next = spacing / 2, along = 0, k = 0;
    for (let q = p0; q + 1 < p1; q++) {
      const ax = points[2 * q]!, ay = points[2 * q + 1]!, bx = points[2 * q + 2]!, by = points[2 * q + 3]!;
      const len = Math.hypot(bx - ax, by - ay);
      if (len === 0) continue;
      const nx = (by - ay) / len, ny = -(bx - ax) / len;  // to the right
      while (next <= along + len) {
        const t = (next - along) / len, side = stagger && k % 2 === 1 ? -1 : 1;
        const x = ax + (bx - ax) * t + nx * off * side, y = ay + (by - ay) * t + ny * off * side;
        out.push(x, y, groundAt(x, y) + LAMP_HEIGHT);
        next += spacing;
        k++;
      }
      along += len;
    }
  }
  return new Float32Array(out);
}

/** How far out from its wall a door's light falls (m): a shop's window spills across the sidewalk, a porch light's is
 * at the step; the share of front doors with their porch light on (by door, stable). */
const SHOP_OUT = 2.5, PORCH_OUT = 1.2, PORCH_ON = 0.65;

/** Where doors light the ground outside: x, y, z (cell frame) interleaved, shops' (always lit) and front doors' lit. */
export function doorLights(d: Doors): { shops: Float32Array; porches: Float32Array } {
  const shops: number[] = [], porches: number[] = [];
  for (let i = 0; i < d.count; i++) {
    const shop = d.poi[i]! >= 0;
    if (!shop && hash(i) >= PORCH_ON) continue;
    const out = shop ? SHOP_OUT : PORCH_OUT;
    (shop ? shops : porches).push(d.x[i]! + d.uy[i]! * out, d.y[i]! - d.ux[i]! * out, d.z[i]!);
  }
  return { shops: new Float32Array(shops), porches: new Float32Array(porches) };
}

/** A building's glow: how bright, by its height (more floors, more windows), from GLOW_LOW to 1 at GLOW_FULL m. */
const GLOW_LOW = 0.6, GLOW_FULL = 24;
/**
 * What keeps its lights on with the grid down, fuel for its generator delivered first (state priority end-user
 * programs, e.g. Washington's Priority Guidelines: emergency response and lifelines, then critical infrastructure):
 * buildings so tagged, or holding such a place (OSM).
 */
export const PRIORITY_BUILDINGS = new Set(["hospital", "fire_station"]);
export const PRIORITY_PLACES = new Set(["hospital", "clinic", "police", "fire_station", "ranger_station", "military", "water_works"]);

/** Which of a cell's buildings are priority (PRIORITY_BUILDINGS, or one of PRIORITY_PLACES in it). */
export function priorityBuildings(b: Buildings, pois: { count: number; kind: ArrayLike<number>; kinds: string[]; building: ArrayLike<number> }): Set<number> {
  const out = new Set<number>();
  for (let i = 0; i < b.count; i++) if (PRIORITY_BUILDINGS.has(b.kinds[b.kind[i]!]!)) out.add(i);
  for (let j = 0; j < pois.count; j++) if (pois.building[j]! >= 0 && PRIORITY_PLACES.has(pois.kinds[pois.kind[j]!]!)) out.add(pois.building[j]!);
  return out;
}

/** Floats per building glow (buildingGlows). */
export const GLOW_STRIDE = 7;

/**
 * The glow of a cell's buildings' lit windows on the ground round them, one per building standing on the ground: its
 * footprint's box along its longest wall (center x, y, z at its foot; the half-length as a vector along that wall;
 * the half-width), and how bright (by its height). The viewer fades it out from the box's edge. Only the buildings
 * `only` keeps, if given.
 */
export function buildingGlows(b: Buildings, bottom: Float32Array, only?: (i: number) => boolean): Float32Array {
  const out: number[] = [];
  for (let i = 0; i < b.count; i++) {
    if (b.minHeight[i]! > 0 || b.height[i]! < 2.5) continue;  // parts up in the air, sheds: nothing at the ground
    if (only && !only(i)) continue;
    const r = b.ringStart[i]!, q0 = b.pointStart[r]!, q1 = b.pointStart[r + 1]!, p = b.points;
    // Along the longest wall, and across it: the box its points span.
    let ux = 1, uy = 0, longest = 0;
    for (let q = q0; q < q1; q++) {
      const k = q + 1 < q1 ? q + 1 : q0, dx = p[2 * k]! - p[2 * q]!, dy = p[2 * k + 1]! - p[2 * q + 1]!, l = Math.hypot(dx, dy);
      if (l > longest) [longest, ux, uy] = [l, dx / l, dy / l];
    }
    let lo = Infinity, hi = -Infinity, lo2 = Infinity, hi2 = -Infinity;
    for (let q = q0; q < q1; q++) {
      const s = p[2 * q]! * ux + p[2 * q + 1]! * uy, t = -p[2 * q]! * uy + p[2 * q + 1]! * ux;
      [lo, hi, lo2, hi2] = [Math.min(lo, s), Math.max(hi, s), Math.min(lo2, t), Math.max(hi2, t)];
    }
    const s = (lo + hi) / 2, t = (lo2 + hi2) / 2, half = (hi - lo) / 2;
    const glow = GLOW_LOW + (1 - GLOW_LOW) * Math.min(1, b.height[i]! / GLOW_FULL);
    out.push(s * ux - t * uy, s * uy + t * ux, bottom[i]!, ux * half, uy * half, (hi2 - lo2) / 2, glow);
  }
  return new Float32Array(out);
}

/** The ground a cell's buildings cover (m²): their footprints, parts left out (they're within their buildings). */
export function builtArea(b: Buildings): number {
  let sum = 0;
  for (let i = 0; i < b.count; i++) {
    if (b.isPart[i]) continue;
    const r = b.ringStart[i]!, q0 = b.pointStart[r]!, q1 = b.pointStart[r + 1]!, p = b.points;
    let s = 0;
    for (let q = q0; q < q1; q++) {
      const k = q + 1 < q1 ? q + 1 : q0;
      s += p[2 * q]! * p[2 * k + 1]! - p[2 * k]! * p[2 * q + 1]!;
    }
    sum += Math.abs(s) / 2;
  }
  return sum;
}

/** 0..1, stable per integer. */
function hash(i: number): number {
  return ((Math.imul(i ^ 0x9e3779b9, 0x85ebca6b) >>> 0) % 1000) / 1000;
}

/** Whether the edge's people live in a rural block group (unknown: not). */
function rural(g: RoadGraph, e: number): boolean {
  const m = g.edges.mix?.[e];
  if (m === undefined || m === NO_MIX) return false;
  const mix = g.people?.mixes[m];
  return !!mix && !Array.isArray(mix) && "counts" in mix && mix.rural === true;
}
