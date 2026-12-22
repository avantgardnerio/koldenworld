// Street lamps along a cell's roads: OSM maps few of them (highway=street_lamp is patchy), so they're placed the way
// towns light their streets: along the streets people live and drive on, every SPACING m by the road's class, at the
// kerb on the right (looking from → to), staggered to both kerbs on wide roads; none where the block group's rural
// (its people's mix says), on service roads and tracks, nor in tunnels (lit their own way). The lamp's head is HEIGHT m
// over the ground.

import { edgeHalfWidth } from "./road-surface.ts";
import { NO_MIX, ROAD_CLASSES, ROAD_STRUCTURES, type RoadClass, type RoadGraph } from "./road-graph.ts";

/** Metres between lamps, by class; a class not here isn't lit. */
const SPACING: Partial<Record<RoadClass, number>> = {
  motorway_link: 45, trunk: 40, trunk_link: 40, primary: 32, primary_link: 32, secondary: 32, secondary_link: 32,
  tertiary: 35, tertiary_link: 35, unclassified: 40, residential: 38, living_street: 30,
};
/** The head's height over the ground (m); how far behind the kerb the post stands (m). */
export const LAMP_HEIGHT = 8;
const SETBACK = 0.6;
/** From this many lanes, lamps alternate kerbs. */
const STAGGER_LANES = 4;
const TUNNEL = ROAD_STRUCTURES.indexOf("tunnel");

/** The lamps' heads, x, y, z (cell frame) interleaved, of the edges the cell owns (by their first point). */
export function streetLamps(g: RoadGraph, owns: (x: number, y: number) => boolean, groundAt: (x: number, y: number) => number): Float32Array {
  const out: number[] = [];
  const { edges, points } = g;
  for (let e = 0; e < edges.count; e++) {
    const spacing = SPACING[ROAD_CLASSES[edges.class[e]!]!];
    if (!spacing || edges.structure[e] === TUNNEL || rural(g, e)) continue;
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

/** Whether the edge's people live in a rural block group (unknown: not). */
function rural(g: RoadGraph, e: number): boolean {
  const m = g.edges.mix?.[e];
  if (m === undefined || m === NO_MIX) return false;
  const mix = g.people?.mixes[m];
  return !!mix && !Array.isArray(mix) && "counts" in mix && mix.rural === true;
}
