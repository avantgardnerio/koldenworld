// The showroom (?showroom): one car of every body (world's BODIES, in BODIES' order) side by side on the ground,
// SPACING apart in a row across the camera's start, AHEAD north of it, all facing south toward it; each in its own
// paint (CAR_PAINTS in turn) unless ?showroom=<paint> picks one. To look each one over; no traffic unless ?cars=1.

import { BODIES, bodyModel, CAR_PAINTS, type Frame, type Vec3 } from "@game/world";
import { LocalWorld, type LoadedWorld } from "./local-world.ts";

const SPACING = 7;  // m between the cars' middles
const AHEAD = 12;   // m north of the camera's start

export class Showroom {
  private local: LocalWorld;
  private paint: number;

  constructor(lat: number, lon: number, w: LoadedWorld, paint: string | null) {
    this.local = new LocalWorld(lat, lon, w);
    this.paint = CAR_PAINTS.indexOf(paint as (typeof CAR_PAINTS)[number]);
  }

  /** Each car, its model and where it is in a view frame. */
  each(view: Frame, add: (model: number, pose: { pos: Vec3; fwd: Vec3 }) => void): void {
    BODIES.forEach((_, k) => {
      const x = (k - (BODIES.length - 1) / 2) * SPACING;
      const paint = this.paint >= 0 ? this.paint : k % CAR_PAINTS.length;
      add(bodyModel(k, paint), this.local.pose(view, x, AHEAD, this.local.height(x, AHEAD), -Math.PI / 2));
    });
  }
}
