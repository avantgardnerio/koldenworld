// The prepper's supplies for the rally point (day 0: memory day0-prepper-slice): staged in a row just inside his front
// door, as a prepper keeps his go gear; carried out one at a time in his arms, into his truck's bed. Each where it is
// (the house, his arms, the truck), and where it stands in the house (the cell's frame).

import type { Doors, Prop } from "@game/world";

/** What's staged: two buckets of dry goods (rice, beans), the radios, the batteries, two jugs of water. */
export const SUPPLIES: readonly Prop[] = ["bucket", "bucket", "radios", "batteries", "jug", "jug"];
/** The row: this far in from the door (m), this far apart along the wall. */
const IN = 1.3, APART = 0.6;

export const AT = { house: 0, arms: 1, truck: 2 } as const;

export interface Supplies {
  at: Uint8Array;        // per supply: AT
  x: Float32Array;       // in the house (the cell's frame)
  y: Float32Array;
  z: Float32Array;
  fx: number;            // which way they face: out, toward the door
  fy: number;
}

/** Staged just inside front door k of `d`: a row along its wall, IN m in. */
export function stageSupplies(d: Doors, k: number): Supplies {
  const n = SUPPLIES.length, [ux, uy] = [d.ux[k]!, d.uy[k]!], [ix, iy] = [-uy, ux];  // along the wall; inward
  const s = { at: new Uint8Array(n), x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n).fill(d.z[k]!), fx: -ix, fy: -iy };
  for (let i = 0; i < n; i++) {
    const along = (i - (n - 1) / 2) * APART;
    s.x[i] = d.x[k]! + ix * IN + ux * along;
    s.y[i] = d.y[k]! + iy * IN + uy * along;
  }
  return s;
}

/** The one in their arms, or −1. */
export const inArms = (s: Supplies): number => s.at.indexOf(AT.arms);

/** How many are left in the house. */
export const leftInHouse = (s: Supplies): number => s.at.reduce((a, v) => a + (v === AT.house ? 1 : 0), 0);
