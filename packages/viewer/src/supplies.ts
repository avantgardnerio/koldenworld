// The prepper's supplies for the rally point (day 0: memory day0-prepper-slice): staged in a row just inside his front
// door, as a prepper keeps his go gear; carried out one at a time in his arms, into his truck's bed. Each where it is
// (the house, his arms, the truck), and where it stands in the house (the cell's frame). And his bathtub, well in from
// the door near the back of the house, to fill with water in his WaterBOB while there's pressure (WATERBOB).

import type { Buildings, Doors, Prop } from "@game/world";

/** A WaterBOB: its gallons full, filling at this many a minute (a tub's tap); how far in from the back wall the tub stands. */
export const WATERBOB = { gallons: 100, perMinute: 5, fromBack: 1.2 };

/**
 * What's staged: two buckets of dry goods (rice, beans), the radios, the batteries, two jugs of water; a camping pack
 * (CAMPING_PACK: its own job, not the grey man's pack he wears), a twin-bucket latrine kit, two cans of stabilized gas,
 * an envelope of cash (into the wallet), a portable power station (an EcoFlow) and its folding solar panels (quiet
 * power: what they charge, to come).
 */
export const SUPPLIES: readonly Prop[] = [
  "bucket", "bucket", "radios", "batteries", "jug", "jug", "pack", "latrine", "jerry", "jerry", "cash", "ecoflow", "panels",
  ...(["rifleCase", "carrier", "belt"] as const),
];
/** What's in the gun safe till it's opened (then out beside it, to carry to the truck: they don't hide). */
export const IN_SAFE: readonly Prop[] = ["rifleCase", "carrier", "belt"];
/** The rows: the first this far in from the door (m), each next this much farther; things APART apart along them. */
const IN = 1.3, ROWS = 0.8, APART = 0.6;
/** What's in the camping pack: to cook, drink, sleep and keep going out there. */
export const CAMPING_PACK = [
  "camp stove", "fuel canisters", "filter bottles", "CamelBaks", "camp meals", "lighters", "fire starters", "bedroll",
  "sleeping bag and bivy", "Fresnel lens", "2 gal drip filter", "toilet paper", "headlamp", "first aid kit", "tarp and paracord",
  "multitool", "work gloves", "emergency blankets", "purification tablets", "N95 masks", "trash bags",
];
/** The gun safe stands this far from the tub (m). How clear of the walls (m: about half its size) each must be. */
const SAFE_BESIDE = 1.6, TUB_CLEAR = 0.85, SAFE_CLEAR = 0.5, ITEM_CLEAR = 0.3;
/** The cash in the envelope ($, small bills). */
export const ENVELOPE = 1000;

/**
 * Where each is: in the house, in their arms, in the truck's bed, gone (in the wallet: the cash; put on: the gear), or
 * still in the gun safe.
 */
export const AT = { house: 0, arms: 1, truck: 2, gone: 3, safe: 4 } as const;

export interface Supplies {
  at: Uint8Array;        // per supply: AT
  x: Float32Array;       // in the house (the cell's frame)
  y: Float32Array;
  z: Float32Array;
  fx: number;            // which way they face: out, toward the door
  fy: number;
  tub: [number, number, number];  // the bathtub (the cell's frame), facing the same way
  water: number;         // gallons in the WaterBOB in it
  filling: boolean;      // being filled
  safe: [number, number, number]; // the gun safe beside the tub, facing the same way
  safeOpen: boolean;     // opened: what's in it taken
}

/**
 * In the house behind front door k of `d` (its building in `b`), each in the first spot it fits (inside, clear of
 * the walls by half its size, apart from what's placed already): the tub as deep in from the door as it fits (near
 * the back: WATERBOB.fromBack m short of it), shifting sideways if it must; the safe beside it, either side, or
 * nearer the door; then the staged things as near the door as they fit, row by row.
 */
export function stageSupplies(d: Doors, k: number, b: Buildings): Supplies {
  const n = SUPPLIES.length, [ux, uy] = [d.ux[k]!, d.uy[k]!], [ix, iy] = [-uy, ux];  // along the wall; inward
  const s: Supplies = {
    at: new Uint8Array(n), x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n).fill(d.z[k]!), fx: -ix, fy: -iy,
    tub: [0, 0, d.z[k]!], water: 0, filling: false, safe: [0, 0, d.z[k]!], safeOpen: false,
  };
  const i0 = d.building[k]!, at = (t: number, along: number): [number, number] => [d.x[k]! + ix * t + ux * along, d.y[k]! + iy * t + uy * along];
  const placed: [number, number, number][] = [];  // x, y, radius
  /** The first of `spots` that's inside by `clear` and `apart` m clear of what's placed (or the first, if none is). */
  const place = (spots: [number, number][], clear: number, apart: number): [number, number] => {
    const ok = spots.find(([x, y]) => wellInside(b, i0, x, y, clear) && placed.every(([px, py, pr]) => Math.hypot(x - px, y - py) >= pr + apart));
    const [x, y] = ok ?? spots[0]!;
    placed.push([x, y, apart]);
    return [x, y];
  };
  // How deep the building goes in from the door: its ring's farthest point that way.
  const r = b.ringStart[i0]!;
  let deep = 0;
  for (let q = b.pointStart[r]!; q < b.pointStart[r + 1]!; q++) {
    deep = Math.max(deep, (b.points[2 * q]! - d.x[k]!) * ix + (b.points[2 * q + 1]! - d.y[k]!) * iy);
  }
  const sideways = [0, -1, 1, -2, 2, -3, 3, -4, 4];
  const tubSpots: [number, number][] = [];
  for (let t = deep - WATERBOB.fromBack; t >= IN + ROWS + 1; t -= 0.5) for (const a of sideways) tubSpots.push(at(t, a));
  [s.tub[0], s.tub[1]] = place(tubSpots.length ? tubSpots : [at(IN + ROWS + 1.5, 0)], TUB_CLEAR, TUB_CLEAR);
  const [tx, ty] = s.tub;
  [s.safe[0], s.safe[1]] = place([
    [tx + ux * SAFE_BESIDE, ty + uy * SAFE_BESIDE], [tx - ux * SAFE_BESIDE, ty - uy * SAFE_BESIDE],
    [tx - ix * SAFE_BESIDE, ty - iy * SAFE_BESIDE], ...sideways.map((a) => at(IN + 2 * ROWS, a * APART)),
  ], SAFE_CLEAR, SAFE_CLEAR);
  // The staged things: rows in from the door, each nearest the door's line first; what's in the safe, out in front of
  // it (once it's open).
  const rows: [number, number][] = [];
  for (let row = 0; row < 8; row++) for (let a = 0; a <= 12; a++) rows.push(at(IN + row * ROWS, (a % 2 ? -1 : 1) * Math.ceil(a / 2) * APART));
  const [sx, sy] = s.safe, byTheSafe: [number, number][] = [];
  for (let t = 1; t <= 3; t++) for (const a of sideways) byTheSafe.push([sx - ix * t * APART * 1.5 + ux * a * APART, sy - iy * t * APART * 1.5 + uy * a * APART]);
  for (let i = 0; i < n; i++) {
    const locked = IN_SAFE.includes(SUPPLIES[i]!);
    if (locked) s.at[i] = AT.safe;
    [s.x[i], s.y[i]] = place(locked ? byTheSafe : rows, ITEM_CLEAR, APART / 2);
  }
  return s;
}

/** Whether (x, y) is inside building i's outer ring, and at least `clear` m from every wall. */
function wellInside(b: Buildings, i: number, x: number, y: number, clear: number): boolean {
  const r = b.ringStart[i]!, p = b.points, q0 = b.pointStart[r]!, q1 = b.pointStart[r + 1]!;
  let odd = false;
  for (let q = q0, j = q1 - 1; q < q1; j = q++) {
    const [xi, yi, xj, yj] = [p[2 * q]!, p[2 * q + 1]!, p[2 * j]!, p[2 * j + 1]!];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) odd = !odd;
    // Its distance to this wall.
    const [dx, dy] = [xi - xj, yi - yj], l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - xj) * dx + (y - yj) * dy) / l2)) : 0;
    if (Math.hypot(x - xj - t * dx, y - yj - t * dy) < clear) return false;
  }
  return odd;
}

/** The one in their arms, or −1. */
export const inArms = (s: Supplies): number => s.at.indexOf(AT.arms);

/** How many are left in the house. */
export const leftInHouse = (s: Supplies): number => s.at.reduce((a, v) => a + (v === AT.house ? 1 : 0), 0);
