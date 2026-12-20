// The showroom (?showroom): one car of every body (world's BODIES, in BODIES' order) side by side on the ground,
// SPACING apart in a row across the camera's start, AHEAD north of it, all facing south toward it; each in one of its
// paints (its slots in turn), or ?showroom=<paint> where it has that one. ?showroom=paints: every body in each of its
// eight paints, a row per paint going away from the camera. To look them over; no traffic unless ?cars=1.

import { BODIES, bodyModel, bodyPaints, type Frame, type Vec3 } from "@game/world";
import { LocalWorld, type LoadedWorld } from "./local-world.ts";

const SPACING = 7;  // m between the cars' middles, across and between rows
const AHEAD = 12;   // m north of the camera's start, the first row
const SLOTS = 8;    // paints per body

export class Showroom {
  private local: LocalWorld;
  private paint: string | null;

  constructor(lat: number, lon: number, w: LoadedWorld, paint: string | null) {
    this.local = new LocalWorld(lat, lon, w);
    this.paint = paint;
  }

  /** Each car, its model and where it is in a view frame. */
  each(view: Frame, add: (model: number, pose: { pos: Vec3; fwd: Vec3 }) => void): void {
    const all = this.paint === "paints";
    BODIES.forEach((_, k) => {
      const x = (k - (BODIES.length - 1) / 2) * SPACING;
      const named = bodyPaints(k).findIndex(([p]) => p === this.paint);
      const slots = all ? [...Array(SLOTS).keys()] : [named >= 0 ? named : k % SLOTS];
      slots.forEach((paint, row) => {
        const y = AHEAD + row * SPACING;
        add(bodyModel(k, paint), this.local.pose(view, x, y, this.local.height(x, y), -Math.PI / 2));
      });
    });
  }
}
