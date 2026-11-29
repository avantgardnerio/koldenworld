// People running away (a carjacked driver): each sprints off the way they
// were headed when they bolted, swerving a little now and then, bumping along
// walls as the player does (sim's walker), and is gone after RUN.lasts s.
// A table, stepped through one reusable walker; in one LocalWorld, the one
// they bolted in (they're gone long before it'd want re-anchoring).

import { stepWalker, Table, walkerGait, type Walker } from "@game/sim";
import type { Frame } from "@game/world";
import type { LocalWorld } from "./local-world.ts";
import { PERSON_STRIDE, POSE, type PersonInstances } from "./person-layer.ts";

/** s a runner lasts; how often (s) they swerve, and how far at most (radians). */
const RUN = { lasts: 25, swerve: 1.5, turn: 0.5 };

const RUNNER = {
  x: Float64Array, y: Float64Array, z: Float64Array, heading: Float32Array, vx: Float32Array, vy: Float32Array,
  vz: Float32Array, air: Uint8Array, phase: Float32Array,
  dir: Float32Array,    // radians: the way they're running
  age: Float32Array,    // s
  swerve: Float32Array, // s till they next swerve
} as const;

export class Runners {
  readonly table = new Table(RUNNER, 16);
  private local?: LocalWorld;
  private w: Walker = { x: 0, y: 0, z: 0, heading: 0, vx: 0, vy: 0, vz: 0, air: false, phase: 0 };

  /** Someone bolting from (x, y) in `local`'s frame, running `dir` (radians counterclockwise from east). */
  add(local: LocalWorld, x: number, y: number, dir: number): void {
    if (this.local !== local) {
      this.table.clear();  // the ones still running elsewhere are let go
      this.local = local;
    }
    const i = this.table.add(), c = this.table.c;
    [c.x[i], c.y[i], c.z[i], c.heading[i], c.dir[i], c.swerve[i]] = [x, y, local.height(x, y), dir, dir, RUN.swerve];
  }

  step(dt: number): void {
    const t = this.table, c = t.c, w = this.w, local = this.local;
    if (!local) return;
    for (let i = t.count - 1; i >= 0; i--) {
      c.age[i]! += dt;
      if (c.age[i]! > RUN.lasts) {
        t.remove(i);
        continue;
      }
      c.swerve[i]! -= dt;
      if (c.swerve[i]! <= 0) {
        c.dir[i]! += (Math.random() * 2 - 1) * RUN.turn;
        c.swerve[i] = RUN.swerve * (0.5 + Math.random());
      }
      this.read(i);
      stepWalker(w, { dx: Math.cos(c.dir[i]!), dy: Math.sin(c.dir[i]!), run: true, jump: false }, dt, local);
      [c.x[i], c.y[i], c.z[i], c.heading[i], c.vx[i], c.vy[i], c.vz[i], c.air[i], c.phase[i]] =
        [w.x, w.y, w.z, w.heading, w.vx, w.vy, w.vz, w.air ? 1 : 0, w.phase];
    }
  }

  /** Writes them, running, into `out` (from its start), in a view frame. */
  instances(view: Frame, out: PersonInstances): void {
    const t = this.table, c = t.c, local = this.local;
    out.count = 0;
    if (!local) return;
    if (out.data.length < t.count * PERSON_STRIDE) out.data = new Float32Array(t.capacity * PERSON_STRIDE);
    for (let i = 0; i < t.count; i++) {
      this.read(i);
      const { pos, fwd } = local.pose(view, c.x[i]!, c.y[i]!, c.z[i]!, c.heading[i]!);
      out.data.set([...pos, ...fwd, c.phase[i]!, walkerGait(this.w), POSE.upright, 0], PERSON_STRIDE * out.count++);
    }
  }

  /** Row i into the reusable walker. */
  private read(i: number): void {
    const c = this.table.c, w = this.w;
    [w.x, w.y, w.z, w.heading, w.vx, w.vy, w.vz, w.air, w.phase] =
      [c.x[i]!, c.y[i]!, c.z[i]!, c.heading[i]!, c.vx[i]!, c.vy[i]!, c.vz[i]!, c.air[i] === 1, c.phase[i]!];
  }
}
