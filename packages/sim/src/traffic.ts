// Traffic (decision 28): cars on the road graph, one row each in a Table.
//
// A car is on (cell, edge) travelling in direction dir (+1 from → to, −1
// to → from), in a lane counted from the left of its direction (0 is next to
// the center line), `s` meters past the node it entered at.
//
// Speed comes from the road, not the driver: the speed limit in the rightmost
// lane, 10 mph faster in the lanes to its left, as people actually drive.
// Speeds are planned braking at BRAKING; a car brakes up to HARD_BRAKING when it
// must (something it has to yield to comes in its way).
// Cars accelerate and brake toward that at fixed rates, never above their cap
// (what something ahead of them, the player's car, allows: set from outside
// each step; Infinity for nothing ahead), nor faster than lets them stop GAP
// behind the car ahead in their lane if it braked as hard as it could (the
// leader: the next car along the same road, direction and lane, or the first
// on the road and lane it takes next).
//
// Right of way at junctions (where the network says what's there: junction),
// peer to peer, as drivers settle it without signs: each car (not only a lane's
// front one: a platoon's cars past their line are in the junction too)
// within LOOK s (or LOOK_M m) of a junction asks to cross it, its path a chord
// from its road's incoming side to its next road's outgoing side (right-hand
// traffic keeps right: incoming just counterclockwise of a road's bearing out
// of the junction, outgoing just clockwise). Two paths conflict if their chords cross or they
// leave by the same road into the same lane; opposite straights don't. A car driving through a
// junction (up to THROUGH m into its new road) is in it too.
//
// Who goes is one pass over a junction's cars in order of priority (byPriority):
// those in the junction already (driving through, or unable to stop within
// OVERRUN past their line); then, as busy roads without lights take turns, each
// by road (a direction of one, all its lanes together): a road under PRESSURE
// (its front cars' longest wait at their line times its cars stopped: a long
// queue soon, one car after a while; the higher first), the road holding the
// junction (one that forced its way out keeps it while it flows), a flowing road
// (a car from any of its lanes crossed under FLOW s ago); then the higher-ranked
// road, straight or right before a left turn, the longer wait, the smaller
// bearing. Each car goes unless its path crosses a car already going that can
// move (a car that waits is never a reason to wait), so the first always goes;
// but where every road ranks the same, a car stops at its line first, and
// nobody goes into a lane full at its start (ROOM m, or its car there moving):
// they don't block the box. A car that doesn't go stops at its line. So once
// the pressed go, the queues behind them follow through, the road they cut
// across waits, and in its turn builds the pressure to take the junction back.
// A car held at its line REROUTE s by its way on being backed up, or REROUTE_ANY
// s for anything else (a turn across a stream that keeps coming), picks another
// way, not the one it had (as when it entered its road: what its lane allows,
// not backed up; straight on, most likely), and again each time as long, so a
// queue doesn't wait on one car's turn.
// Along a road, a car stuck behind a slow lane moves one lane over to a clearly
// better one that still allows its turn, if there's room (changeLanes).
// A car on a road ranked below the junction's highest gives way: it comes up to
// its line no faster than it could stop there.
//
// A car knows the road it came from and the one it takes next (decision 30):
// the way onward is picked when it enters a road, so the renderer can draw it
// turning through the junction ahead, and still finish the turn it began at
// the last one. Picking: no U-turns unless it's a dead end; where the network
// says what's at junctions, only turns its lane allows (straight on is only the
// straightest way, within STRAIGHT°; every other is a right or a left by its
// side of that, however shallow; the rightmost lane
// straight or right, the leftmost straight or left, one between straight; one
// lane, any) and not into a road backed up to its start (every lane's last car
// within ROOM of it and slow), nor a dead end (no way on but back); none
// fitting, any; each road weighted down TURN_OFF a class below
// the one it's on (through traffic stays on through roads, out of parking
// lots); straight on, the lane keeps its place counted from the right,
// spreading over lanes the new road adds; turning, it takes the nearest (left
// into the leftmost, right into the rightmost), except where every lane must
// turn: side by side, each keeping its place.
//
// The step is a batch pass over the columns (speed and distance for every
// car) followed by a row pass with a cursor for the few cars that reached the
// end of their road: move on to the road picked, or leave the simulation if
// there was none.
//
// Each car has an owner driving it, drawn as it's added from who lives where it starts (as people.ts draws someone
// on the sidewalk): who they are, their figure and look, whether they carry a gun (carry.ts), and the radio station
// they listen to (radio.ts). When the car's taken, they're the one who bolts (ownerOf), or, armed, stands and fights;
// the radio's on their station.

import { drawAncestry, type MixRow } from "./ancestry.ts";
import { BODY } from "./people.ts";
import { drawArmed, type Place } from "./carry.ts";
import { drawStation } from "./radio.ts";
import type { Rng } from "./rng.ts";
import { Table } from "./table.ts";
import { SEDAN } from "./vehicle.ts";

export const MPH = 0.44704;               // m/s
export const LANE_BONUS = 10 * MPH;       // per lane left of the rightmost
export const ACCELERATION = 2.5;          // m/s²
export const BRAKING = 6;                 // m/s², planned (firm)
export const HARD_BRAKING = 14;           // m/s², when it must (something in the way): ~1.4 g, just past real tyres
export const CAR_LENGTH = SEDAN.length;  // m, bumper to bumper
export const GAP = 2;                     // m, kept behind the car ahead when stopped

/** In pcell / ncell: no road before (a car that started here) or after (it leaves at the end). */
export const NONE = 0xffff;

export const CAR = {
  model: Uint16Array,   // a car model (world's cars.ts): more than 256 of them
  cell: Uint16Array,    // the viewer's slot for the cell the car's edge belongs to
  edge: Uint32Array,
  dir: Int8Array,
  lane: Uint8Array,     // from the left of its direction
  s: Float32Array,      // m past the entry node
  speed: Float32Array,  // m/s
  length: Float32Array, // m, the current edge's (copied on entry, so the batch pass needs no lookups)
  target: Float32Array, // m/s, the current lane's
  cap: Float32Array,    // m/s, what's ahead allows (Infinity: nothing); set from outside
  held: Uint8Array,     // 1: stopped for good (its driver gone); set from outside
  pcell: Uint16Array,   // the road it came from (NONE: none)
  pedge: Uint32Array,
  pdir: Int8Array,
  plane: Uint8Array,
  ncell: Uint16Array,   // the road it takes next (NONE: none)
  nedge: Uint32Array,
  ndir: Int8Array,
  nlane: Uint8Array,
  wait: Float32Array,   // s stopped at the line of the junction ahead (0: not waiting)
  shift: Float32Array,  // lanes it's still to slide into its lane (changing lanes): it's drawn in lane + shift
  settle: Float32Array, // s before it may change lanes again
  // Its owner, the one driving it (as people.ts' columns: who they are and look like), and the station they listen to.
  body: Uint8Array,
  origin: Uint8Array,
  origin2: Uint8Array,
  hispanic: Uint8Array,
  look: Uint16Array,
  armed: Uint8Array,    // 1: a gun on them (carry.ts)
  station: Uint8Array,  // radio.ts' STATIONS
} as const;
export type Cars = Table<typeof CAR>;
export const createCars = (capacity = 1024): Cars => new Table(CAR, capacity);

/** The road network the sim drives on: edges of the loaded cells, joined at shared OSM nodes. */
export interface RoadNet {
  length(cell: number, edge: number): number;
  speedLimit(cell: number, edge: number): number;   // m/s
  lanes(cell: number, edge: number, dir: number): number;
  /** Ways onward from the end of (cell, edge) travelled in dir: appends (cell, edge, dir) triples to out. */
  exits(cell: number, edge: number, dir: number, out: number[]): void;
  /**
   * The junction at the end of (cell, edge) travelled in dir, into out (JUNCTION): its id (the same from every road
   * and cell at it), the road's bearing out of it (degrees clockwise from north), the road's rank (higher: more
   * major), how far before it a car stops (m), the highest and lowest rank of the roads there, and how many there are.
   * Without this, there's no right of way: crossing traffic passes through.
   */
  junction?(cell: number, edge: number, dir: number, out: Float64Array): void;
}

/**
 * Where junction writes what: id, bearing out, rank, stop line (m before), highest and lowest rank there, how many
 * roads meet there (under 3: a road going on, no junction), and whether the road is inside the junction (1: a short
 * road between two of its nodes, as across a dual carriageway's median: a car on it is in the junction already).
 */
export const JUNCTION = { id: 0, bearing: 1, rank: 2, stop: 3, top: 4, bottom: 5, roads: 6, inside: 7, size: 8 } as const;
/** A car asks for a junction this many seconds (or LOOK_M m, whichever's further) before reaching it. */
export const LOOK = 5;
export const LOOK_M = 30;
/** A car may stop this far past its line (m); one that can't (or is further) is in the junction already. */
const OVERRUN = 1;
/** A car giving way comes to its line at most this much faster (m/s) than it could stop at it: rolling, if clear. */
const GIVE_WAY = 3;
/** The lane a car takes needs this much room (m) clear at its start, or it waits: a car and GAP, and a meter. */
const ROOM = CAR_LENGTH + GAP + 1;
/** A road whose front car's wait (s) times its cars stopped passes this forces its way through (one car: 12 s). */
export const PRESSURE = 12;
/** A car this far (m) into its new road is still driving through the junction it left. */
const THROUGH = 15;
/** A road counts as flowing this long (s) after a car from any of its lanes crosses. */
export const FLOW = 3;
/** Held at its line this long (s), a car picks another way (and again each time as long): its way on backed up; else. */
const REROUTE = 1;
const REROUTE_ANY = 3;
/** A car slower than this (m/s) at its line has stopped. */
const STOPPED = 0.3;
/** How far (degrees) a lane's side is from its road's bearing, for the chords. */
const SIDE = 10;

/** Target speed in a lane: the limit on the right, +10 mph per lane further left. */
export const laneSpeed = (limit: number, lanes: number, lane: number) => limit + LANE_BONUS * Math.min(1, lanes - 1 - lane);

/**
 * The lane on the next road: the same place counted from the right (the
 * left lanes merge where lanes end), or one of the lanes the new road adds
 * on the left.
 */
export function nextLane(lane: number, lanes: number, nextLanes: number, rng: Rng): number {
  const fromRight = lanes - 1 - lane + rng.int(Math.max(0, nextLanes - lanes) + 1);
  return Math.max(0, nextLanes - 1 - fromRight);
}

export interface CarStart {
  model: number;
  cell: number;
  edge: number;
  dir: number;
  lane: number;
  s: number;
}

/** Numbers ownerOf writes: the owner's figure, ancestry (origin, second origin, Hispanic), look, armed, and station. */
export const OWNER = 7;
const drawn: number[] = [];  // scratch: drawAncestry's

/**
 * Adds a car at rest, with its way onward picked, and its owner drawn from `mix` (who lives where it starts), armed or
 * not by who they are and `place` (carry.ts). Returns its row.
 */
export function spawnCar(cars: Cars, net: RoadNet, a: CarStart, rng: Rng, mix?: readonly MixRow[], place?: Place): number {
  const i = cars.add();
  const c = cars.c, lanes = net.lanes(a.cell, a.edge, a.dir);
  c.model[i] = a.model;
  c.cell[i] = a.cell;
  c.edge[i] = a.edge;
  c.dir[i] = a.dir;
  c.lane[i] = Math.min(a.lane, lanes - 1);
  c.s[i] = a.s;
  c.length[i] = net.length(a.cell, a.edge);
  c.target[i] = laneSpeed(net.speedLimit(a.cell, a.edge), lanes, c.lane[i]!);
  c.cap[i] = Infinity;
  c.wait[i] = 0;
  c.shift[i] = 0;
  c.settle[i] = 0;
  c.pcell[i] = NONE;
  c.body[i] = rng.next() < 0.5 ? BODY.woman : BODY.man;
  const row = drawAncestry(rng.int(2 ** 32), drawn, mix);
  [c.origin[i], c.origin2[i], c.hispanic[i], c.look[i]] = drawn;
  c.station[i] = drawStation(rng);
  c.armed[i] = drawArmed(rng, c.body[i] === BODY.woman, row, place);
  planNext(cars, net, i, rng);
  return i;
}

/** Car i's owner, OWNER numbers into `out` from `at`: their figure, ancestry, look, whether they're armed, and station. */
export function ownerOf(cars: Cars, i: number, out: Float64Array, at = 0): void {
  const c = cars.c;
  out.set([c.body[i]!, c.origin[i]!, c.origin2[i]!, c.hispanic[i]!, c.look[i]!, c.armed[i]!, c.station[i]!], at);
}

/** Removes every car whose cell fails the test (cells left behind). */
export function removeCars(cars: Cars, keepCell: (cell: number) => boolean): void {
  const cell = cars.c.cell;
  for (let i = cars.count - 1; i >= 0; i--) if (!keepCell(cell[i]!)) cars.remove(i);
}

const exits: number[] = [];

/** Picks car i's way onward from the end of its road (ncell NONE if there is none); `other`: not the one it has. */
function planNext(cars: Cars, net: RoadNet, i: number, rng: Rng, other = false): void {
  const c = cars.c, cell = c.cell[i]!, edge = c.edge[i]!, dir = c.dir[i]!;
  avoid = other ? [c.ncell[i]!, c.nedge[i]!, c.ndir[i]!] : NO_AVOID;
  exits.length = 0;
  net.exits(cell, edge, dir, exits);
  // Onward, not back the way it came, unless that is the only way.
  let options = 0;
  for (let k = 0; k < exits.length; k += 3) {
    const uTurn = exits[k] === cell && exits[k + 1] === edge && exits[k + 2] === -dir;
    if (!uTurn) exits[3 * options] = exits[k]!, exits[3 * options + 1] = exits[k + 1]!, exits[3 * options++ + 2] = exits[k + 2]!;
  }
  if (options === 0 && exits.length === 0) {
    c.ncell[i] = NONE;
    return;
  }
  const k = 3 * (options > 0 ? pickExit(net, c, cell, edge, dir, c.lane[i]!, options, rng) : 0);
  c.ncell[i] = exits[k]!;
  c.nedge[i] = exits[k + 1]!;
  c.ndir[i] = exits[k + 2]!;
  const nextLanes = net.lanes(exits[k]!, exits[k + 1]!, exits[k + 2]!);
  c.nlane[i] = nextLane(c.lane[i]!, net.lanes(cell, edge, dir), nextLanes, rng);
  // Turning: into the nearest lane (left into the leftmost, right into the rightmost); where every lane must turn
  // (no other way on), side by side, each keeping its place counted from the side it turns to.
  if (net.junction) {
    const side = sideOf(net, cell, edge, dir, exits[k]!, exits[k + 1]!, exits[k + 2]!);
    const lanes = net.lanes(cell, edge, dir), lane = c.lane[i]!;
    if (side < 0) c.nlane[i] = lane === 0 ? 0 : Math.min(lane, nextLanes - 1);
    else if (side > 0 && lane === lanes - 1) c.nlane[i] = nextLanes - 1;
  }
}

/** Weight of a road one class below the one a car is on, as a way onward (squared two below, and so on). */
export const TURN_OFF = 0.4;
/** Straight on is the straightest way on, if it's within this many degrees of straight (a T has none). */
const STRAIGHT = 45;
const around: number[] = [];

/**
 * Which side of straight on the way (nc, ne, nd) from the end of (cell, edge, dir) is: 0 straight on (the straightest
 * way, within STRAIGHT), 1 right, −1 left, however shallow: every other way is a turn, by its side of straight on.
 */
function sideOf(net: RoadNet, cell: number, edge: number, dir: number, nc: number, ne: number, nd: number): number {
  const turnTo = (c2: number, e2: number, d2: number) => {
    net.junction!(c2, e2, -d2, X);
    const t = deg360(X[JUNCTION.bearing]! - (J[JUNCTION.bearing]! + 180));
    return t > 180 ? t - 360 : t;
  };
  net.junction!(cell, edge, dir, J);
  around.length = 0;
  net.exits(cell, edge, dir, around);
  let straight = Infinity, straightest = 0;
  for (let k = 0; k < around.length; k += 3) {
    if (around[k] === cell && around[k + 1] === edge && around[k + 2] === -dir) continue;
    const t = turnTo(around[k]!, around[k + 1]!, around[k + 2]!);
    if (Math.abs(t) < Math.abs(straight)) straight = t, straightest = k;
  }
  const turn = turnTo(nc, ne, nd);
  if (Math.abs(straight) > STRAIGHT) return Math.sign(turn) || 1;
  if (around[straightest] === nc && around[straightest + 1] === ne && around[straightest + 2] === nd) return 0;
  return turn > straight ? 1 : -1;
}
let weights = new Float64Array(0), sides = new Int8Array(0);
/** The way onward not to pick again (cell, edge, dir), as planNext sets it for pickExit. */
const NO_AVOID: [number, number, number] = [-1, -1, 0];
let avoid = NO_AVOID;

/**
 * Which of the first `options` exits (triples in exits) a car in `lane` of (cell, edge, dir) takes: one its lane
 * allows, that isn't backed up to its start nor a dead end (any, if none is), weighted by class (TURN_OFF a class down). Uniform
 * without junction knowledge.
 */
function pickExit(
  net: RoadNet, c: Cars["c"], cell: number, edge: number, dir: number, lane: number, options: number, rng: Rng,
): number {
  if (!net.junction) return rng.int(options);
  if (weights.length < options) weights = new Float64Array(2 * options);
  net.junction(cell, edge, dir, J);
  const rank = Math.floor(J[JUNCTION.rank]! / 16), lanes = net.lanes(cell, edge, dir);
  const right = lane === lanes - 1, left = lane === 0;
  if (sides.length < options) sides = new Int8Array(2 * options);
  for (let k = 0; k < options; k++) sides[k] = sideOf(net, cell, edge, dir, exits[3 * k]!, exits[3 * k + 1]!, exits[3 * k + 2]!);
  // Its lane's turns, open, new and going somewhere; else its lane's turns going somewhere; else its lane's turns;
  // else any.
  let total = 0;
  for (let pass = 0; pass < 4 && total === 0; pass++) {
    for (let k = 0; k < options; k++) {
      net.junction(exits[3 * k]!, exits[3 * k + 1]!, -exits[3 * k + 2]!, X);
      const allowed = lanes === 1 || sides[k] === 0 || (sides[k]! > 0 ? right : left);
      const open = !backedUp(net, c, exits[3 * k]!, exits[3 * k + 1]!, exits[3 * k + 2]!)
        && !(exits[3 * k] === avoid[0] && exits[3 * k + 1] === avoid[1] && exits[3 * k + 2] === avoid[2]);
      const somewhere = pass >= 2 || !deadEnd(net, exits[3 * k]!, exits[3 * k + 1]!, exits[3 * k + 2]!);
      const fits = pass === 0 ? allowed && open && somewhere : pass === 1 ? allowed && somewhere : pass === 2 ? allowed : true;
      const w = fits ? TURN_OFF ** Math.max(0, rank - Math.floor(X[JUNCTION.rank]! / 16)) : 0;
      weights[k] = w;
      total += w;
    }
  }
  if (total === 0) return rng.int(options);
  let r = rng.next() * total;
  for (let k = 0; k < options; k++) if ((r -= weights[k]!) < 0) return k;
  return options - 1;
}

// Scratch for lane changes, grown as needed: the cars by lane and s, and where each lane starts in that order.
let laneOrder = new Uint32Array(0), laneKeys = new Float64Array(0);
const laneStart = new Map<number, number>();

/**
 * Lane changes along a road: a car (not within LANE_CLEAR m of either end, not changing lanes or just done) whose lane
 * is slow ahead (its car ahead within LANE_LOOK m and slower than it'd go) moves one lane over to the better of its
 * neighbors that still allows the turn it's taking (a right only from the rightmost lane, a left from the leftmost;
 * straight on, any): one with room (a car and GAP ahead, that and a second of the car behind's speed behind) and its
 * car ahead LANE_GAIN m further on, or none. It slides across over 1 / LANE_SLIDE s.
 */
function changeLanes(cars: Cars, net: RoadNet, dt: number): void {
  const n = cars.count, c = cars.c;
  for (let i = 0; i < n; i++) {
    c.shift[i] = Math.sign(c.shift[i]!) * Math.max(0, Math.abs(c.shift[i]!) - LANE_SLIDE * dt);
    c.settle[i] = Math.max(0, c.settle[i]! - dt);
  }
  if (!net.junction) return;
  if (laneOrder.length < n) [laneOrder, laneKeys] = [new Uint32Array(2 * n), new Float64Array(2 * n)];
  for (let i = 0; i < n; i++) {
    laneOrder[i] = i;
    laneKeys[i] = laneKey(c.cell[i]!, c.edge[i]!, c.dir[i]!, c.lane[i]!);
  }
  const sorted = laneOrder.subarray(0, n).sort((a, b) => laneKeys[a]! - laneKeys[b]! || c.s[a]! - c.s[b]!);
  laneStart.clear();
  for (let k = n - 1; k >= 0; k--) laneStart.set(laneKeys[sorted[k]!]!, k);
  // In lane `key`, the cars just ahead of and behind s (−1: none), by binary search: into lead and follow.
  let lead = -1, follow = -1;
  const near = (key: number, s: number): void => {
    lead = follow = -1;
    const lo0 = laneStart.get(key);
    if (lo0 === undefined) return;
    let lo = lo0, hi = lo0;
    while (hi < n && laneKeys[sorted[hi]!] === key) hi++;
    const end = hi;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (c.s[sorted[mid]!]! <= s) lo = mid + 1;
      else hi = mid;
    }
    if (lo < end) lead = sorted[lo]!;
    if (lo - 1 >= lo0) follow = sorted[lo - 1]!;
  };
  for (let k = 0; k < n; k++) {
    const i = sorted[k]!;
    const lanes = net.lanes(c.cell[i]!, c.edge[i]!, c.dir[i]!);
    if (lanes < 2 || c.held[i] || c.settle[i]! > 0 || c.s[i]! < LANE_CLEAR || c.length[i]! - c.s[i]! < LANE_CLEAR) continue;
    const ahead = k + 1 < n && laneKeys[sorted[k + 1]!] === laneKeys[i] ? sorted[k + 1]! : -1;
    const gap = ahead < 0 ? Infinity : c.s[ahead]! - c.s[i]!;
    if (gap > LANE_LOOK || c.speed[ahead]! > 0.8 * c.target[i]!) continue;
    // The turn it's taking: which lanes allow it.
    const side = c.ncell[i] === NONE ? 0 : sideOf(net, c.cell[i]!, c.edge[i]!, c.dir[i]!, c.ncell[i]!, c.nedge[i]!, c.ndir[i]!);
    let best = -1, bestGap = gap + LANE_GAIN;
    for (let to = c.lane[i]! - 1; to <= c.lane[i]! + 1; to += 2) {
      if (to < 0 || to >= lanes) continue;
      if (side > 0 && to !== lanes - 1) continue;
      if (side < 0 && to !== 0) continue;
      near(laneKey(c.cell[i]!, c.edge[i]!, c.dir[i]!, to), c.s[i]!);
      const room = lead < 0 ? Infinity : c.s[lead]! - c.s[i]!;
      if (room < CAR_LENGTH + GAP) continue;
      if (follow >= 0 && c.s[i]! - c.s[follow]! < CAR_LENGTH + GAP + c.speed[follow]!) continue;
      if (room >= bestGap) {
        best = to;
        bestGap = room;
      }
    }
    if (best < 0) continue;
    c.shift[i]! += c.lane[i]! - best;
    c.lane[i] = best;
    c.target[i] = laneSpeed(net.speedLimit(c.cell[i]!, c.edge[i]!), lanes, best);
    c.settle[i] = LANE_SETTLE;
    // Straight on, the lane it'll take next keeps its place counted from the right.
    if (c.ncell[i] !== NONE && side === 0) {
      c.nlane[i] = Math.max(0, net.lanes(c.ncell[i]!, c.nedge[i]!, c.ndir[i]!) - lanes + best);
    }
  }
}
/** Lane changes: not within this far (m) of a road's ends; for a car ahead within LANE_LOOK m; to a lane whose car ahead
 * is LANE_GAIN m further on; sliding LANE_SLIDE lanes a second; then not again for LANE_SETTLE s. */
const LANE_CLEAR = 15, LANE_LOOK = 40, LANE_GAIN = 15, LANE_SLIDE = 0.5, LANE_SETTLE = 4;

const beyond: number[] = [];
/** Whether (cell, edge, dir) leads nowhere: no way on from its end but back. */
function deadEnd(net: RoadNet, cell: number, edge: number, dir: number): boolean {
  beyond.length = 0;
  net.exits(cell, edge, dir, beyond);
  for (let k = 0; k < beyond.length; k += 3) {
    if (!(beyond[k] === cell && beyond[k + 1] === edge && beyond[k + 2] === -dir)) return false;
  }
  return true;
}

/** Whether every lane of (cell, edge, dir) has its last car (as the last right-of-way pass saw them) at its start, slow. */
function backedUp(net: RoadNet, c: Cars["c"], cell: number, edge: number, dir: number): boolean {
  const lanes = net.lanes(cell, edge, dir);
  for (let l = 0; l < lanes; l++) {
    const last = back.get(laneKey(cell, edge, dir, l));
    if (last === undefined || c.s[last]! >= ROOM || c.speed[last]! >= 2) return false;
  }
  return lanes > 0;
}

export function stepTraffic(cars: Cars, net: RoadNet, dt: number, rng: Rng): void {
  // Batch: speed toward the lane's target (no faster than the car ahead allows), then distance.
  const { speed, target, cap, s, length } = cars.c;
  const n = cars.count, up = ACCELERATION * dt, down = -HARD_BRAKING * dt;  // caps plan with BRAKING; harder only if must
  changeLanes(cars, net, dt);
  const follow = following(cars, dt);
  const yieldCap = rightOfWay(cars, net, dt, rng);
  for (let i = 0; i < n; i++) {
    const v = speed[i]!;
    const nv = Math.max(0, v + Math.min(up, Math.max(down, Math.min(target[i]!, cap[i]!, follow[i]!, yieldCap[i]!) - v)));
    speed[i] = nv;
    s[i]! += nv * dt;
  }

  // Rows: cars past the end of their edge move on (possibly across several short edges in one step).
  // Downward, so a removal moves an already-handled row into the current slot.
  const car = cars.cursor();
  for (let i = n - 1; i >= 0; i--) {
    if (s[i]! < length[i]!) continue;
    car.i = i;
    while (car.s >= car.length) {
      if (car.ncell === NONE) {
        cars.remove(i);
        break;
      }
      car.s -= car.length;
      flowing.set(laneKey(car.cell, car.edge, car.dir, 0), FLOW);  // its road is moving through, all lanes
      car.pcell = car.cell;
      car.pedge = car.edge;
      car.pdir = car.dir;
      car.plane = car.lane;
      car.cell = car.ncell;
      car.edge = car.nedge;
      car.dir = car.ndir;
      car.lane = car.nlane;
      car.wait = 0;
      const lanes = net.lanes(car.cell, car.edge, car.dir);
      car.length = net.length(car.cell, car.edge);
      car.target = laneSpeed(net.speedLimit(car.cell, car.edge), lanes, car.lane);
      planNext(cars, net, i, rng);
    }
  }
}

// Scratch for following, grown as needed: the cars in lane order, their lanes' keys, each car's speed limit.
let order = new Uint32Array(0);
let keys = new Float64Array(0);
let limit = new Float32Array(0);
const tail = new Map<number, number>(), before = new Map<number, number>(), sortedAt = new Map<number, number>();
let zipCar = new Uint32Array(0), zipKey = new Float64Array(0), zipFrom = new Float64Array(0), zipOrder = new Uint32Array(0);
/** A car this far (m) into the road it took still counts as ahead of the lane it left (it's on its turn). */
const TAIL = 15;
/** A car closer than a car and GAP behind the one ahead closes the shortfall over this long (s). */
const REOPEN = 1;

/** A lane as one number: (cell, edge, direction, lane), exact in a double (16 + 32 + 1 + 4 bits). */
const laneKey = (cell: number, edge: number, dir: number, lane: number) => ((cell * 2 ** 32 + edge) * 2 + (dir > 0 ? 1 : 0)) * 16 + lane;

/**
 * Each car's speed limit from the car ahead in its lane: the fastest it can go and still stop GAP behind it if it
 * braked as hard as it could, √(v_ahead² + 2·BRAKING·(gap − GAP)); Infinity with nothing ahead; closer than that
 * already, slower than the car ahead by the shortfall per REOPEN s (so cars that came together part again). Ahead: the next car along the same road,
 * direction and lane, or for the last one, the nearest of the first car on the road and lane it takes next, the car
 * that last left its lane, still within TAIL m of the junction (on its turn, whatever road it took), and the next
 * nearer the node of the front cars of its road's other lanes taking the same lane (a zipper, where lanes end; cars
 * from other roads taking it are the junction's to order).
 * The gap is as it will be after this step at today's speed, so a step's travel doesn't eat into GAP.
 */
function following(cars: Cars, dt: number): Float32Array {
  const n = cars.count, c = cars.c;
  if (order.length < n) {
    [order, keys, limit] = [new Uint32Array(2 * n), new Float64Array(2 * n), new Float32Array(2 * n)];
    [zipCar, zipKey, zipFrom, zipOrder] = [new Uint32Array(2 * n), new Float64Array(2 * n), new Float64Array(2 * n), new Uint32Array(2 * n)];
  }
  for (let i = 0; i < n; i++) {
    order[i] = i;
    keys[i] = laneKey(c.cell[i]!, c.edge[i]!, c.dir[i]!, c.lane[i]!);
  }
  const sorted = order.subarray(0, n).sort((a, b) => keys[a]! - keys[b]! || c.s[a]! - c.s[b]!);
  // Where each lane's cars start in that order: the first car on a lane is the one behind looks for.
  const first = new Map<number, number>();
  for (let k = n - 1; k >= 0; k--) first.set(keys[sorted[k]!]!, sorted[k]!);
  sortedAt.clear();
  for (let k = n - 1; k >= 0; k--) sortedAt.set(keys[sorted[k]!]!, k);
  let i = 0;
  // Each road's lanes' front cars by the lane they take next, nearest the node first: each follows the one before it.
  let fronts = 0;
  for (let k = 0; k < n; k++) {
    const f = sorted[k]!;
    if ((k + 1 < n && keys[sorted[k + 1]!] === keys[f]) || c.ncell[f] === NONE) continue;
    zipCar[fronts] = f;
    zipKey[fronts] = laneKey(c.ncell[f]!, c.nedge[f]!, c.ndir[f]!, c.nlane[f]!);
    zipFrom[fronts] = laneKey(c.cell[f]!, c.edge[f]!, c.dir[f]!, 0);
    zipOrder[fronts] = fronts;
    fronts++;
  }
  const zip = zipOrder.subarray(0, fronts).sort((a, b) => zipKey[a]! - zipKey[b]! || zipFrom[a]! - zipFrom[b]! ||
    (c.length[zipCar[a]!]! - c.s[zipCar[a]!]!) - (c.length[zipCar[b]!]! - c.s[zipCar[b]!]!));
  before.clear();
  for (let z = 1; z < fronts; z++) {
    const a = zip[z - 1]!, b = zip[z]!;
    if (zipKey[a] === zipKey[b] && zipFrom[a] === zipFrom[b]) before.set(zipCar[b]!, zipCar[a]!);
  }
  // The cars that just left each lane: the nearest the junction behind them.
  tail.clear();
  for (let k = 0; k < n; k++) {
    if (c.pcell[k] === NONE || c.s[k]! > TAIL) continue;
    const key = laneKey(c.pcell[k]!, c.pedge[k]!, c.pdir[k]!, c.plane[k]!), t = tail.get(key);
    if (t === undefined || c.s[k]! < c.s[t]!) tail.set(key, k);
  }
  const allow = (ahead: number, gap: number) => {
    const room = gap - c.speed[i]! * dt - CAR_LENGTH - GAP;
    // Too close already: slower than the one ahead by the shortfall a second, so the gap opens again.
    if (room < 0) return Math.max(0, c.speed[ahead]! + room / REOPEN);
    return Math.sqrt(c.speed[ahead]! ** 2 + 2 * BRAKING * room);
  };
  for (let k = 0; k < n; k++) {
    i = sorted[k]!;
    const next = sorted[k + 1];
    if (k + 1 < n && keys[next!] === keys[i]) {
      limit[i] = allow(next!, c.s[next!]! - c.s[i]!);
      continue;
    }
    // The last on its lane: the first car where it goes next.
    const onward = c.ncell[i] === NONE ? undefined : first.get(laneKey(c.ncell[i]!, c.nedge[i]!, c.ndir[i]!, c.nlane[i]!));
    const left = tail.get(keys[i]!), zipped = before.get(i);
    let ahead: number | undefined, gap = Infinity;
    if (onward !== undefined && onward !== i) {
      ahead = onward;
      gap = c.length[i]! - c.s[i]! + c.s[onward]!;
    }
    if (left !== undefined && left !== i && c.length[i]! - c.s[i]! + c.s[left]! < gap) {
      ahead = left;
      gap = c.length[i]! - c.s[i]! + c.s[left]!;
    }
    // The one before it into the same lane: as far ahead as it's nearer the node.
    if (zipped !== undefined && (c.length[i]! - c.s[i]!) - (c.length[zipped]! - c.s[zipped]!) < gap) {
      ahead = zipped;
      gap = (c.length[i]! - c.s[i]!) - (c.length[zipped]! - c.s[zipped]!);
    }
    limit[i] = ahead === undefined ? Infinity : allow(ahead, gap);
  }
  // A car still sliding over from another lane is ahead in that one too: the car behind it there keeps back.
  for (let j = 0; j < n; j++) {
    if (Math.abs(c.shift[j]!) < 0.05) continue;
    const from = laneKey(c.cell[j]!, c.edge[j]!, c.dir[j]!, c.lane[j]! + Math.sign(c.shift[j]!));
    const lo0 = sortedAt.get(from);
    if (lo0 === undefined) continue;
    // That lane's last car behind it.
    let behind = -1;
    for (let k = lo0; k < n && keys[sorted[k]!] === from && c.s[sorted[k]!]! < c.s[j]!; k++) behind = sorted[k]!;
    if (behind < 0) continue;
    i = behind;
    limit[i] = Math.min(limit[i]!, allow(j, c.s[j]! - c.s[i]!));
  }
  return limit;
}

// Scratch for right of way, grown as needed: per car its cap; per asking car (struct of arrays, by ask) what it asks;
// the lanes' front cars.
let yieldCap = new Float32Array(0);
const J = new Float64Array(JUNCTION.size), X = new Float64Array(JUNCTION.size);
let askCar = new Uint32Array(0), askNode = new Float64Array(0), askBearing = new Float64Array(0), askOut = new Float64Array(0);
let askRank = new Float64Array(0), askStop = new Float64Array(0), askAllWay = new Uint8Array(0), askCommitted = new Uint8Array(0);
let askLane = new Uint8Array(0), askTop = new Float64Array(0), askBlocked = new Uint8Array(0), askFlowing = new Uint8Array(0);
/** Roads (a direction of one, all its lanes) a car just left through a junction, and for how many seconds more. */
const flowing = new Map<number, number>();
/** Each asking road's patience: the longest its lanes' front cars have waited. */
const patience = new Map<number, number>();
let askPatience = new Float32Array(0), askHolds = new Uint8Array(0), askThrough = new Uint8Array(0), askHeld = new Uint8Array(0);
/** Each road's cars stopped (all lanes). */
const queued = new Map<number, number>();
/** Junctions a road holds (it forced its way out, and keeps them while it flows): the road, and how long the hold has. */
const holder = new Map<number, number>(), holdLeft = new Map<number, number>();
const back = new Map<number, number>();
let askOrder = new Uint32Array(0);

/** Degrees in [0, 360). */
const deg360 = (a: number) => ((a % 360) + 360) % 360;
/** Whether angle a is strictly inside the clockwise arc from lo to hi. */
const within = (a: number, lo: number, hi: number) => deg360(a - lo) > 0 && deg360(a - lo) < deg360(hi - lo);

/** Whether asks a and b's paths through their junction conflict: their chords cross, or they leave by the same road. */
function conflict(a: number, b: number): boolean {
  // The same road in: only lanes merging into one (the one behind in a lane follows).
  if (askBearing[a] === askBearing[b]) return askOut[a] === askOut[b] && askLane[a] === askLane[b];
  // Into the same road: only into the same lane (a left turn into the near lane, a right into the far, together).
  if (askOut[a] === askOut[b]) return askLane[a] === askLane[b];
  // Right-hand traffic: in on the counterclockwise side of a road's bearing, out on the clockwise side.
  const a0 = askBearing[a]! - SIDE, a1 = askOut[a]! + SIDE, b0 = askBearing[b]! - SIDE, b1 = askOut[b]! + SIDE;
  return within(b0, a0, a1) !== within(b1, a0, a1);
}

/** Ask a's turn through its junction: 0 straight, positive right, negative left (degrees). */
const turnOf = (a: number) => {
  const t = deg360(askOut[a]! - (askBearing[a]! + 180));
  return t > 180 ? t - 360 : t;
};

/**
 * Asks in order of who goes first at their junction: in it already (driving through, or unable to stop); under
 * pressure (the higher first); the road holding the junction; a flowing road; the higher-ranked road; straight or
 * right before a left turn; the longer wait; the smaller bearing.
 */
function byPriority(a: number, b: number): number {
  return tierOf(a) - tierOf(b) || (tierOf(a) === 1 ? askPatience[b]! - askPatience[a]! : 0) ||
    askRank[b]! - askRank[a]! || leftOf(a) - leftOf(b) || askPatience[b]! - askPatience[a]! || askBearing[a]! - askBearing[b]!;
}
const tierOf = (x: number) =>
  askThrough[x] || askCommitted[x] ? 0 : askPatience[x]! > PRESSURE ? 1 : askHolds[x] ? 2 : askFlowing[x] ? 3 : 4;
const leftOf = (x: number) => (askThrough[x] ? 0 : turnOf(x) < -45 ? 1 : 0);

/** The last step's junction caps, by car row (for tools that ask why a car is stopped). */
export const junctionCaps = (): Float32Array => yieldCap;
/** Why each car was held at its junction the last step: the car it yielded to (a row), or a HELD reason. */
export const junctionHeldBy = (): Int32Array => heldBy;
export const HELD = { free: -1, allWay: -2, blocked: -3 } as const;
/** The last step's asks (for tools that ask why): how many, and their columns. */
export const junctionAsks = () => ({
  count: lastAsks, car: askCar, node: askNode, bearing: askBearing, out: askOut, committed: askCommitted,
  through: askThrough, pressure: askPatience, holds: askHolds, flowing: askFlowing, rank: askRank, stop: askStop,
});
let lastAsks = 0;
let heldBy = new Int32Array(0);

/**
 * Each car's cap from the junctions ahead (Infinity: free to go): every car near a junction asks, and
 * one that must yield to another is capped to stop at its line. Cars stopped at their line count their wait.
 */
function rightOfWay(cars: Cars, net: RoadNet, dt: number, rng: Rng): Float32Array {
  const n = cars.count, c = cars.c;
  // Room for two asks a car (one ahead of a junction, one driving through the last).
  if (yieldCap.length < n || askCar.length < 2 * n) {
    yieldCap = new Float32Array(2 * n);
    heldBy = new Int32Array(2 * n);
    [askCar, askOrder] = [new Uint32Array(2 * n), new Uint32Array(2 * n)];
    [askNode, askBearing, askOut] = [new Float64Array(2 * n), new Float64Array(2 * n), new Float64Array(2 * n)];
    [askRank, askStop] = [new Float64Array(2 * n), new Float64Array(2 * n)];
    [askAllWay, askCommitted, askLane] = [new Uint8Array(2 * n), new Uint8Array(2 * n), new Uint8Array(2 * n)];
    [askTop, askBlocked, askFlowing] = [new Float64Array(2 * n), new Uint8Array(2 * n), new Uint8Array(2 * n)];
    [askPatience, askHolds, askThrough, askHeld] = [new Float32Array(2 * n), new Uint8Array(2 * n), new Uint8Array(2 * n), new Uint8Array(2 * n)];
  }
  yieldCap.fill(Infinity, 0, n);
  heldBy.fill(HELD.free, 0, n);
  if (!net.junction) return yieldCap;
  for (const [lane, left] of flowing) {
    if (left <= dt) flowing.delete(lane);
    else flowing.set(lane, left - dt);
  }
  // A junction's holder keeps it while its road flows; FLOW s after its last car crossed, the hold lapses.
  for (const [node, road] of holder) {
    const left = (flowing.get(road) ?? 0) > 0 ? FLOW : holdLeft.get(node)! - dt;
    if (left <= 0) {
      holder.delete(node);
      holdLeft.delete(node);
    } else holdLeft.set(node, left);
  }
  // Each lane's back car (the one least far); each road's stopped cars.
  back.clear();
  queued.clear();
  for (let i = 0; i < n; i++) {
    const k = laneKey(c.cell[i]!, c.edge[i]!, c.dir[i]!, c.lane[i]!), b = back.get(k);
    if (b === undefined || c.s[i]! < c.s[b]!) back.set(k, i);
    if (c.speed[i]! < STOPPED) {
      const road = laneKey(c.cell[i]!, c.edge[i]!, c.dir[i]!, 0);
      queued.set(road, (queued.get(road) ?? 0) + 1);
    }
  }
  // Every car near a junction asks, not only each lane's front one: a platoon's cars past their line are in it too
  // (only asking once its leader left, the next would already be past its line, going whatever crossed it).
  let asks = 0;
  for (let i = 0; i < n; i++) {
    if (c.ncell[i] === NONE || c.held[i]) continue;
    const ahead = c.length[i]! - c.s[i]!, v = c.speed[i]!;
    if (ahead > Math.max(LOOK_M, v * LOOK)) {
      c.wait[i] = 0;
      continue;
    }
    net.junction(c.cell[i]!, c.edge[i]!, c.dir[i]!, J);
    if (J[JUNCTION.roads]! < 3) {
      c.wait[i] = 0;
      continue;  // a road going on: no one to meet
    }
    net.junction(c.ncell[i]!, c.nedge[i]!, -c.ndir[i]!, X);  // the next road from its start: its bearing out
    const stop = ahead - J[JUNCTION.stop]!;
    askCar[asks] = i;
    askNode[asks] = J[JUNCTION.id]!;
    askBearing[asks] = J[JUNCTION.bearing]!;
    askOut[asks] = X[JUNCTION.bearing]!;
    askLane[asks] = c.nlane[i]!;
    askRank[asks] = J[JUNCTION.rank]!;
    askTop[asks] = J[JUNCTION.top]!;
    askAllWay[asks] = J[JUNCTION.top] === J[JUNCTION.bottom] ? 1 : 0;
    askStop[asks] = stop;
    // In the junction: on a road inside it, or unable to stop within OVERRUN past its line.
    askCommitted[asks] = J[JUNCTION.inside] === 1 || v * v > 2 * HARD_BRAKING * (stop + OVERRUN) ? 1 : 0;
    // The lane it's taking full at its start (its last car close and slow): it may not go in.
    const last = back.get(laneKey(c.ncell[i]!, c.nedge[i]!, c.ndir[i]!, c.nlane[i]!));
    askBlocked[asks] = last !== undefined && last !== i && c.s[last]! < ROOM && c.speed[last]! < 2 ? 1 : 0;
    askFlowing[asks] = (flowing.get(laneKey(c.cell[i]!, c.edge[i]!, c.dir[i]!, 0)) ?? 0) > 0 ? 1 : 0;
    askOrder[asks] = asks;
    askThrough[asks] = 0;
    if (stop < 2 && v < STOPPED) c.wait[i]! += dt;
    asks++;
  }
  // Each road's pressure: the longest any of its lanes' front cars has waited, times its cars stopped (all lanes
  // together: a long queue runs out of patience fast, one car slowly).
  patience.clear();
  for (let a = 0; a < asks; a++) {
    const i = askCar[a]!, road = laneKey(c.cell[i]!, c.edge[i]!, c.dir[i]!, 0);
    patience.set(road, Math.max(patience.get(road) ?? 0, c.wait[i]! * (queued.get(road) ?? 1)));
  }
  for (let a = 0; a < asks; a++) {
    const i = askCar[a]!;
    askPatience[a] = patience.get(laneKey(c.cell[i]!, c.edge[i]!, c.dir[i]!, 0))!;
    askHolds[a] = holder.get(askNode[a]!) === laneKey(c.cell[i]!, c.edge[i]!, c.dir[i]!, 0) ? 1 : 0;
  }
  // Cars driving through a junction now (just past it, on their new road): in it, everyone crossing their path yields.
  for (let i = 0; i < n; i++) {
    if (c.pcell[i] === NONE || c.s[i]! > THROUGH || c.held[i]) continue;
    net.junction(c.pcell[i]!, c.pedge[i]!, c.pdir[i]!, J);
    if (J[JUNCTION.roads]! < 3) continue;
    net.junction(c.cell[i]!, c.edge[i]!, -c.dir[i]!, X);
    askCar[asks] = i;
    askNode[asks] = J[JUNCTION.id]!;
    askBearing[asks] = J[JUNCTION.bearing]!;
    askOut[asks] = X[JUNCTION.bearing]!;
    askLane[asks] = c.lane[i]!;
    askRank[asks] = J[JUNCTION.rank]!;
    askCommitted[asks] = 1;
    askThrough[asks] = 1;
    askOrder[asks] = asks;
    asks++;
  }
  lastAsks = asks;
  // By junction: who yields to whom.
  const order = askOrder.subarray(0, asks).sort((a, b) => askNode[a]! - askNode[b]!);
  for (let lo = 0; lo < asks;) {
    let hi = lo + 1;
    while (hi < asks && askNode[order[hi]!] === askNode[order[lo]!]) hi++;
    // Who goes, in order of priority: each goes unless its path crosses one already going (a car that waits is never
    // a reason to wait), so the first always goes, unless it has to stop first or its lane is full.
    const group = order.subarray(lo, hi).sort(byPriority);
    for (let k = 0; k < group.length; k++) {
      const a = group[k]!;
      let held = 0;
      if (!askThrough[a] && !askCommitted[a]) {
        for (let m = 0; m < k && !held; m++) {
          const b = group[m]!;
          // Going, and able to (in the junction already, or the car ahead of it lets it move): in the way.
          const able = askThrough[b] || askCommitted[b] || limit[askCar[b]!]! > STOPPED;
          if (!askHeld[b] && able && conflict(a, b)) held = 1, heldBy[askCar[a]!] = askCar[b]!;
        }
        // Where all ranks are the same, everyone stops at the line first; and nobody goes into a full lane.
        if (!held && askAllWay[a] && c.wait[askCar[a]!] === 0) held = 1, heldBy[askCar[a]!] = HELD.allWay;
        if (!held && askBlocked[a]) held = 1, heldBy[askCar[a]!] = HELD.blocked;
      }
      askHeld[a] = held;
      if (!held) heldBy[askCar[a]!] = HELD.free;
    }
    for (let k = lo; k < hi; k++) {
      const a = order[k]!;
      if (askThrough[a]) continue;
      if (askHeld[a]) {
        yieldCap[askCar[a]!] = Math.sqrt(2 * BRAKING * Math.max(0, askStop[a]!));
        // Its way on backed up: after a moment at its line, another way (straight on, most likely), if there is one.
        // Held at its line a while, whatever for (its way on backed up, a turn across a stream that keeps coming):
        // another way, if its lane allows one.
        const i = askCar[a]!, every = heldBy[i] === HELD.blocked ? REROUTE : REROUTE_ANY;
        if (c.wait[i]! >= every && Math.floor(c.wait[i]! / every) > Math.floor((c.wait[i]! - dt) / every)) planNext(cars, net, i, rng, true);
      } else {
        // Under pressure and going: its road takes the junction.
        if (askPatience[a]! > PRESSURE) {
          const i = askCar[a]!;
          holder.set(askNode[a]!, laneKey(c.cell[i]!, c.edge[i]!, c.dir[i]!, 0));
          holdLeft.set(askNode[a]!, FLOW);
        }
        // Giving way: able to stop at the line till it's there (then free, it goes).
        if (askRank[a]! < askTop[a]! && !askCommitted[a]) yieldCap[askCar[a]!] = Math.sqrt(2 * BRAKING * Math.max(0, askStop[a]!)) + GIVE_WAY;
      }
    }
    lo = hi;
  }
  return yieldCap;
}
