// Police units after the player: responding cars, each driven by the sim's
// car (as the player's is), in one LocalWorld (anchored where the first
// responded; re-anchored with the player). A table, stepped through one
// reusable vehicle.
//
// Each unit makes for where the player was last known: along the streets (a
// route, found again every REPLAN s or when that place moves), steering for a
// point LOOK m ahead on it; once it sees them near (CHASE m), straight at
// them. It slows for corners and as it closes in, backs out when it's stuck.
// It sees them within SIGHT m with nothing between (walls). Stopped near them
// while it sees them (BUST), it's arresting them: BUST.seconds of that, and
// they're busted.

import { placeVehicle, SEDAN, stepVehicle, Table, type Vehicle } from "@game/sim";
import { frameToFrame, LIGHTS, POLICE_MODEL, withLights, type Frame, type Vec3 } from "@game/world";
import type { CarInstances } from "./car-layer.ts";
import { LocalWorld, type LoadedWorld } from "./local-world.ts";
import { findRoute, routeLine, type RouteCell } from "./route.ts";

/** m: how far a unit sees; within how far, seeing them, it drives straight at them. */
export const SIGHT = 80, CHASE = 50;
/** Following its route: m ahead it steers for; s between finding it again (and m the goal may move before then). */
const LOOK = 10, REPLAN = 3, MOVED = 30;
/** m/s: how fast a unit drives, chasing. */
const PACE = 20;
/** Arresting: stopped (under `speed` m/s) within `foot` m of them on foot (`car` m in a car), for `seconds` s. */
export const BUST = { speed: 2, foot: 5, car: 7, seconds: 2 };
/** m from them (middle to middle) a unit pulls up: its bumper under a metre from them. */
const STOP = 2.5;
/** Stuck: under 0.5 m/s this long (s), it backs out for BACK s. */
const STUCK = 2.5, BACK = 1.5;

const UNIT = {
  x: Float64Array, y: Float64Array, z: Float32Array, heading: Float32Array, vx: Float32Array, vy: Float32Array,
  vz: Float32Array, steer: Float32Array, pitch: Float32Array, roll: Float32Array, stopped: Float32Array, air: Float32Array,
  replan: Float32Array,  // s till it finds its way again
  stuck: Float32Array,   // s under walking pace; backing out while negative
  arrest: Float32Array,  // s it's been stopped by them, seeing them
  sees: Uint8Array,      // it sees them, this step
} as const;

export class Pursuit {
  readonly table = new Table(UNIT, 16);
  private local?: LocalWorld;
  private v: Vehicle = placeVehicle(0, 0, 0, { height: () => 0, walls: () => {} });
  private routes: (Float64Array | undefined)[] = [];  // per unit: its way, in this frame
  private goals: (readonly [number, number] | undefined)[] = [];  // where it was found to
  private toLocal = new Float64Array(16);
  private toView = new Float64Array(16);
  private w: LoadedWorld;

  constructor(w: LoadedWorld) {
    this.w = w;
  }

  get count(): number {
    return this.table.count;
  }

  /** A unit joining at `at` facing (fx, fy) (view frame `vf`), from rest; `lat`, `lon`: where that is. */
  add(vf: Frame, at: Vec3, fx: number, fy: number, lat: number, lon: number): void {
    if (!this.local || this.table.count === 0) this.local = new LocalWorld(lat, lon, this.w);
    const m = frameToFrame(vf, this.local.anchorFrame, this.toLocal);
    const [x, y] = [m[0]! * at[0] + m[4]! * at[1] + m[12]!, m[1]! * at[0] + m[5]! * at[1] + m[13]!];
    const [hx, hy] = [m[0]! * fx + m[4]! * fy, m[1]! * fx + m[5]! * fy];
    const v = placeVehicle(x, y, Math.atan2(hy, hx), this.local);
    const i = this.table.add(), c = this.table.c;
    [c.x[i], c.y[i], c.z[i], c.heading[i], c.pitch[i], c.roll[i]] = [v.x, v.y, v.z, v.heading, v.pitch, v.roll];
    this.routes[i] = this.goals[i] = undefined;
  }

  /** All of them called off. */
  clear(): void {
    this.table.clear();
    this.routes.length = this.goals.length = 0;
  }

  /**
   * Advances them by dt: each after `goal` (where they were last known; view frame `vf`), seeing `me` (where they are
   * now) if it can; `driving`, whether they're in a car (and how fast, `speed` m/s). The cells' roads to drive (for
   * their routes), and the cars near (as TrafficView.yieldTo writes them, with the player's car, if any) to bump into.
   * Returns whether any of them sees them, and whether they're busted.
   */
  step(dt: number, vf: Frame, me: Vec3, goal: Vec3, driving: boolean, speed: number, cells: readonly RouteCell[],
    near: Float64Array, n: number): { seen: boolean; busted: boolean } {
    const t = this.table, c = t.c, local = this.local;
    if (!local || t.count === 0) return { seen: false, busted: false };
    const toL = frameToFrame(vf, local.anchorFrame, this.toLocal), toV = frameToFrame(local.anchorFrame, vf, this.toView);
    const L = (p: readonly number[]): [number, number, number] =>
      [0, 1, 2].map((k) => toL[k]! * p[0]! + toL[4 + k]! * p[1]! + toL[8 + k]! * p[2]! + toL[12 + k]!) as [number, number, number];
    const [mx, my, mz] = L(me), [gx, gy] = L(goal);
    // Re-anchored with them, once they're far from where it was.
    const r = local.reanchor(mx, my);
    if (r) {
      for (let i = 0; i < t.count; i++) {
        [c.x[i], c.y[i]] = r.point(c.x[i]!, c.y[i]!);
        [c.vx[i], c.vy[i]] = r.vector(c.vx[i]!, c.vy[i]!);
        c.heading[i] = r.heading(c.heading[i]!);
        this.routes[i] = undefined;
      }
      return this.step(dt, vf, me, goal, driving, speed, cells, near, n);
    }
    local.setObstacles(near, n, vf, [SEDAN.length / 2, SEDAN.width / 2]);
    let seen = false, busted = false;
    for (let i = 0; i < t.count; i++) {
      const v = this.read(i), [dx, dy] = [mx - v.x, my - v.y], d = Math.hypot(dx, dy);
      // Seeing them: near, nothing between (from its roof to their middle).
      const eye: Vec3 = [v.x, v.y, v.z + SEDAN.height], to: Vec3 = [mx - eye[0], my - eye[1], mz + 1 - eye[2]], tl = Math.hypot(...to);
      c.sees[i] = d < SIGHT && local.raycast(eye, [to[0] / tl, to[1] / tl, to[2] / tl], tl).t >= tl - 1 ? 1 : 0;
      seen ||= c.sees[i] === 1;
      // Where to: straight at them, seen near; else along its route to where they were last known.
      let [tx, ty] = c.sees[i] && d < CHASE ? [mx, my] : [gx, gy];
      if (!(c.sees[i] && d < CHASE)) {
        c.replan[i]! -= dt;
        const last = this.goals[i];
        if (!this.routes[i] || c.replan[i]! <= 0 || !last || Math.hypot(last[0] - gx, last[1] - gy) > MOVED) {
          this.routes[i] = this.plan(v, [gx, gy], cells, toL, toV);
          [this.goals[i], c.replan[i]] = [[gx, gy], REPLAN];
        }
        const route = this.routes[i];
        if (route) [tx, ty] = ahead(route, v.x, v.y, LOOK);
      }
      // Steering for it; as fast as the turn and the distance left allow.
      const fwd = v.vx * Math.cos(v.heading) + v.vy * Math.sin(v.heading);
      const angle = Math.atan2(ty - v.y, tx - v.x) - v.heading, a = Math.atan2(Math.sin(angle), Math.cos(angle));
      const close = Math.hypot(gx - v.x, gy - v.y), want = Math.max(0, Math.min(PACE * Math.max(0.35, Math.cos(a)), 0.8 * Math.min(d, close) - STOP));
      let throttle = Math.max(-1, Math.min(1, (want - fwd) / 3)), steer = Math.max(-1, Math.min(1, -a / 0.5));
      // Stuck against something: back out, wheels the other way.
      c.stuck[i] = c.stuck[i]! < 0 ? c.stuck[i]! + dt : Math.abs(fwd) < 0.5 && want > 2 ? c.stuck[i]! + dt : 0;
      if (c.stuck[i]! > STUCK) c.stuck[i] = -BACK;
      if (c.stuck[i]! < 0) [throttle, steer] = [-1, -steer];
      stepVehicle(v, { throttle, steer, handbrake: false }, dt, local);
      this.write(i);
      // Arresting them: stopped by them, seeing them.
      const stopped = Math.hypot(v.vx, v.vy) < BUST.speed && (!driving || speed < BUST.speed);
      c.arrest[i] = c.sees[i] && stopped && d < (driving ? BUST.car : BUST.foot) ? c.arrest[i]! + dt : 0;
      busted ||= c.arrest[i]! >= BUST.seconds;
    }
    return { seen, busted };
  }

  /** Whether any unit sees `at` (view frame): near, nothing between. */
  sees(vf: Frame, at: Vec3): boolean {
    const t = this.table, c = t.c, local = this.local;
    if (!local) return false;
    const m = frameToFrame(vf, local.anchorFrame, this.toLocal);
    const [x, y, z] = [0, 1, 2].map((k) => m[k]! * at[0] + m[4 + k]! * at[1] + m[8 + k]! * at[2] + m[12 + k]!) as [number, number, number];
    for (let i = 0; i < t.count; i++) {
      const eye: Vec3 = [c.x[i]!, c.y[i]!, c.z[i]! + SEDAN.height], d: Vec3 = [x - eye[0], y - eye[1], z + 1 - eye[2]], l = Math.hypot(...d);
      if (Math.hypot(d[0], d[1]) < SIGHT && local.raycast(eye, [d[0] / l, d[1] / l, d[2] / l], l).t >= l - 1) return true;
    }
    return false;
  }

  /** How far each unit is from `me` (view frame), m. */
  distances(vf: Frame, me: Vec3): number[] {
    const out: number[] = [];
    this.each(vf, (pos) => out.push(Math.hypot(pos[0] - me[0], pos[1] - me[1])));
    return out;
  }

  /** How far the nearest unit is from `me` (view frame); Infinity: none. */
  nearest(vf: Frame, me: Vec3): number {
    let near = Infinity;
    this.each(vf, (pos) => (near = Math.min(near, Math.hypot(pos[0] - me[0], pos[1] - me[1]))));
    return near;
  }

  /** Each unit's pose in the view frame. */
  each(vf: Frame, visit: (pos: Vec3, fwd: Vec3) => void): void {
    const t = this.table, c = t.c, local = this.local;
    if (!local) return;
    for (let i = 0; i < t.count; i++) {
      const { pos, fwd } = local.pose(vf, c.x[i]!, c.y[i]!, c.z[i]!, c.heading[i]!, c.pitch[i]!);
      visit(pos, fwd);
    }
  }

  /** Writes them, lights flashing (`flash`: LIGHTS.red or blue), into a car instance list, in the view frame. */
  instances(vf: Frame, flash: number, add: (model: number, pose: { pos: Vec3; fwd: Vec3 }) => void): void {
    this.each(vf, (pos, fwd) => add(withLights(POLICE_MODEL, flash === LIGHTS.blue ? LIGHTS.blue : LIGHTS.red), { pos, fwd }));
  }

  /** Unit i's way to `goal` (this frame): found in the view frame, kept in this one. */
  private plan(v: Vehicle, goal: readonly [number, number], cells: readonly RouteCell[], toL: ArrayLike<number>, toV: ArrayLike<number>): Float64Array | undefined {
    const V = (x: number, y: number): [number, number] => [toV[0]! * x + toV[4]! * y + toV[12]!, toV[1]! * x + toV[5]! * y + toV[13]!];
    const way = findRoute(cells, V(v.x, v.y), V(goal[0], goal[1]), true);
    if (!way) return undefined;
    const line = routeLine(way), out = new Float64Array(line.length + 2);
    for (let k = 0; k < line.length; k += 2) {
      out[k] = toL[0]! * line[k]! + toL[4]! * line[k + 1]! + toL[12]!;
      out[k + 1] = toL[1]! * line[k]! + toL[5]! * line[k + 1]! + toL[13]!;
    }
    // On from its end to the goal itself.
    out.set(goal, line.length);
    return out;
  }

  /** Row i into the reusable vehicle. */
  private read(i: number): Vehicle {
    const c = this.table.c, v = this.v;
    [v.x, v.y, v.z, v.heading, v.vx, v.vy, v.vz, v.steer, v.pitch, v.roll, v.stopped, v.air] = [
      c.x[i]!, c.y[i]!, c.z[i]!, c.heading[i]!, c.vx[i]!, c.vy[i]!, c.vz[i]!, c.steer[i]!, c.pitch[i]!, c.roll[i]!, c.stopped[i]!, c.air[i]!,
    ];
    return v;
  }

  /** The reusable vehicle back into row i. */
  private write(i: number): void {
    const c = this.table.c, v = this.v;
    [c.x[i], c.y[i], c.z[i], c.heading[i], c.vx[i], c.vy[i], c.vz[i], c.steer[i], c.pitch[i], c.roll[i], c.stopped[i], c.air[i]] = [
      v.x, v.y, v.z, v.heading, v.vx, v.vy, v.vz, v.steer, v.pitch, v.roll, v.stopped, v.air,
    ];
  }
}

/** The point `look` m on along a line (x, y interleaved) past the point on it nearest (x, y); its end, past that. */
export function ahead(line: Float64Array, x: number, y: number, look: number): [number, number] {
  let best = 0, bd = Infinity, bt = 0;
  for (let k = 0; k + 3 < line.length; k += 2) {
    const [ax, ay, bx, by] = [line[k]!, line[k + 1]!, line[k + 2]!, line[k + 3]!], len2 = (bx - ax) ** 2 + (by - ay) ** 2;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / len2)) : 0;
    const d = Math.hypot(ax + (bx - ax) * t - x, ay + (by - ay) * t - y);
    if (d < bd) [best, bd, bt] = [k, d, t];
  }
  let left = look, k = best, [px, py] = [line[k]! + (line[k + 2]! - line[k]!) * bt, line[k + 1]! + (line[k + 3]! - line[k + 1]!) * bt];
  for (; k + 3 < line.length; k += 2) {
    const [bx, by] = [line[k + 2]!, line[k + 3]!], seg = Math.hypot(bx - px, by - py);
    if (seg >= left) return [px + ((bx - px) * left) / seg, py + ((by - py) * left) / seg];
    left -= seg;
    [px, py] = [bx, by];
  }
  return [line[line.length - 2] ?? x, line[line.length - 1] ?? y];
}
