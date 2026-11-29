// Promo shots (?promo=<scene>), the sign-in screen's backgrounds: a staged scene (SCENES) of a car and people in the
// real world, from its own camera (unless the URL has one), at its own time of day (unless ?time= says), with no
// traffic (unless ?cars=1) and no instruments over it. Shoot one into the sign-in screen's wheel with
//   npm run shot -- --query promo=<scene> --size 1920x1080 --out packages/viewer/assets/promo/<scene>.jpg
// (sign-in.ts shows any picture in that folder, picked at random).

import { CLING, VEHICLE_MODELS, type VehicleModel } from "@game/world";
import type { GlobeCamera } from "./globe-camera.ts";
import { fromYawPitch } from "./camera.ts";
import { LocalWorld, type LoadedWorld } from "./local-world.ts";
import { lookFor, PERSON_STRIDE, POSE, type PersonInstances } from "./person-layer.ts";
import type { Frame, Vec3 } from "@game/world";
import { SEDAN } from "@game/sim";

/** Where someone leaning back against a car's side stands: this far out from its middle, m. */
const OUT = SEDAN.width / 2 + 0.3;

/**
 * A scene. Places are in the car's frame (m along its forward, m out from its middle to its right, m up); people
 * face out from its right side. The eye is that high above the ground, looking at `lookAt`.
 */
interface Scene {
  time: string;  // ISO, for the sun
  at: { lat: number; lon: number };  // the car's middle
  car: VehicleModel;
  heading: number;  // the car's, radians counterclockwise from east
  people: { body: "man" | "woman"; at: readonly [number, number]; pose: number; pistol?: boolean }[];
  eye: readonly [number, number]; eyeHeight: number;
  lookAt: readonly [number, number, number];
}

export const SCENES: Record<string, Scene> = {
  // The red sedan sideways across East Colfax Avenue's eastbound lanes (between Downing and Ogden; the middle line
  // here, the westbound one at 39.740062), a man leaning back against its side (OUT from its middle) with a pistol at
  // port arms, a woman on his left leaning on him; looking west down Colfax at downtown from low down, on a summer
  // morning (the sun behind the camera).
  colfax: {
    time: "2026-08-15T08:15:00-06:00",
    at: { lat: 39.739974, lon: -104.9738 },
    car: "sedan-red",
    heading: Math.PI / 2 + 0.3,
    people: [
      { body: "man", at: [-0.3, OUT], pose: POSE.port, pistol: true },
      { body: "woman", at: [-0.3 + CLING.gap, OUT], pose: POSE.cling },
    ],
    eye: [-1.9, 5.6], eyeHeight: 0.9,
    lookAt: [0.1, OUT, 1.35],
  },
};

/** A scene's figures, in a view frame: men (drawn as the player's figure), the pistols in their hands, women. */
export interface PromoPeople { men: PersonInstances; pistols: PersonInstances; women: PersonInstances }

export class Promo {
  readonly scene: Scene;
  private local: LocalWorld;
  /** Where the camera stands, and which way it looks; its height comes from the ground once that's loaded. */
  readonly camera: Omit<GlobeCamera, "h">;
  readonly out: PromoPeople;

  constructor(scene: Scene, w: LoadedWorld) {
    this.scene = scene;
    this.local = new LocalWorld(scene.at.lat, scene.at.lon, w);
    const [ex, ey] = this.at(scene.eye);
    const [tx, ty] = this.at(scene.lookAt);
    const dx = tx - ex, dy = ty - ey;
    const yaw = Math.atan2(dy, dx) - Math.PI / 2;  // counterclockwise from north
    const pitch = Math.atan2(scene.lookAt[2] - scene.eyeHeight, Math.hypot(dx, dy));
    this.camera = { ...this.local.geodetic(ex, ey), rot: fromYawPitch(yaw, pitch) };
    const n = scene.people.length, room = () => ({ data: new Float32Array(PERSON_STRIDE * n), count: 0 });
    this.out = { men: room(), pistols: room(), women: room() };
  }

  /** The camera, its eye eyeHeight above the ground there (`ground`, m above the ellipsoid). */
  cameraAt(ground: number): GlobeCamera {
    return { ...this.camera, h: ground + this.scene.eyeHeight };
  }

  /** The car: its model, and where it is in a view frame. */
  car(view: Frame): { model: number; pos: Vec3; fwd: Vec3 } {
    const s = this.scene;
    return { model: VEHICLE_MODELS.indexOf(s.car), ...this.local.pose(view, 0, 0, this.local.height(0, 0), s.heading) };
  }

  /** The people, in a view frame (into `out`). */
  people(view: Frame): PromoPeople {
    const l = this.local, o = this.out, facing = this.scene.heading - Math.PI / 2;
    o.men.count = o.pistols.count = o.women.count = 0;
    for (const p of this.scene.people) {
      const [x, y] = this.at(p.at);
      const { pos, fwd } = l.pose(view, x, y, l.height(x, y), facing);
      const one = [...pos, ...fwd, 0, 0, p.pose, 0, lookFor(Math.round(x * 1000) ^ Math.round(y * 7919))];
      const into = p.body === "man" ? [o.men] : [o.women];
      if (p.pistol) into.push(o.pistols);
      for (const i of into) i.data.set(one, PERSON_STRIDE * i.count++);
    }
    return o;
  }

  /** A point of the car's frame (along, out), in the local frame (x east, y north). */
  private at([along, right]: readonly number[]): Vec3 {
    const c = Math.cos(this.scene.heading), s = Math.sin(this.scene.heading);
    return [along! * c + right! * s, along! * s - right! * c, 0];
  }
}
