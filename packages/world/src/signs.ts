// Street name signs (decision 35): one per intersection, on the corner between
// two differently named streets, standing in the grass strip just behind the
// curb. Its spot comes from the same rule as the street polygons' corners
// (@game/streets): along the gap's bisector, as far as it takes to be the
// same distance from both streets' centerlines; here, their half widths plus
// SIGN_SETBACK. Two blades, each along the street it names.
//
// Pure: the viewer turns these into a mesh.

import type { RoadGraph } from "./road-graph.ts";
import { edgeHalfWidth } from "./road-surface.ts";

/** m behind the curb: the middle of the grass strip. */
export const SIGN_SETBACK = 0.75;
const MITER = 4;

/**
 * Street signs, as columns: each at (x, y), z the ground at its foot (the road's height there), in the graph's frame;
 * two blades, sign i's at 2i and 2i + 1: its text (a row of `texts`) and dir (radians, the street's direction from the
 * corner's node). `gone`: 1 once it's been yanked out; it lasts as long as the table (the cell's).
 */
export interface StreetSigns {
  count: number;
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  text: Int32Array;
  dir: Float32Array;
  texts: string[];
  gone: Uint8Array;
}

/** What can be done to each kind of thing, in order: a click does the first. */
export const ACTIONS = { streetSign: ["yank"], droppedSign: ["pick up"], clerk: ["talk"], stranger: ["talk"], container: ["pry open"], crate: ["pick up"], load: ["load"] } as const;

const WORDS: Record<string, string> = {
  North: "N", South: "S", East: "E", West: "W", Northeast: "NE", Northwest: "NW", Southeast: "SE", Southwest: "SW",
  Street: "St", Avenue: "Ave", Boulevard: "Blvd", Drive: "Dr", Road: "Rd", Lane: "Ln", Court: "Ct", Place: "Pl",
  Parkway: "Pkwy", Highway: "Hwy", Circle: "Cir", Terrace: "Ter", Way: "Way", Trail: "Trl", Square: "Sq",
};

/** A street name as US signs show it: "East 7th Avenue" → "E 7th Ave". */
export const signText = (name: string) => name.split(" ").map((w) => WORDS[w] ?? w).join(" ");

/** The signs at the intersections `owns` accepts (by node position in the graph's frame). */
export function streetSigns(g: RoadGraph, owns: (x: number, y: number) => boolean): StreetSigns {
  const x: number[] = [], y: number[] = [], z: number[] = [], text: number[] = [], dir: number[] = [];
  const texts: string[] = [], rows = new Map<string, number>();
  const row = (t: string) => {
    let r = rows.get(t);
    if (r === undefined) rows.set(t, r = texts.push(t) - 1);
    return r;
  };
  for (let n = 0; n < g.nodes.count; n++) {
    const first = g.nodes.edgeStart[n]!, last = g.nodes.edgeStart[n + 1]!;
    if (last - first < 3) continue;
    const x0 = g.nodes.x[n]!, y0 = g.nodes.y[n]!;
    if (!owns(x0, y0)) continue;
    // The streets leaving this node, by direction (from their first segment), with their names.
    const ends: { dir: number; name: string; hw: number }[] = [];
    for (let k = first; k < last; k++) {
      const e = g.nodes.edgeList[k]!, p0 = g.edges.pointStart[e]!, p1 = g.edges.pointStart[e + 1]! - 1;
      const [p, q] = g.edges.from[e] === n ? [p0, p0 + 1] : [p1, p1 - 1];
      const dir = Math.atan2(g.points[2 * q + 1]! - g.points[2 * p + 1]!, g.points[2 * q]! - g.points[2 * p]!);
      ends.push({ dir, name: g.names[g.edges.name[e]!] ?? "", hw: edgeHalfWidth(g, e) });
    }
    ends.sort((a, b) => a.dir - b.dir);
    // The corners between two differently named streets; of those, the one facing most south-east.
    let score = -Infinity, best = -1, bestMid = 0, bestD = 0;
    ends.forEach((a, i) => {
      const b = ends[(i + 1) % ends.length]!, to = i + 1 < ends.length ? b.dir : b.dir + 2 * Math.PI;
      if (!a.name || !b.name || a.name === b.name) return;
      const half = (to - a.dir) / 2, mid = a.dir + half, reach = (a.hw + b.hw) / 2 + SIGN_SETBACK;
      const s = Math.cos(mid + Math.PI / 4);
      if (s <= score) return;
      [score, best, bestMid, bestD] = [s, i, mid, Math.min(reach / Math.sin(half), MITER * reach)];
    });
    if (best < 0) continue;
    const a = ends[best]!, b = ends[(best + 1) % ends.length]!;
    x.push(x0 + Math.cos(bestMid) * bestD);
    y.push(y0 + Math.sin(bestMid) * bestD);
    z.push(g.nodes.z[n]!);
    text.push(row(signText(a.name)), row(signText(b.name)));
    dir.push(a.dir, b.dir);
  }
  return {
    count: x.length, x: Float32Array.from(x), y: Float32Array.from(y), z: Float32Array.from(z),
    text: Int32Array.from(text), dir: Float32Array.from(dir), texts, gone: new Uint8Array(x.length),
  };
}
