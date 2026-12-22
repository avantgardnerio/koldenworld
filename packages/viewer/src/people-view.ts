// People in the viewer: runs the people sim on the loaded cells' sidewalks
// and turns its rows into instances to draw.
//
// - The sidewalk net is every loaded cell's roads (the traffic's
//   TrafficCells, whose slots are the sim's `cell` column), joined where
//   cells share an OSM node. People leave with their cell.
// - At a junction the roads are rays out of the node, sorted
//   counterclockwise; between each two neighbours is a corner, with a
//   sidewalk from each (the left one of a ray, the right one of the next).
//   Arriving at a corner, a person can round it onto its other sidewalk, or
//   cross the road either side of it to the next corner and walk on along
//   either of that one's sidewalks (less likely: back along the road they
//   came by). Where only two roads meet (a node along a street), they only
//   walk on. Where there's no way on, they turn round.
// - Sidewalks stop REACH short of a node (past the widest road there, its
//   grass and its sidewalk), at most halfway along the edge. Crosswalks run
//   across a road a sidewalk's width nearer the node, so the sidewalks beyond
//   them start ahead of where a crossing lands. A passage: a curve from the
//   sidewalk to the crosswalk, across it, a curve onto the next sidewalk; or
//   one curve.
//   Passage points are worked out in the view frame (each cell's model), so
//   passages join cells.
// - A person stands on their sidewalk's line, `across` m right of its middle
//   as they walk (on crosswalks too), on the curb, upright (facing along their
//   way, level).
// - Cells near the camera are populated: the people placed on their sidewalks
//   (placePeople) start walking. Cells beyond a larger distance are dropped,
//   and with them everyone on their sidewalks. Ways on lead only into
//   populated cells, so the edge of the populated area is like a dead end.
// - Scared (scare: a smash, a shot, a car held up), people near it turn away
//   from it and run; a carjacked driver bolts onto the sidewalk beside their
//   car (bolt), or, armed, stands their ground there, gun up at the one who
//   took it (fighters, holdGround). Where the way on forks, a runner looks AWAY_OVER m down each
//   way for the one taking them farthest from what they run from (away).
// - Struck (strike: a swung sign), a person breaks apart where they stand;
//   their parts (parts) fly, land and lie as world's scatterPart has them;
//   shot (shoot), the first one along the shot's line does; run over (runOver),
//   whoever the car's front reaches does.

import {
  AWAY_OVER, BODY, breakPerson, createPeople, namedMix, NO_CROSSING, PASSAGE, removePeople, Rng, SIDEWALK_LEG, spawnPerson, stepPeople, usCountsMix,
  WALKER, type MixRow, type People, type Place, type SidewalkNet,
} from "@game/sim";
import { NO_MIX, offsetPoint, placePeople, scatterPart, SIDEWALK, sidewalkOffset, turnPoint, type Vec3 } from "@game/world";
import { PART_COUNT, PART_STRIDE, type PartInstances } from "./parts-layer.ts";
import { PERSON_STRIDE, POSE, type PersonInstances } from "./person-layer.ts";
import type { TrafficCell } from "./traffic-view.ts";

/** m: a person's height, and how far from their middle a shot hits them, for what can strike them; their eyes. */
const HEIGHT = 1.85, RADIUS = 0.25, EYE = 1.6;
/** s a 911 call takes to get through, the quickest and the slowest caller. */
const CALL = [5, 15] as const;
/** The weight of a way on that goes back along the road they came by (others: 1). */
const BACK = 0.25;

export class PeopleView implements SidewalkNet {
  readonly people: People = createPeople(256);
  private slots = new Map<number, TrafficCell>();
  private seeds = new Map<number, number>();  // per slot: its cell's placement seed
  private mixes = new Map<number, MixRow[][]>();  // per slot: who lives along its roads (its graph's people, as mixes)
  private populated = new Set<number>();      // slots
  private nodes = new Map<number, number[]>();  // OSM node id → slot, node, slot, node, …
  private rng: Rng;
  // Scratch: a junction's roads out (junction), by column, and their counterclockwise order.
  private ray = { slot: [] as number[], edge: [] as number[], out: [] as number[], angle: [] as number[], order: [] as number[] };
  // Scratch: passage points (position, direction, view frame) and a sidewalk point.
  private A = new Float64Array(6);
  private C1 = new Float64Array(6);
  private C2 = new Float64Array(6);
  private B = new Float64Array(6);
  private p = new Float64Array(6);
  private q = new Float64Array(6);

  constructor(seed: number) {
    this.rng = new Rng(seed);
  }

  /** Registers a loaded cell's roads, with the seed its people are placed by; returns it. */
  add(tc: TrafficCell, seed: number): TrafficCell {
    this.slots.set(tc.slot, tc);
    this.seeds.set(tc.slot, seed);
    const people = tc.graph.people;
    this.mixes.set(tc.slot, people ? people.mixes.map((m) =>
      Array.isArray(m) ? usCountsMix(people.groups, m) : "counts" in m ? usCountsMix(people.groups, m.counts, m.splits) : namedMix(m.rows)) : []);
    for (let n = 0; n < tc.graph.nodes.count; n++) {
      const id = tc.graph.nodes.osmId[n]!, list = this.nodes.get(id);
      if (list) list.push(tc.slot, n);
      else this.nodes.set(id, [tc.slot, n]);
    }
    return tc;
  }

  /** Who lives along a cell's edge (its block group's mix, in the US; else its country's); undefined: unknown (the sim's default). */
  mixOf(slot: number, edge: number): MixRow[] | undefined {
    const m = this.slots.get(slot)?.graph.edges.mix?.[edge];
    return m === undefined || m === NO_MIX ? undefined : this.mixes.get(slot)?.[m];
  }

  /** Where a cell's edge is (its US block group: rural or not, its census region), for who carries; undefined: unknown. */
  placeOf(slot: number, edge: number): Place | undefined {
    const tc = this.slots.get(slot), m = tc?.graph.edges.mix?.[edge];
    const mix = m === undefined || m === NO_MIX ? undefined : tc!.graph.people?.mixes[m];
    return mix && !Array.isArray(mix) && "counts" in mix && mix.rural !== undefined
      ? { rural: mix.rural, region: mix.region, murders: mix.murders }
      : undefined;
  }

  /** Unregisters a cell; everyone on, crossing or heading for its sidewalks leaves with it. */
  remove(tc: TrafficCell): void {
    if (!this.slots.delete(tc.slot)) return;
    this.seeds.delete(tc.slot);
    this.mixes.delete(tc.slot);
    this.populated.delete(tc.slot);
    for (let n = 0; n < tc.graph.nodes.count; n++) {
      const id = tc.graph.nodes.osmId[n]!, list = this.nodes.get(id)!;
      for (let k = list.length - 2; k >= 0; k -= 2) if (list[k] === tc.slot) list.splice(k, 2);
      if (list.length === 0) this.nodes.delete(id);
    }
    removePeople(this.people, (cell) => this.slots.has(cell));
  }

  /**
   * Populates cells within `near` m (their placements start walking), drops those beyond `far` (and everyone on
   * them), and advances the sim by dt if `moving`.
   */
  update(dt: number, distance: (tc: TrafficCell) => number, near: number, far: number, moving: boolean): void {
    let dropped = false;
    for (const [slot, tc] of this.slots) {
      const d = distance(tc);
      if (!this.populated.has(slot) && d < near) {
        this.populated.add(slot);
        const p = placePeople(tc.graph, this.seeds.get(slot)!);
        for (let i = 0; i < p.count; i++) {
          const dir = p.dir[i]!, s = dir > 0 ? p.s[i]! : tc.lengths[p.edge[i]!]! - p.s[i]!;
          const edge = p.edge[i]!;
          spawnPerson(this.people, this, { cell: slot, edge, side: p.side[i]!, dir, s }, this.rng, this.mixOf(slot, edge), undefined,
            this.placeOf(slot, edge));
        }
      } else if (this.populated.has(slot) && d > far) {
        this.populated.delete(slot);
        dropped = true;
      }
    }
    if (dropped) removePeople(this.people, (cell) => this.populated.has(cell));
    if (moving) stepPeople(this.people, this, dt, this.rng);
  }

  /**
   * Writes everyone in visible cells into `men` or `women` by their body, in the view frame; anyone standing their
   * ground faces `foe` (view frame), gun up, and is written into `guns` too (for their pistols).
   */
  instances(men: PersonInstances, women: PersonInstances, guns: PersonInstances, foe?: Vec3): void {
    const c = this.people.c, { p } = this;
    men.count = women.count = guns.count = 0;
    for (let i = 0; i < this.people.count; i++) {
      if (!this.slots.get(c.cell[i]!)?.visible || c.broken[i]) continue;
      this.place(i, p);
      let [fx, fy] = [p[3]!, p[4]!];
      const fighting = c.fight[i]! > 0 && foe;
      if (fighting) [fx, fy] = [foe[0] - p[0]!, foe[1] - p[1]!];
      const fl = Math.hypot(fx, fy) || 1;
      const row = fighting
        ? [p[0]!, p[1]!, p[2]!, fx / fl, fy / fl, 0, 0, 0, POSE.aim, 0, c.look[i]!]
        : [p[0]!, p[1]!, p[2]!, fx / fl, fy / fl, 0, c.phase[i]!, c.fear[i]! > 0 ? WALKER.runGait : 1, POSE.upright, 0, c.look[i]!];
      add(c.body[i] === BODY.woman ? women : men, row);
      if (fighting) add(guns, row);
    }
  }

  /** Everyone standing their ground (armed, threatened, not broken): their row and where they stand (view frame). */
  fighters(visit: (i: number, at: Vec3) => void): void {
    const c = this.people.c, { p } = this;
    for (let i = 0; i < this.people.count; i++) {
      if (c.fight[i]! <= 0 || c.broken[i] || !this.slots.has(c.cell[i]!)) continue;
      this.place(i, p);
      visit(i, [p[0]!, p[1]!, p[2]!]);
    }
  }

  /** Person i stands their ground (or keeps on) for `seconds` s more; their first shot, if new to it, `first` s off. */
  holdGround(i: number, seconds: number, first: number): void {
    const c = this.people.c;
    if (c.fight[i]! <= 0) c.fireIn[i] = first;
    c.fight[i] = Math.max(c.fight[i]!, seconds);
  }

  /**
   * Everyone within `radius` m of `at` (view frame) runs from it for about `seconds` s: turned away from it, if they
   * were walking toward it along a sidewalk.
   */
  scare(at: Vec3, radius: number, seconds: number): void {
    const c = this.people.c, { p } = this;
    for (let i = 0; i < this.people.count; i++) {
      if (!this.slots.has(c.cell[i]!) || c.broken[i]) continue;
      this.place(i, p);
      const [dx, dy] = [p[0]! - at[0], p[1]! - at[1]];
      if (Math.hypot(dx, dy) > radius) continue;
      if (c.leg[i] === SIDEWALK_LEG && p[3]! * dx + p[4]! * dy < 0) this.turnAround(i);
      this.frighten(i, at, seconds);
    }
  }

  /**
   * Someone (a carjacked driver) out of a car on (cell, edge) travelling `dir`, `s` m along: onto the sidewalk on its
   * right (or the other one, if there's none there), running from `from` (view frame) for about `seconds` s. They're
   * `who`, the car's owner (traffic's ownerOf: their figure, ancestry and look, whether they're armed); armed, they
   * stand their ground there instead, for `fight.seconds` s, their first shot `fight.first` s off. Their row; −1: no one.
   */
  bolt(cell: number, edge: number, dir: number, s: number, from: Vec3, seconds: number, who: ArrayLike<number>,
    fight: { seconds: number; first: number }): number {
    const tc = this.slots.get(cell);
    if (!tc) return -1;
    // A sidewalk on the car's right, else on its left (sidewalks: bit 1 left of from → to, bit 2 right).
    const walks = tc.graph.edges.sidewalks[edge]!, right = dir > 0 ? 2 : 1;
    const side = walks & right || !walks ? dir : -dir;
    const i = spawnPerson(this.people, this, { cell, edge, side, dir, s }, this.rng, this.mixOf(cell, edge), who);
    const { p } = this;
    this.place(i, p);
    if (p[3]! * (p[0]! - from[0]) + p[4]! * (p[1]! - from[1]) < 0) this.turnAround(i);
    // Armed, they stand their ground (main.ts aims and fires for them, and keeps it up while they see them).
    if (this.people.c.armed[i]) this.holdGround(i, fight.seconds, fight.first);
    else this.frighten(i, from, seconds);
    return i;
  }

  /**
   * A blow of `energy` J at points (x, y, z interleaved, view frame), from `from`: the first person standing within
   * `reach` m of one (across; from their feet to the top of their head) breaks apart, struck away from `from`. Their
   * feet (view frame) into `out`; false if no one was hit.
   */
  strike(points: ArrayLike<number>, reach: number, energy: number, from: Vec3, out: Float64Array): boolean {
    const c = this.people.c, { p } = this;
    for (let i = 0; i < this.people.count; i++) {
      if (!this.slots.get(c.cell[i]!)?.visible || c.broken[i]) continue;
      this.place(i, p);
      for (let k = 0; k < points.length; k += 3) {
        const dz = points[k + 2]! - p[2]!;
        if (Math.hypot(points[k]! - p[0]!, points[k + 1]! - p[1]!) > reach || dz < 0 || dz > HEIGHT) continue;
        // The blow: level, away from where it came from; in their cell's frame.
        const m = this.slots.get(c.cell[i]!)!.model, [dx, dy] = [p[0]! - from[0], p[1]! - from[1]], dl = Math.hypot(dx, dy) || 1;
        const [bx, by] = [(m[0]! * dx + m[1]! * dy) / dl, (m[4]! * dx + m[5]! * dy) / dl], bl = Math.hypot(bx, by) || 1;
        breakPerson(this.people, i, energy, bx / bl, by / bl, (this.rng.next() * 2 ** 32) >>> 0);
        out.set(p.subarray(0, 3));
        return true;
      }
    }
    return false;
  }

  /**
   * A shot of `energy` J from a to b (view frame): the first person standing it passes within RADIUS m of (their
   * middle, from feet to head) breaks apart along it. How far along it they were, 0..1; or −1, no one.
   */
  shoot(a: Vec3, b: Vec3, energy: number): number {
    const c = this.people.c, { p } = this, [dx, dy, dz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], dh = dx * dx + dy * dy;
    let first = -1, hitT = 1;
    for (let i = 0; i < this.people.count; i++) {
      if (!this.slots.get(c.cell[i]!)?.visible || c.broken[i] || dh === 0) continue;
      this.place(i, p);
      // Where the line passes nearest their upright axis (level), and whether it's between their feet and head there.
      const t = ((p[0]! - a[0]) * dx + (p[1]! - a[1]) * dy) / dh;
      if (t < 0 || t > hitT) continue;
      const [x, y, z] = [a[0] + dx * t, a[1] + dy * t, a[2] + dz * t];
      if (Math.hypot(x - p[0]!, y - p[1]!) > RADIUS || z < p[2]! || z > p[2]! + HEIGHT) continue;
      [first, hitT] = [i, t];
    }
    if (first < 0) return -1;
    const m = this.slots.get(c.cell[first]!)!.model, dl = Math.sqrt(dh);
    const [bx, by] = [(m[0]! * dx + m[1]! * dy) / dl, (m[4]! * dx + m[5]! * dy) / dl], bl = Math.hypot(bx, by) || 1;
    breakPerson(this.people, first, energy, bx / bl, by / bl, (this.rng.next() * 2 ** 32) >>> 0);
    return hitT;
  }

  /**
   * A car (its middle on the ground at `at`, facing (fx, fy) level and unit, half `hl` long and `hw` wide, view frame)
   * going `speed` m/s (negative: backing up): everyone standing it reaches breaks apart, thrown the way it goes by a
   * blow of `energy` J. How many it hit.
   */
  runOver(at: Vec3, fx: number, fy: number, hl: number, hw: number, speed: number, energy: number): number {
    const c = this.people.c, { p } = this, [gx, gy] = [fx * Math.sign(speed), fy * Math.sign(speed)];
    let hits = 0;
    for (let i = 0; i < this.people.count; i++) {
      if (!this.slots.get(c.cell[i]!)?.visible || c.broken[i]) continue;
      this.place(i, p);
      const [dx, dy, dz] = [p[0]! - at[0], p[1]! - at[1], p[2]! - at[2]];
      if (Math.abs(dx * fx + dy * fy) > hl + RADIUS || Math.abs(-dx * fy + dy * fx) > hw + RADIUS || Math.abs(dz) > 1) continue;
      const m = this.slots.get(c.cell[i]!)!.model, [bx, by] = [m[0]! * gx + m[1]! * gy, m[4]! * gx + m[5]! * gy], bl = Math.hypot(bx, by) || 1;
      breakPerson(this.people, i, energy, bx / bl, by / bl, (this.rng.next() * 2 ** 32) >>> 0);
      hits++;
    }
    return hits;
  }

  /**
   * Writes the broken in visible cells, part by part, into `men` or `women` (by their body), in the view frame: each
   * part where scatterPart has it now, from its middle as it stood (`mids`: partMids of the men's and women's figures).
   */
  parts(men: PartInstances, women: PartInstances, mids: readonly [Float64Array, Float64Array]): void {
    const c = this.people.c, { p } = this, o = this.part;
    men.count.fill(0);
    women.count.fill(0);
    for (let i = 0; i < this.people.count; i++) {
      const tc = this.slots.get(c.cell[i]!);
      if (!tc?.visible || !c.broken[i]) continue;
      this.place(i, p);
      // Their frame: right, ahead, up (the view's); the blow in it.
      const fl = Math.hypot(p[3]!, p[4]!) || 1, [fx, fy] = [p[3]! / fl, p[4]! / fl], [rx, ry] = [fy, -fx];
      const m = tc.model, [wx, wy] = [m[0]! * c.blowX[i]! + m[4]! * c.blowY[i]!, m[1]! * c.blowX[i]! + m[5]! * c.blowY[i]!];
      const [bx, by] = [wx * rx + wy * ry, wx * fx + wy * fy];
      const woman = c.body[i] === BODY.woman, out = woman ? women : men, mid = mids[woman ? 1 : 0];
      for (let k = 0; k < PART_COUNT; k++) {
        scatterPart(k, mid.subarray(3 * k, 3 * k + 3), c.seed[i]!, c.energy[i]!, bx, by, c.since[i]!, o);
        if (PART_STRIDE * (out.count[k]! + 1) > out.data[k]!.length) {
          const grown = new Float32Array(out.data[k]!.length * 2);
          grown.set(out.data[k]!);
          out.data[k] = grown;
        }
        const d = out.data[k]!, at = PART_STRIDE * out.count[k]!++;
        // Its middle: from their feet, along their right, ahead and up.
        d[at] = p[0]! + rx * o[0]! + fx * o[1]!;
        d[at + 1] = p[1]! + ry * o[0]! + fy * o[1]!;
        d[at + 2] = p[2]! + o[2]!;
        // Its turn, into the view frame: each column (in their frame) onto right, ahead, up.
        for (let col = 0; col < 3; col++) {
          const [a, b, z] = [o[3 + 3 * col]!, o[4 + 3 * col]!, o[5 + 3 * col]!];
          d[at + 3 + 3 * col] = rx * a + fx * b;
          d[at + 4 + 3 * col] = ry * a + fy * b;
          d[at + 5 + 3 * col] = z;
        }
        d[at + 12] = c.look[i]!;
      }
    }
  }
  private part = new Float64Array(12);

  /**
   * Who'd report something at `at` (view frame): anyone standing within `see` m who can see it (`blocked` says whether
   * a wall's between their eyes and it), or within `hear` m (a gunshot). How long the quickest one's 911 call takes
   * (CALL s, by the person); −1: no one.
   */
  witness(at: Vec3, see: number, hear: number, blocked: (eye: Vec3, at: Vec3) => boolean): number {
    const c = this.people.c, { p } = this;
    let quickest = -1;
    for (let i = 0; i < this.people.count; i++) {
      if (!this.slots.has(c.cell[i]!) || c.broken[i]) continue;
      this.place(i, p);
      const d = Math.hypot(p[0]! - at[0], p[1]! - at[1]), eye: Vec3 = [p[0]!, p[1]!, p[2]! + EYE];
      if (d > Math.max(see, hear) || (d > hear && blocked(eye, at))) continue;
      const delay = CALL[0] + (CALL[1] - CALL[0]) * ((Math.imul(i + 1, 0x9e3779b9) >>> 0) / 2 ** 32);
      if (quickest < 0 || delay < quickest) quickest = delay;
    }
    return quickest;
  }

  /**
   * Someone calm, standing and in sight, between `near` and `far` m from `at` (view frame), the nearest (a woman or a
   * man, `woman`, if it's given): they stop and wait `seconds` s. Their row; −1 if there's no one.
   */
  hail(at: Vec3, near: number, far: number, seconds: number, woman?: boolean): number {
    const c = this.people.c, { p } = this;
    let best = -1, bd = far;
    for (let i = 0; i < this.people.count; i++) {
      if (!this.slots.get(c.cell[i]!)?.visible || c.broken[i] || c.fear[i]! > 0) continue;
      if (woman !== undefined && (c.body[i] === BODY.woman) !== woman) continue;
      this.place(i, p);
      const d = Math.hypot(p[0]! - at[0], p[1]! - at[1]);
      if (d > near && d < bd) [best, bd] = [i, d];
    }
    if (best >= 0) c.wait[best] = seconds;
    return best;
  }

  /** Whoever's waiting (and standing), within `reach` m of `at` (view frame): their row, or −1. */
  waiting(at: Vec3, reach: number): number {
    const c = this.people.c, { p } = this;
    for (let i = 0; i < this.people.count; i++) {
      if (c.wait[i]! <= 0 || c.broken[i] || !this.slots.has(c.cell[i]!)) continue;
      this.place(i, p);
      if (Math.hypot(p[0]! - at[0], p[1]! - at[1], p[2]! - at[2]) < reach) return i;
    }
    return -1;
  }

  /** Where person i stands (view frame) into `out`; false if they're not there (gone, or broken). */
  at(i: number, out: Float64Array): boolean {
    const c = this.people.c;
    if (i < 0 || i >= this.people.count || c.broken[i] || !this.slots.has(c.cell[i]!)) return false;
    this.place(i, this.p);
    out.set(this.p.subarray(0, 3));
    return true;
  }

  /** Whether anyone's waiting (and standing). */
  get anyWaiting(): boolean {
    const c = this.people.c;
    for (let i = 0; i < this.people.count; i++) if (c.wait[i]! > 0 && !c.broken[i]) return true;
    return false;
  }

  /** Everyone waiting walks on. */
  releaseAll(): void {
    this.people.c.wait.fill(0);
  }

  /** Person i walks on (waiting no longer). */
  release(i: number): void {
    this.people.c.wait[i] = 0;
  }

  /** Person i's fear: about `seconds` s of it, from `at` (view frame, kept in their cell's frame). */
  private frighten(i: number, at: Vec3, seconds: number): void {
    const c = this.people.c, m = this.slots.get(c.cell[i]!)!.model, [x, y, z] = [at[0] - m[12]!, at[1] - m[13]!, at[2] - m[14]!];
    c.fear[i] = Math.max(c.fear[i]!, seconds * (0.8 + 0.4 * this.rng.next()));
    c.fleeCell[i] = c.cell[i]!;
    c.fleeX[i] = m[0]! * x + m[1]! * y + m[2]! * z;
    c.fleeY[i] = m[4]! * x + m[5]! * y + m[6]! * z;
  }

  /** Person i on a sidewalk, the other way: where they stand (s counted from the other end; across, the other side). */
  private turnAround(i: number): void {
    const c = this.people.c, tc = this.slots.get(c.cell[i]!)!;
    c.dir[i] = -c.dir[i]!;
    c.s[i] = tc.lengths[c.edge[i]!]! - c.s[i]!;
    c.across[i] = -c.across[i]!;
    c.end[i] = this.leave(c.cell[i]!, c.edge[i]!, c.dir[i]!);
  }

  /** Where person i is (p[0..2]) and which way they're going (p[3..4], not unit), in the view frame. */
  private place(i: number, p: Float64Array): void {
    const c = this.people.c, q = this.q;
    if (c.leg[i] === PASSAGE) {
      this.passagePoint(i, c.s[i]! - 0.05, q);
      this.passagePoint(i, c.s[i]!, p);
      this.passagePoint(i, c.s[i]! + 0.05, p.subarray(3));
      [p[3], p[4]] = [p[3]! - q[0]!, p[4]! - q[1]!];
    } else {
      this.sidewalkPoint(c.cell[i]!, c.edge[i]!, c.dir[i]!, c.side[i]!, c.across[i]!, c.s[i]!, p);
    }
  }

  // --- SidewalkNet -----------------------------------------------------------------

  away(i: number, cell: number, edge: number, dir: number, side: number): number {
    const c = this.people.c, fc = this.slots.get(c.fleeCell[i]!);
    if (!fc || !this.slots.has(cell)) return 0;
    const m = fc.model, [x, y] = [c.fleeX[i]!, c.fleeY[i]!], [fx, fy] = [m[0]! * x + m[4]! * y + m[12]!, m[1]! * x + m[5]! * y + m[13]!];
    const { p, q } = this, s0 = this.enter(cell, edge, dir), s1 = Math.min(this.leave(cell, edge, dir), s0 + AWAY_OVER);
    this.sidewalkPoint(cell, edge, dir, side, c.across[i]!, s0, p);
    this.sidewalkPoint(cell, edge, dir, side, c.across[i]!, s1, q);
    return Math.hypot(q[0]! - fx, q[1]! - fy) - Math.hypot(p[0]! - fx, p[1]! - fy);
  }

  enter(cell: number, edge: number, dir: number): number {
    return this.reach(this.slots.get(cell)!, edge, dir > 0);
  }

  leave(cell: number, edge: number, dir: number): number {
    const tc = this.slots.get(cell)!;
    return tc.lengths[edge]! - this.reach(tc, edge, dir < 0);
  }

  onward(cell: number, edge: number, dir: number, side: number, across: number, out: number[]): void {
    const { slot, edge: re, out: ro, order } = this.junction(cell, edge, dir), m = order.length;
    // The ray they came in by (k: its place counterclockwise), and the corner they're at (corner c: between the rays
    // at places c and c + 1).
    const k = order.findIndex((r) => slot[r] === cell && re[r] === edge && ro[r] === -dir);
    const outSide = side * -dir;  // their side, looking out along the ray: −1 left
    const at = (c: number) => order[((c % m) + m) % m]!;
    const corner = outSide < 0 ? k : k - 1;
    const has = (r: number, o: number) => (this.slots.get(slot[r]!)!.graph.edges.sidewalks[re[r]!]! & (o * ro[r]! > 0 ? 2 : 1)) !== 0;
    const first = out.length;
    // Onto the sidewalk on ray r, its outward side o, after crossing ray x (from its outward side xo) if x ≥ 0.
    const way = (r: number, o: number, x = -1, xo = 0) => {
      const back = r === order[k];
      if (!has(r, o) || (back && o === outSide)) return;
      const [ns, ne, nd, nsd] = [slot[r]!, re[r]!, ro[r]!, o * ro[r]!];
      const [xs, xe, xsd] = x >= 0 ? [slot[x]!, re[x]!, xo * ro[x]!] : [NO_CROSSING, 0, 0];
      const length = this.passage(cell, edge, dir, side, across, xs, xe, xsd, ns, ne, nd, nsd);
      out.push(back ? BACK : 1, length, xs, xe, xsd, ns, ne, nd, nsd);
    };
    if (k >= 0) {
      // Round the corner (along a street: walk on).
      way(at(corner), -1);
      way(at(corner + 1), 1);
    }
    if (k >= 0 && m >= 3) {
      // Across the road counterclockwise of the corner, or clockwise.
      way(at(corner + 1), -1, at(corner + 1), 1);
      way(at(corner + 2), 1, at(corner + 1), 1);
      way(at(corner - 1), -1, at(corner), -1);
      way(at(corner), 1, at(corner), -1);
    }
    if (out.length === first) {
      const length = this.passage(cell, edge, dir, side, across, NO_CROSSING, 0, 0, cell, edge, -dir, side);
      out.push(1, length, NO_CROSSING, 0, 0, cell, edge, -dir, side);
    }
  }

  // --- geometry ---------------------------------------------------------------------

  /** How far short of the node at an end of an edge its sidewalks stop, m: past the junction's roads, grass and walks. */
  private reach(tc: TrafficCell, edge: number, atFrom: boolean): number {
    const g = tc.graph, node = atFrom ? g.edges.from[edge]! : g.edges.to[edge]!;
    return Math.min(tc.lanes.radius[node]! + SIDEWALK.grass + SIDEWALK.width, tc.lengths[edge]! / 2);
  }

  /** The roads out of the node at the end of (cell, edge) walked in dir, in every loaded cell, counterclockwise. */
  private junction(cell: number, edge: number, dir: number) {
    const ray = this.ray;
    for (const col of Object.values(ray)) col.length = 0;
    const tc = this.slots.get(cell)!, g = tc.graph;
    const id = g.nodes.osmId[dir > 0 ? g.edges.to[edge]! : g.edges.from[edge]!]!;
    const here = this.nodes.get(id) ?? [];
    for (let k = 0; k < here.length; k += 2) {
      const slot = here[k]!, n = here[k + 1]!, h = this.slots.get(slot)!;
      if (!this.populated.has(slot)) continue;  // onward only into populated cells
      const hg = h.graph, m = h.model;
      for (let j = hg.nodes.edgeStart[n]!; j < hg.nodes.edgeStart[n + 1]!; j++) {
        const e = hg.nodes.edgeList[j]!;
        for (const out of [1, -1]) {
          if ((out > 0 ? hg.edges.from[e] : hg.edges.to[e]) !== n) continue;
          if (ray.slot.some((s, r) => s === slot && ray.edge[r] === e && ray.out[r] === out)) continue;
          // Its first segment out of the node (skipping repeated points), turned into the view frame.
          const p0 = hg.edges.pointStart[e]!, p1 = hg.edges.pointStart[e + 1]! - 1;
          let [a, b] = out > 0 ? [p0, p0 + 1] : [p1, p1 - 1];
          while (b !== (out > 0 ? p1 : p0) && hg.points[2 * b] === hg.points[2 * a] && hg.points[2 * b + 1] === hg.points[2 * a + 1]) b += out;
          const dx = hg.points[2 * b]! - hg.points[2 * a]!, dy = hg.points[2 * b + 1]! - hg.points[2 * a + 1]!;
          ray.order.push(ray.slot.length);
          ray.slot.push(slot);
          ray.edge.push(e);
          ray.out.push(out);
          ray.angle.push(Math.atan2(m[1]! * dx + m[5]! * dy, m[0]! * dx + m[4]! * dy));
        }
      }
    }
    ray.order.sort((a, b) => ray.angle[a]! - ray.angle[b]!);
    return ray;
  }

  /** A point on a sidewalk (position on the curb, direction of travel), `across` m right of its middle, in the view frame. */
  private sidewalkPoint(cell: number, edge: number, dir: number, side: number, across: number, s: number, out: Float64Array): void {
    const tc = this.slots.get(cell)!;
    offsetPoint(tc.lanes, edge, dir, sidewalkOffset(tc.graph, edge, side) + dir * across, s, out);
    toView(tc.model, out, SIDEWALK.curb);
  }

  /**
   * A passage's points into the scratch arrays: A, the end of the sidewalk it leaves; B, the start of the one it joins;
   * across a road, C1 and C2, its crosswalk's ends (from the side xside), `across` m right of its line. Returns its
   * length, m: its pieces' chords, the curves' stretched by how much they turn.
   */
  private passage(
    cell: number, edge: number, dir: number, side: number, across: number,
    xcell: number, xedge: number, xside: number, ncell: number, nedge: number, ndir: number, nside: number,
  ): number {
    const { A, B, C1, C2 } = this;
    this.sidewalkPoint(cell, edge, dir, side, across, this.leave(cell, edge, dir), A);
    this.sidewalkPoint(ncell, nedge, ndir, nside, across, this.enter(ncell, nedge, ndir), B);
    if (xcell === NO_CROSSING) return curveLength(A, B);
    // The crosswalk: REACH out along the crossed road from the junction (the end of it that's there).
    const tc = this.slots.get(cell)!, g = tc.graph, xc = this.slots.get(xcell)!, xg = xc.graph;
    const id = g.nodes.osmId[dir > 0 ? g.edges.to[edge]! : g.edges.from[edge]!]!;
    const xdir = xg.nodes.osmId[xg.edges.from[xedge]!] === id ? 1 : -1;
    const r = Math.max(0, this.enter(xcell, xedge, xdir) - SIDEWALK.width);
    this.sidewalkPoint(xcell, xedge, xdir, xside, 0, r, C1);
    this.sidewalkPoint(xcell, xedge, xdir, -xside, 0, r, C2);
    const dx = C2[0]! - C1[0]!, dy = C2[1]! - C1[1]!, l = Math.hypot(dx, dy) || 1, [ux, uy] = [dx / l, dy / l];
    for (const [C, end] of [[C1, 1], [C2, -1]] as const) {
      // Right of the crossing by `across`, and in from its ends by as much (on the line they keep to either side).
      C[0]! += uy * across + end * ux * across;
      C[1]! += -ux * across + end * uy * across;
      [C[3], C[4], C[5]] = [ux, uy, 0];
    }
    return curveLength(A, C1) + Math.max(0, l - 2 * across) + curveLength(C2, B);
  }

  /** The point u m along person i's passage (clamped to it), position only, in the view frame. */
  private passagePoint(i: number, u: number, out: Float64Array): void {
    const c = this.people.c, { A, B, C1, C2 } = this;
    const length = this.passage(
      c.cell[i]!, c.edge[i]!, c.dir[i]!, c.side[i]!, c.across[i]!,
      c.xcell[i]!, c.xedge[i]!, c.xside[i]!, c.ncell[i]!, c.nedge[i]!, c.ndir[i]!, c.nside[i]!,
    );
    // Stretched to the length the sim walks (it was measured when they set out).
    u = Math.max(0, Math.min(1, u / c.end[i]!)) * length;
    if (c.xcell[i] === NO_CROSSING) return turnPoint(A, B, u / length, out);
    const l1 = curveLength(A, C1), l2 = Math.hypot(C2[0]! - C1[0]!, C2[1]! - C1[1]!);
    if (u < l1) return turnPoint(A, C1, u / l1, out);
    if (u < l1 + l2) {
      const t = (u - l1) / l2;
      for (let k = 0; k < 3; k++) out[k] = C1[k]! + (C2[k]! - C1[k]!) * t;
      return;
    }
    turnPoint(C2, B, (u - l1 - l2) / (length - l1 - l2), out);
  }
}

/** A curve's length between two points (position, direction), roughly: its chord, up to π/2 times it for a U-turn. */
function curveLength(a: Float64Array, b: Float64Array): number {
  const chord = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!);
  const cos = a[3]! * b[3]! + a[4]! * b[4]! + a[5]! * b[5]!;
  return chord * (1 + 0.285 * (1 - cos)) || 0.01;
}

/** A point (position raised by `up`, direction) from a cell's frame into the view frame, in place. */
function toView(m: Float32Array, p: Float64Array, up: number): void {
  const x = p[0]!, y = p[1]!, z = p[2]! + up, fx = p[3]!, fy = p[4]!, fz = p[5]!;
  p[0] = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
  p[1] = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
  p[2] = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!;
  p[3] = m[0]! * fx + m[4]! * fy + m[8]! * fz;
  p[4] = m[1]! * fx + m[5]! * fy + m[9]! * fz;
  p[5] = m[2]! * fx + m[6]! * fy + m[10]! * fz;
}

/** Appends one person's numbers (PERSON_STRIDE) to an instance list, growing it as needed. */
function add(out: PersonInstances, row: readonly number[]): void {
  if (PERSON_STRIDE * (out.count + 1) > out.data.length) {
    const grown = new Float32Array(out.data.length * 2);
    grown.set(out.data);
    out.data = grown;
  }
  out.data.set(row, PERSON_STRIDE * out.count++);
}
