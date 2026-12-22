// Police units after the player: responding cars, each driven by the sim's
// car (as the player's is), in one LocalWorld (anchored where the first
// responded; re-anchored with the player). A table, stepped through one
// reusable vehicle.
//
// Each unit makes for where the player was last known: along the streets (a
// route, found again every REPLAN s or when that place moves), steering for a
// point LOOK m ahead on it; once it sees them near (CHASE m), straight at
// them. It slows for corners and as it closes in, backs out when it's stuck.
// It sees them within SIGHT m with nothing between (walls). Against a threat
// (deadly force), seeing them, it leaves the streets and drives straight at
// them, flat out, to run them down (it stays in the car, unless it's blocked
// near them: then its officer gets out to shoot); it reports what speed it hit
// them at (rammed).
//
// Its officer gets out (by the driver's door) once it's stopped near them
// (EXIT m) and sees them; the car stays put, brakes on. A threat to them
// (aiming at them, an armed felon on the run, a hit-and-run driver), the
// officer stands their ground, pistol up at them, and fires (shoot): the
// first shot FIRE.first s after they see them, then every FIRE.every s or so,
// hitting as police do in the field (FIRE.odds): more often near, less in a
// gunfight. Else they come for them, running (a touch faster than the player
// runs, SPRINT) till they're close, then a walk: within
// BUST.foot m of them (of their car, BUST.car m, stopped) for BUST.seconds,
// seeing them, and they're busted. Lost (out of sight, or RETURN m off, for
// LOSE s), the officer walks back, gets in, and the unit drives on.
//
// An officer can be downed (a shot, a sign, the player's car: shotAt,
// strike, runOver): broken apart as anyone is (world's scatterPart, kept as
// the blow: its energy, its way, a seed, the time since), their car parked
// where it stopped, lights on, no longer after anyone. Called off, the units
// still after them go; the downed stay where they fell. A patrol that sees
// them joins in place of a unit far off that doesn't (spare, letGo).

import { placeWalker, placeVehicle, SEDAN, stepVehicle, stepWalker, Table, walkerGait, type Vehicle, type Walker } from "@game/sim";
import { frameToFrame, LIGHTS, POLICE_MODEL, scatterPart, withLights, type Frame, type Vec3 } from "@game/world";
import { PART_COUNT, PART_STRIDE, type PartInstances } from "./parts-layer.ts";
import { LocalWorld, type LoadedWorld } from "./local-world.ts";
import { lookFor, PERSON_STRIDE, POSE, type PersonInstances } from "./person-layer.ts";
import { findRoute, routeLine, type RouteCell } from "./route.ts";

/** m: how far a unit sees; within how far, seeing them, it drives straight at them. */
export const SIGHT = 80, CHASE = 50;
/** Following its route: m ahead it steers for; s between finding it again (and m the goal may move before then). */
const LOOK = 10, REPLAN = 3, MOVED = 30;
/** m/s: how fast a unit drives, chasing. */
const PACE = 20;
/** Arresting: within `foot` m of them on foot (`car` m of their car, it under `speed` m/s), for `seconds` s. */
export const BUST = { speed: 2, foot: 1.5, car: 3.2, seconds: 2 };
/** Out of the car: stopped (under 1 m/s) within EXIT m of them, seeing them. Lost: LOSE s out of sight or RETURN m off. */
const EXIT = 25, LOSE = 5, RETURN = 50;
/** An officer coming for them: running (m/s) till they're `close` m off. */
const SPRINT = { pace: 6, close: 2.5 };
/** m from them (middle to middle) a unit pulls up: its bumper under a metre from them. */
const STOP = 2.5;
/**
 * Firing: within `range` m; the first shot `first` s after it sees them, then about every `every` s (give or take a
 * third). Its odds of a hit, from police shootings (RAND's study of the NYPD, 1998–2006): 30% a shot when not shot
 * at, 18% in a gunfight (they've fired in the last few seconds); `near` times that within `close` m (Colorado POST
 * qualifies at 3 yards: two rounds to the body in 3 s), `far` times it from `distant` m on.
 */
export const FIRE = { range: 35, first: 1.5, every: 1.1, odds: 0.3, gunfight: 0.18, near: 1.5, close: 3, far: 0.6, distant: 20 };
/** Stuck: under 0.5 m/s this long (s), it backs out for BACK s. */
const STUCK = 2.5, BACK = 1.5;
/** Out to run them down, but stuck this long (s) near them: the officer gets out to shoot instead. */
const BLOCKED = 1;

const UNIT = {
  x: Float64Array, y: Float64Array, z: Float32Array, heading: Float32Array, vx: Float32Array, vy: Float32Array,
  vz: Float32Array, steer: Float32Array, pitch: Float32Array, roll: Float32Array, stopped: Float32Array, air: Float32Array,
  replan: Float32Array,  // s till it finds its way again
  stuck: Float32Array,   // s under walking pace; backing out while negative
  arrest: Float32Array,  // s it's been stopped by them, seeing them
  sees: Uint8Array,      // it (or its officer) sees them, this step
  fireIn: Float32Array,  // s till its officer fires again
  out: Uint8Array,       // its officer's out of the car: at (ox, oy, oz) facing oheading, walking (the walker's)
  ox: Float64Array, oy: Float64Array, oz: Float32Array, oheading: Float32Array, ovx: Float32Array, ovy: Float32Array,
  ovz: Float32Array, oair: Uint8Array, ophase: Float32Array,
  aiming: Uint8Array,    // the officer's pistol up at them
  lost: Float32Array,    // s the officer's been without them
  downed: Uint8Array,    // the officer's in pieces, since `since` s, by a blow of `energy` J along (blowX, blowY), drawn by `seed`
  since: Float32Array, energy: Float32Array, blowX: Float32Array, blowY: Float32Array, seed: Uint32Array,
  look: Uint16Array,     // the officer's skin and hair (sim's ancestry)
} as const;

export class Pursuit {
  readonly table = new Table(UNIT, 16);
  private local?: LocalWorld;
  private v: Vehicle = placeVehicle(0, 0, 0, { height: () => 0, walls: () => {} });
  private w: Walker = placeWalker(0, 0, 0, { height: () => 0, walls: () => {} });
  private routes: (Float64Array | undefined)[] = [];  // per unit: its way, in this frame
  private goals: (readonly [number, number] | undefined)[] = [];  // where it was found to
  private toLocal = new Float64Array(16);
  private toView = new Float64Array(16);
  private world: LoadedWorld;

  constructor(world: LoadedWorld) {
    this.world = world;
  }

  /** How many units are still after them (not downed). */
  get count(): number {
    let n = 0;
    for (let i = 0; i < this.table.count; i++) if (!this.table.c.downed[i]) n++;
    return n;
  }

  /** A unit joining at `at` facing (fx, fy) (view frame `vf`), from rest; `lat`, `lon`: where that is. */
  add(vf: Frame, at: Vec3, fx: number, fy: number, lat: number, lon: number): void {
    if (!this.local || this.table.count === 0) this.local = new LocalWorld(lat, lon, this.world);
    const m = frameToFrame(vf, this.local.anchorFrame, this.toLocal);
    const [x, y] = [m[0]! * at[0] + m[4]! * at[1] + m[12]!, m[1]! * at[0] + m[5]! * at[1] + m[13]!];
    const [hx, hy] = [m[0]! * fx + m[4]! * fy, m[1]! * fx + m[5]! * fy];
    const v = placeVehicle(x, y, Math.atan2(hy, hx), this.local);
    const i = this.table.add(), c = this.table.c;
    [c.x[i], c.y[i], c.z[i], c.heading[i], c.pitch[i], c.roll[i]] = [v.x, v.y, v.z, v.heading, v.pitch, v.roll];
    c.look[i] = lookFor((Math.random() * 2 ** 32) >>> 0);
    this.routes[i] = this.goals[i] = undefined;
  }

  /** Called off: the units still after them go; the downed stay. */
  clear(): void {
    for (let i = this.table.count - 1; i >= 0; i--) if (!this.table.c.downed[i]) this.remove(i);
  }

  /**
   * The unit to let go, to make way for a patrol that sees them (at `me`, view frame `vf`): the one farthest from them
   * that's still in its car and doesn't see them; -1 if every unit sees them or is out of its car.
   */
  spare(vf: Frame, me: Vec3): number {
    const t = this.table, c = t.c, local = this.local;
    if (!local) return -1;
    const m = frameToFrame(vf, local.anchorFrame, this.toLocal);
    const [mx, my] = [m[0]! * me[0] + m[4]! * me[1] + m[12]!, m[1]! * me[0] + m[5]! * me[1] + m[13]!];
    let far = -1, fd = -1;
    for (let i = 0; i < t.count; i++) {
      const d = Math.hypot(c.x[i]! - mx, c.y[i]! - my);
      if (!c.downed[i] && !c.out[i] && !c.sees[i] && d > fd) [far, fd] = [i, d];
    }
    return far;
  }

  /** Unit i goes (back on patrol, elsewhere). */
  letGo(i: number): void {
    this.remove(i);
  }

  /** Whether a car at `at` (view frame `vf`) sees them at `me`, as a unit does: near, nothing between, roof to middle. */
  carSees(vf: Frame, at: Vec3, me: Vec3): boolean {
    const local = this.local;
    if (!local) return false;
    const m = frameToFrame(vf, local.anchorFrame, this.toLocal);
    const L = (p: Vec3): Vec3 => [0, 1, 2].map((k) => m[k]! * p[0] + m[4 + k]! * p[1] + m[8 + k]! * p[2] + m[12 + k]!) as Vec3;
    const [x, y, z] = L(at), [mx, my, mz] = L(me);
    return sight(local, x, y, z + SEDAN.height, mx, my, mz);
  }

  private remove(i: number): void {
    const t = this.table;
    t.remove(i);
    this.routes[i] = this.routes[t.count];
    this.goals[i] = this.goals[t.count];
    this.routes.length = this.goals.length = t.count;
  }

  /**
   * Advances them by dt: each after `goal` (where they were last known; view frame `vf`), seeing `me` (where they are
   * now) if it can; `driving`, whether they're in a car (and how fast, `speed` m/s); `threat`, whether they're one (the
   * officers out stand and shoot, rather than come for them). The cells' roads to drive (for their routes), and the
   * cars near (as TrafficView.yieldTo writes them, with the player's car, if any) to bump into. Returns whether any of
   * them sees them, and whether they're busted.
   */
  step(dt: number, vf: Frame, me: Vec3, goal: Vec3, driving: boolean, speed: number, threat: boolean, cells: readonly RouteCell[],
    near: Float64Array, n: number): { seen: boolean; busted: boolean; rammed: number } {
    const t = this.table, c = t.c, local = this.local;
    if (!local || t.count === 0) return { seen: false, busted: false, rammed: 0 };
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
        [c.ox[i], c.oy[i]] = r.point(c.ox[i]!, c.oy[i]!);
        [c.ovx[i], c.ovy[i]] = r.vector(c.ovx[i]!, c.ovy[i]!);
        c.oheading[i] = r.heading(c.oheading[i]!);
        this.routes[i] = this.goals[i] = undefined;
      }
      return this.step(dt, vf, me, goal, driving, speed, threat, cells, near, n);
    }
    local.setObstacles(near, n, vf, [SEDAN.length / 2, SEDAN.width / 2]);
    let seen = false, busted = false, rammed = 0;
    const seeing = (x: number, y: number, z: number) => sight(local, x, y, z, mx, my, mz);
    for (let i = 0; i < t.count; i++) {
      const v = this.read(i), [dx, dy] = [mx - v.x, my - v.y], d = Math.hypot(dx, dy);
      if (c.downed[i]) {
        // Its officer down: the car where it stopped, brakes on; no longer after them.
        c.since[i]! += dt;
        [c.sees[i], c.aiming[i]] = [0, 0];
        stepVehicle(v, { throttle: 0, steer: 0, handbrake: true }, dt, local);
        this.write(i);
        continue;
      }
      if (c.out[i]) {
        // The car parked, brakes on; its officer on foot.
        stepVehicle(v, { throttle: 0, steer: 0, handbrake: true }, dt, local);
        this.write(i);
        const officer = this.officer(i, dt, mx, my, seeing, driving, speed, threat);
        seen ||= c.sees[i] === 1;
        busted ||= officer;
        continue;
      }
      // Seeing them: near, nothing between (from its roof to their middle).
      c.sees[i] = seeing(v.x, v.y, v.z + SEDAN.height) ? 1 : 0;
      seen ||= c.sees[i] === 1;
      // Where to: straight at them, seen near (or seen at all, to run them down); else along its route to where they
      // were last known.
      const ram = threat && c.sees[i] === 1, straight = ram || (c.sees[i] && d < CHASE);
      let [tx, ty] = straight ? [mx, my] : [gx, gy];
      if (!straight) {
        c.replan[i]! -= dt;
        const last = this.goals[i];
        // (No way found is tried again only when it's time: finding one is a search of every cell's roads.)
        if (c.replan[i]! <= 0 || !last || Math.hypot(last[0] - gx, last[1] - gy) > MOVED) {
          this.routes[i] = this.plan(v, [gx, gy], cells, toL, toV);
          [this.goals[i], c.replan[i]] = [[gx, gy], REPLAN];
        }
        const route = this.routes[i];
        if (route) [tx, ty] = ahead(route, v.x, v.y, LOOK);
      }
      // Steering for it; as fast as the turn and the distance left allow.
      const fwd = v.vx * Math.cos(v.heading) + v.vy * Math.sin(v.heading);
      const angle = Math.atan2(ty - v.y, tx - v.x) - v.heading, a = Math.atan2(Math.sin(angle), Math.cos(angle));
      const close = Math.hypot(gx - v.x, gy - v.y);
      const want = ram ? PACE * Math.max(0.5, Math.cos(a)) : Math.max(0, Math.min(PACE * Math.max(0.35, Math.cos(a)), 0.8 * Math.min(d, close) - STOP));
      let throttle = Math.max(-1, Math.min(1, (want - fwd) / 3)), steer = Math.max(-1, Math.min(1, -a / 0.5));
      // Stuck against something: back out, wheels the other way.
      c.stuck[i] = c.stuck[i]! < 0 ? c.stuck[i]! + dt : Math.abs(fwd) < 0.5 && want > 2 ? c.stuck[i]! + dt : 0;
      if (c.stuck[i]! > STUCK) c.stuck[i] = -BACK;
      if (c.stuck[i]! < 0) [throttle, steer] = [-1, -steer];
      stepVehicle(v, { throttle, steer, handbrake: false }, dt, local);
      this.write(i);
      // Running them down (on foot): it's on them, coming their way.
      const [hx, hy] = [Math.cos(v.heading), Math.sin(v.heading)], [ax, ay] = [mx - v.x, my - v.y];
      const along = ax * hx + ay * hy, aside = -ax * hy + ay * hx, closing = v.vx * ax + v.vy * ay > 0;
      if (!driving && closing && Math.abs(along) < SEDAN.length / 2 + 0.6 && Math.abs(aside) < SEDAN.width / 2 + 0.6) {
        rammed = Math.max(rammed, Math.hypot(v.vx, v.vy));
      }
      // Stopped near them, seeing them (and not out to run them down, or out to but blocked): the officer gets out, by
      // the driver's door.
      if ((!ram || c.stuck[i]! > BLOCKED) && c.sees[i] && Math.hypot(v.vx, v.vy) < 1 && d < EXIT) {
        const [ex, ey] = door(v), w = placeWalker(ex, ey, Math.atan2(my - ey, mx - ex), local);
        [c.out[i], c.ox[i], c.oy[i], c.oz[i], c.oheading[i], c.lost[i], c.arrest[i]] = [1, w.x, w.y, w.z, w.heading, 0, 0];
        [c.ovx[i], c.ovy[i], c.ovz[i], c.oair[i], c.fireIn[i]] = [0, 0, 0, 0, FIRE.first];
      }
    }
    return { seen, busted, rammed };
  }

  /**
   * Unit i's officer on foot, for dt: seeing them (at mx, my) or not; standing to shoot (a threat), coming for them, or
   * (lost them) back to the car and in. Whether they've busted them.
   */
  private officer(i: number, dt: number, mx: number, my: number, seeing: (x: number, y: number, z: number) => boolean,
    driving: boolean, speed: number, threat: boolean): boolean {
    const c = this.table.c, local = this.local!, w = this.readWalker(i), [dx, dy] = [mx - w.x, my - w.y], d = Math.hypot(dx, dy);
    c.sees[i] = seeing(w.x, w.y, w.z + 1.6) ? 1 : 0;
    c.lost[i] = c.sees[i] && d < RETURN ? 0 : c.lost[i]! + dt;
    let [gx, gy, run] = [0, 0, false];
    c.aiming[i] = 0;
    if (c.lost[i]! > LOSE) {
      // Back to the car: in, once there.
      const [ex, ey] = door(this.read(i)), [bx, by] = [ex - w.x, ey - w.y], bl = Math.hypot(bx, by);
      if (bl < 1) {
        [c.out[i], c.lost[i]] = [0, 0];
        return false;
      }
      [gx, gy, run] = [bx / bl, by / bl, bl > 6];
    } else if (threat && c.sees[i] && d < FIRE.range) {
      c.aiming[i] = 1;  // standing their ground, pistol up
    } else if (d > (driving ? BUST.car : BUST.foot) * 0.7) {
      [gx, gy, run] = [dx / d, dy / d, d > SPRINT.close];
    }
    stepWalker(w, { dx: gx, dy: gy, run, jump: false, pace: SPRINT.pace }, dt, local);
    if (c.aiming[i] || (gx === 0 && gy === 0)) w.heading = Math.atan2(dy, dx);  // facing them
    this.writeWalker(i);
    // Arresting them: by them, seeing them (their car stopped), and they're no threat.
    const by = !threat && c.sees[i] && d < (driving ? BUST.car : BUST.foot) && (!driving || speed < BUST.speed);
    c.arrest[i] = by ? c.arrest[i]! + dt : 0;
    return c.arrest[i]! >= BUST.seconds;
  }

  /**
   * Shooting at them (at `me`, view frame): each officer out with their pistol up at them fires when their time comes;
   * `shot` hears of each, from where (the muzzle) and whether it hit.
   */
  shoot(dt: number, vf: Frame, me: Vec3, gunfight: boolean, shot: (from: Vec3, hit: boolean) => void): void {
    const t = this.table, c = t.c, local = this.local;
    if (!local) return;
    for (let i = 0; i < t.count; i++) {
      const { pos, fwd } = local.pose(vf, c.ox[i]!, c.oy[i]!, c.oz[i]!, c.oheading[i]!), d = Math.hypot(pos[0] - me[0], pos[1] - me[1]);
      if (!c.out[i] || !c.aiming[i] || c.downed[i] || d > FIRE.range) {
        c.fireIn[i] = FIRE.first;  // up again: a moment to aim before the first shot
        continue;
      }
      c.fireIn[i]! -= dt;
      if (c.fireIn[i]! > 0) continue;
      c.fireIn[i] = FIRE.every * (2 / 3 + (2 / 3) * Math.random());
      const odds = (gunfight ? FIRE.gunfight : FIRE.odds) * (d < FIRE.close ? FIRE.near : d > FIRE.distant ? FIRE.far : 1);
      // From the muzzle: arm's length ahead of the right shoulder.
      const [rx, ry] = [fwd[1], -fwd[0]];
      shot([pos[0] + rx * 0.24 + fwd[0] * 0.6, pos[1] + ry * 0.24 + fwd[1] * 0.6, pos[2] + 1.38], Math.random() < odds);
    }
  }

  /**
   * A shot of `energy` J from a to b (view frame): the first officer standing it passes within 0.25 m of (their middle,
   * from feet to head) goes down along it. How far along it they were, 0..1; or −1, no one.
   */
  shotAt(vf: Frame, a: Vec3, b: Vec3, energy: number): number {
    const [dx, dy, dz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], dh = dx * dx + dy * dy;
    let first = -1, hitT = 1;
    this.officers(vf, (pos, _fwd, _aiming, _phase, _gait, i) => {
      const t = dh > 0 ? ((pos[0] - a[0]) * dx + (pos[1] - a[1]) * dy) / dh : 0;
      if (t < 0 || t > hitT) return;
      const [x, y, z] = [a[0] + dx * t, a[1] + dy * t, a[2] + dz * t];
      if (Math.hypot(x - pos[0], y - pos[1]) <= 0.25 && z >= pos[2] && z <= pos[2] + 1.85) [first, hitT] = [i, t];
    });
    if (first < 0) return -1;
    this.down(vf, first, energy, dx, dy);
    return hitT;
  }

  /**
   * A blow of `energy` J at points (x, y, z interleaved, view frame), from `from` (a swung sign): the first officer
   * standing within `reach` m of one goes down, struck away from `from`. Their feet into `out`; false if none was hit.
   */
  strike(vf: Frame, points: ArrayLike<number>, reach: number, energy: number, from: Vec3, out: Float64Array): boolean {
    let hit = -1;
    this.officers(vf, (pos, _fwd, _aiming, _phase, _gait, i) => {
      for (let k = 0; hit < 0 && k < points.length; k += 3) {
        const dz = points[k + 2]! - pos[2];
        if (Math.hypot(points[k]! - pos[0], points[k + 1]! - pos[1]) <= reach && dz >= 0 && dz <= 1.85) {
          hit = i;
          out.set(pos);
        }
      }
    });
    if (hit < 0) return false;
    this.down(vf, hit, energy, out[0]! - from[0], out[1]! - from[1]);
    return true;
  }

  /**
   * A car (as PeopleView.runOver takes it: its middle `at`, facing (fx, fy), half hl × hw, view frame) going `speed`
   * m/s: every officer standing it reaches goes down, thrown the way it goes by `energy` J. How many it hit.
   */
  runOver(vf: Frame, at: Vec3, fx: number, fy: number, hl: number, hw: number, speed: number, energy: number): number {
    const hits: number[] = [];
    this.officers(vf, (pos, _fwd, _aiming, _phase, _gait, i) => {
      const [dx, dy, dz] = [pos[0] - at[0], pos[1] - at[1], pos[2] - at[2]];
      if (Math.abs(dx * fx + dy * fy) <= hl + 0.25 && Math.abs(-dx * fy + dy * fx) <= hw + 0.25 && Math.abs(dz) <= 1) hits.push(i);
    });
    for (const i of hits) this.down(vf, i, energy, fx * Math.sign(speed), fy * Math.sign(speed));
    return hits.length;
  }

  /** Unit i's officer down: a blow of `energy` J along (dx, dy) (view frame). */
  private down(vf: Frame, i: number, energy: number, dx: number, dy: number): void {
    const c = this.table.c, m = frameToFrame(vf, this.local!.anchorFrame, this.toLocal);
    const [bx, by] = [m[0]! * dx + m[4]! * dy, m[1]! * dx + m[5]! * dy], bl = Math.hypot(bx, by) || 1;
    [c.downed[i], c.since[i], c.energy[i], c.blowX[i], c.blowY[i], c.seed[i]] = [1, 0, energy, bx / bl, by / bl, (Math.random() * 2 ** 32) >>> 0];
    [c.aiming[i], c.ovx[i], c.ovy[i]] = [0, 0, 0];
  }

  /**
   * Writes the downed officers, part by part, into `out`, in the view frame: each part where scatterPart has it now,
   * from its middle as they stood (`mids`: partMids of the officer's figure).
   */
  downedParts(vf: Frame, out: PartInstances, mids: Float64Array): void {
    const t = this.table, c = t.c, local = this.local, o = this.part;
    out.count.fill(0);
    if (!local) return;
    for (let i = 0; i < t.count; i++) {
      if (!c.downed[i]) continue;
      const { pos, fwd } = local.pose(vf, c.ox[i]!, c.oy[i]!, c.oz[i]!, c.oheading[i]!);
      const fl = Math.hypot(fwd[0], fwd[1]) || 1, [fx, fy] = [fwd[0] / fl, fwd[1] / fl], [rx, ry] = [fy, -fx];
      // The blow in their frame: from this frame (the local one's heading is theirs).
      const [hx, hy] = [Math.cos(c.oheading[i]!), Math.sin(c.oheading[i]!)];
      const [bx, by] = [c.blowX[i]! * hy - c.blowY[i]! * hx, c.blowX[i]! * hx + c.blowY[i]! * hy];
      for (let k = 0; k < PART_COUNT; k++) {
        scatterPart(k, mids.subarray(3 * k, 3 * k + 3), c.seed[i]!, c.energy[i]!, bx, by, c.since[i]!, o);
        if (PART_STRIDE * (out.count[k]! + 1) > out.data[k]!.length) {
          const grown = new Float32Array(out.data[k]!.length * 2);
          grown.set(out.data[k]!);
          out.data[k] = grown;
        }
        const d = out.data[k]!, at = PART_STRIDE * out.count[k]!++;
        d.set([pos[0] + rx * o[0]! + fx * o[1]!, pos[1] + ry * o[0]! + fy * o[1]!, pos[2] + o[2]!], at);
        for (let col = 0; col < 3; col++) {
          const [a, b, z] = [o[3 + 3 * col]!, o[4 + 3 * col]!, o[5 + 3 * col]!];
          d.set([rx * a + fx * b, ry * a + fy * b, z], at + 3 + 3 * col);
        }
        d[at + 12] = c.look[i]!;
      }
    }
  }
  private part = new Float64Array(12);

  /** Whether a ray (from, unit d: view frame) meets a unit's car, or an officer out, within `range` m. */
  hits(vf: Frame, from: Vec3, d: Vec3, range: number): boolean {
    let hit = false;
    this.officers(vf, (pos) => {
      // An upright cylinder: their middle's nearest the ray (level), and their height there.
      const [ox, oy] = [pos[0] - from[0], pos[1] - from[1]], dh = d[0] * d[0] + d[1] * d[1];
      const t = dh > 0 ? Math.max(0, Math.min(range, (ox * d[0] + oy * d[1]) / dh)) : 0;
      const [x, y, z] = [from[0] + d[0] * t - pos[0], from[1] + d[1] * t - pos[1], from[2] + d[2] * t - pos[2]];
      hit ||= Math.hypot(x, y) < 0.3 && z > 0 && z < 1.85;
    });
    this.each(vf, (pos, fwd) => {
      const fl = Math.hypot(fwd[0], fwd[1]) || 1, [fx, fy] = [fwd[0] / fl, fwd[1] / fl];
      const o = [from[0] - pos[0], from[1] - pos[1], from[2] - pos[2]];
      const oc = [o[0]! * fx + o[1]! * fy, -o[0]! * fy + o[1]! * fx, o[2]!], v = [d[0] * fx + d[1] * fy, -d[0] * fy + d[1] * fx, d[2]];
      const [lo, hi] = [[-SEDAN.length / 2, -SEDAN.width / 2, 0], [SEDAN.length / 2, SEDAN.width / 2, SEDAN.height]];
      let [t0, t1] = [0, range];
      for (let k = 0; k < 3; k++) {
        if (Math.abs(v[k]!) < 1e-9) {
          if (oc[k]! < lo[k]! || oc[k]! > hi[k]!) t1 = -1;
          continue;
        }
        const [a, b] = [(lo[k]! - oc[k]!) / v[k]!, (hi[k]! - oc[k]!) / v[k]!];
        [t0, t1] = [Math.max(t0, Math.min(a, b)), Math.min(t1, Math.max(a, b))];
      }
      hit ||= t0 <= t1;
    });
    return hit;
  }

  /** Whether any unit sees `at` (view frame): near, nothing between. */
  sees(vf: Frame, at: Vec3): boolean {
    const t = this.table, c = t.c, local = this.local;
    if (!local) return false;
    const m = frameToFrame(vf, local.anchorFrame, this.toLocal);
    const [x, y, z] = [0, 1, 2].map((k) => m[k]! * at[0] + m[4 + k]! * at[1] + m[8 + k]! * at[2] + m[12 + k]!) as [number, number, number];
    for (let i = 0; i < t.count; i++) {
      if (!c.downed[i] && sight(local, c.x[i]!, c.y[i]!, c.z[i]! + SEDAN.height, x, y, z)) return true;
    }
    return false;
  }

  /** How far each unit still after them is from `me` (view frame), m: their sirens. */
  distances(vf: Frame, me: Vec3): number[] {
    const out: number[] = [];
    this.each(vf, (pos, _fwd, downed) => {
      if (!downed) out.push(Math.hypot(pos[0] - me[0], pos[1] - me[1]));
    });
    return out;
  }

  /** How far the nearest unit is from `me` (view frame); Infinity: none. */
  nearest(vf: Frame, me: Vec3): number {
    let near = Infinity;
    this.each(vf, (pos) => (near = Math.min(near, Math.hypot(pos[0] - me[0], pos[1] - me[1]))));
    return near;
  }

  /** Each unit's car's pose in the view frame, and whether its officer's down. */
  each(vf: Frame, visit: (pos: Vec3, fwd: Vec3, downed: boolean) => void): void {
    const t = this.table, c = t.c, local = this.local;
    if (!local) return;
    for (let i = 0; i < t.count; i++) {
      const { pos, fwd } = local.pose(vf, c.x[i]!, c.y[i]!, c.z[i]!, c.heading[i]!, c.pitch[i]!);
      visit(pos, fwd, c.downed[i] === 1);
    }
  }

  /** Each officer out and standing: where they stand and face, in the view frame; aiming or not, their walk; their unit. */
  officers(vf: Frame, visit: (pos: Vec3, fwd: Vec3, aiming: boolean, phase: number, gait: number, unit: number, look: number) => void): void {
    const t = this.table, c = t.c, local = this.local;
    if (!local) return;
    for (let i = 0; i < t.count; i++) {
      if (!c.out[i] || c.downed[i]) continue;
      const { pos, fwd } = local.pose(vf, c.ox[i]!, c.oy[i]!, c.oz[i]!, c.oheading[i]!);
      visit(pos, fwd, c.aiming[i] === 1, c.ophase[i]!, walkerGait(this.readWalker(i)), i, c.look[i]!);
    }
  }

  /** Writes the officers out into `plain` (walking, pistol holstered) or `armed` (pistol up at them), in the view frame. */
  officerInstances(vf: Frame, plain: PersonInstances, armed: PersonInstances): void {
    plain.count = armed.count = 0;
    this.officers(vf, (pos, fwd, aiming, phase, gait, _unit, look) => {
      const out = aiming ? armed : plain;
      if (PERSON_STRIDE * (out.count + 1) > out.data.length) {
        const grown = new Float32Array(Math.max(PERSON_STRIDE * 8, out.data.length * 2));
        grown.set(out.data);
        out.data = grown;
      }
      out.data.set([...pos, ...fwd, phase, aiming ? 0 : gait, aiming ? POSE.aim : POSE.upright, 0, look], PERSON_STRIDE * out.count++);
    });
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

  /** Unit i's officer into the reusable walker. */
  private readWalker(i: number): Walker {
    const c = this.table.c, w = this.w;
    [w.x, w.y, w.z, w.heading, w.vx, w.vy, w.vz, w.air, w.phase] =
      [c.ox[i]!, c.oy[i]!, c.oz[i]!, c.oheading[i]!, c.ovx[i]!, c.ovy[i]!, c.ovz[i]!, c.oair[i] === 1, c.ophase[i]!];
    return w;
  }

  /** The reusable walker back into unit i's officer. */
  private writeWalker(i: number): void {
    const c = this.table.c, w = this.w;
    [c.ox[i], c.oy[i], c.oz[i], c.oheading[i], c.ovx[i], c.ovy[i], c.ovz[i], c.oair[i], c.ophase[i]] =
      [w.x, w.y, w.z, w.heading, w.vx, w.vy, w.vz, w.air ? 1 : 0, w.phase];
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

/** By a car's driver's door (its left), a step out: where its officer gets out and back in. */
function door(v: Vehicle): [number, number] {
  const out = SEDAN.width / 2 + 0.5;
  return [v.x - Math.sin(v.heading) * out, v.y + Math.cos(v.heading) * out];
}

/**
 * Whether from (x, y, z) they're seen, at (mx, my, mz) (their feet; local's frame): within SIGHT, nothing between
 * (cars, glass, aren't), to their middle.
 */
function sight(local: LocalWorld, x: number, y: number, z: number, mx: number, my: number, mz: number): boolean {
  const to: Vec3 = [mx - x, my - y, mz + 1 - z], tl = Math.hypot(...to);
  return Math.hypot(to[0], to[1]) < SIGHT && local.raycast([x, y, z], [to[0] / tl, to[1] / tl, to[2] / tl], tl, false).t >= tl - 1;
}
