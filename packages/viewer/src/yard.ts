// A port's container yard, for an unload: rows of shipping containers off a
// street, stacked one to three high (by a hash of the place: the same yard
// each time), each facing the water, its doors to the street. The job's
// container is the front row's middle one, on the ground and alone: its doors
// shut till they're pried open, then its crates on its floor, two abreast
// from its front end back. All in the view frame: the yard's place (`at`, on
// the ground) and which way the water is (`u`, level, unit).

import { CONTAINER, CONTAINER_COLORS, containerModel, CRATE } from "@game/world";
import type { CarInstances } from "./car-layer.ts";

type Vec3 = [number, number, number];

/** The grid: columns side by side (a `gap` m between), rows one behind the other (an `aisle` between). */
export const YARD = { rows: 3, cols: 7, gap: 0.5, aisle: 5, high: 3 } as const;

export interface Yard {
  at: Vec3;               // the front row's middle (the job's container's middle), on the ground
  u: readonly [number, number];  // toward the water: the containers' fronts
  seed: number;
}

/** A pose in the view frame: where, which way its front faces (level). */
export interface Pose {
  pos: Vec3;
  fwd: Vec3;
}

/** Every container in the yard (the job's open or shut, `open`) as cargo instances (cargo.ts' models). */
export function yardContainers(y: Yard, open: boolean, out: CarInstances, add: (out: CarInstances, model: number, p: Pose) => void): void {
  const fwd: Vec3 = [y.u[0], y.u[1], 0];
  for (let r = 0; r < YARD.rows; r++) {
    for (let c = -(YARD.cols >> 1); c <= YARD.cols >> 1; c++) {
      const target = r === 0 && c === 0, high = target ? 1 : 1 + (hash(y.seed, r, c) % YARD.high);
      for (let k = 0; k < high; k++) {
        const color = hash(y.seed + k, c, r) % CONTAINER_COLORS.length;
        add(out, containerModel(color, target && open), { pos: place(y, c * (CONTAINER.width + YARD.gap), r * (CONTAINER.length + YARD.aisle), k * CONTAINER.height), fwd });
      }
    }
  }
}

/** Where the job's container's doors are (the middle of its doorway, at the ground, a step out). */
export const doorway = (y: Yard): Vec3 => place(y, 0, -CONTAINER.length / 2 - 0.6, 0);

/** Crate k of the job's container, as it lies on its floor. */
export function cratePose(y: Yard, k: number): Pose {
  const x = (k % 2 ? 1 : -1) * 0.5, along = CONTAINER.length / 2 - 0.7 - Math.floor(k / 2) * (CRATE.length + 0.15);
  return { pos: place(y, x, along, 0.12), fwd: [y.u[0], y.u[1], 0] };
}

/** A point in the yard's frame (x right of the water's way, `ahead` toward it, `up`), in the view frame. */
function place(y: Yard, x: number, ahead: number, up: number): Vec3 {
  const [ux, uy] = y.u, [rx, ry] = [uy, -ux];
  return [y.at[0] + rx * x + ux * ahead, y.at[1] + ry * x + uy * ahead, y.at[2] + up];
}

/** A small hash of three integers (a stack's height, a container's color). */
function hash(a: number, b: number, c: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35) ^ Math.imul(c + 0x165667b1, 0x27d4eb2f);
  h ^= h >>> 15;
  return (Math.imul(h, 0x2c1b3c6d) >>> 0) % 1_000_003;
}
