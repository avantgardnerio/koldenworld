// Traffic (decision 28): cars on the road graph, one row each in a Table.
//
// A car is on (cell, edge) travelling in direction dir (+1 from → to, −1
// to → from), in a lane counted from the left of its direction (0 is next to
// the center line), `s` meters past the node it entered at.
//
// Speed comes from the road, not the driver: the speed limit in the rightmost
// lane, 10 mph faster for each lane to its left, as people actually drive.
// Cars accelerate and brake toward that at fixed rates, never above their cap
// (what something ahead of them, the player's car, allows: set from outside
// each step; Infinity for nothing ahead), nor faster than lets them stop GAP
// behind the car ahead in their lane if it braked as hard as it could (the
// leader: the next car along the same road, direction and lane, or the first
// on the road and lane it takes next).
//
// Right of way at junctions (where the network says what's there: junction),
// peer to peer, as drivers settle it without signs: each lane's front car
// within LOOK s (or LOOK_M m) of a junction asks to cross it, its path a chord
// from its road's incoming side to its next road's outgoing side (right-hand
// traffic keeps right: incoming just counterclockwise of a road's bearing out
// of the junction, outgoing just clockwise). Two paths conflict if their chords cross or they
// leave by the same road; opposite straights don't. Of two conflicting cars,
// one yields, decided in order: one already in the junction (more than
// OVERRUN past its stop line, or unable to stop within it) goes; the higher-ranked road goes; where every
// road at the junction ranks the same, everyone stops at the line and the one
// stopped longer (by WAITED s) goes, a car not yet stopped yielding to one
// that has; oncoming, a left turn yields to a straight or right; crossing,
// the one with the other on its right yields; else the smaller bearing goes.
// A car that must yield stops at its line; if every car at a junction is
// yielding to another, the one with the smallest bearing goes. A car on a road
// ranked below the junction's highest gives way: it comes up to its line no
// faster than it could stop there, so it's never too close to yield when a car
// it must yield to comes in sight. And nobody blocks the box: a car not yet in
// the junction goes only if the lane it's taking has room for it (ROOM m clear
// at its start, or the car there moving). And it takes turns, as busy roads
// without lights do, by two more rules ahead of the rest: a car stopped at its
// line PATIENCE s outranks everyone not yet in the junction (forcing its way
// out: the longest wait first, then the smaller bearing); then a car in a
// flowing lane (one whose last car crossed under FLOW s ago) outranks one in a
// lane that isn't. So once the impatient go, the queue behind them follows
// through, the road they cut across waits, and in its turn runs out of
// patience and takes over.
//
// A car knows the road it came from and the one it takes next (decision 30):
// the way onward is picked when it enters a road, so the renderer can draw it
// turning through the junction ahead, and still finish the turn it began at
// the last one. Picking: no U-turns unless it's a dead end; where the network
// says what's at junctions, only turns its lane allows (the rightmost lane
// straight or right, the leftmost straight or left, one between straight; one
// lane, any) and not into a road backed up to its start (every lane's last car
// within ROOM of it and slow); none fitting, any; each road weighted down TURN_OFF a class below
// the one it's on (through traffic stays on through roads, out of parking
// lots); the lane keeps its place counted from the right, spreading over lanes
// the new road adds.
//
// The step is a batch pass over the columns (speed and distance for every
// car) followed by a row pass with a cursor for the few cars that reached the
// end of their road: move on to the road picked, or leave the simulation if
// there was none.

import type { Rng } from "./rng.ts";
import { Table } from "./table.ts";
import { SEDAN } from "./vehicle.ts";

export const MPH = 0.44704;               // m/s
export const LANE_BONUS = 10 * MPH;       // per lane left of the rightmost
export const ACCELERATION = 2.5;          // m/s²
export const BRAKING = 4;                 // m/s²
export const CAR_LENGTH = SEDAN.length;  // m, bumper to bumper
export const GAP = 2;                     // m, kept behind the car ahead when stopped

/** In pcell / ncell: no road before (a car that started here) or after (it leaves at the end). */
export const NONE = 0xffff;

export const CAR = {
  model: Uint8Array,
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
/** Stopped this much longer than another at an all-way junction (s) goes first; closer, the other rules decide. */
export const WAITED = 0.75;
/** A car may stop this far past its line (m); one that can't (or is further) is in the junction already. */
const OVERRUN = 1;
/** A car giving way comes to its line at most this much faster (m/s) than it could stop at it: rolling, if clear. */
const GIVE_WAY = 3;
/** The lane a car takes needs this much room (m) clear at its start, or it waits: a car and GAP, and a meter. */
const ROOM = CAR_LENGTH + GAP + 1;
/** Stopped at its line this long (s), a car forces its way through. */
export const PATIENCE = 15;
/** A lane counts as flowing this long (s) after a car from it crosses. */
export const FLOW = 3;
/** A car slower than this (m/s) at its line has stopped. */
const STOPPED = 0.3;
/** How far (degrees) a lane's side is from its road's bearing, for the chords. */
const SIDE = 10;

/** Target speed in a lane: the limit on the right, +10 mph per lane further left. */
export const laneSpeed = (limit: number, lanes: number, lane: number) => limit + LANE_BONUS * (lanes - 1 - lane);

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

/** Adds a car at rest, with its way onward picked. Returns its row. */
export function spawnCar(cars: Cars, net: RoadNet, a: CarStart, rng: Rng): number {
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
  c.pcell[i] = NONE;
  planNext(cars, net, i, rng);
  return i;
}

/** Removes every car whose cell fails the test (cells left behind). */
export function removeCars(cars: Cars, keepCell: (cell: number) => boolean): void {
  const cell = cars.c.cell;
  for (let i = cars.count - 1; i >= 0; i--) if (!keepCell(cell[i]!)) cars.remove(i);
}

const exits: number[] = [];

/** Picks car i's way onward from the end of its road (ncell NONE if there is none). */
function planNext(cars: Cars, net: RoadNet, i: number, rng: Rng): void {
  const c = cars.c, cell = c.cell[i]!, edge = c.edge[i]!, dir = c.dir[i]!;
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
  c.nlane[i] = nextLane(c.lane[i]!, net.lanes(cell, edge, dir), net.lanes(exits[k]!, exits[k + 1]!, exits[k + 2]!), rng);
}

/** Weight of a road one class below the one a car is on, as a way onward (squared two below, and so on). */
export const TURN_OFF = 0.4;
/** A turn within this many degrees of straight on is straight. */
const STRAIGHT = 30;
let weights = new Float64Array(0);

/**
 * Which of the first `options` exits (triples in exits) a car in `lane` of (cell, edge, dir) takes: one its lane
 * allows and that isn't backed up to its start (any, if none is), weighted by class (TURN_OFF a class down). Uniform
 * without junction knowledge.
 */
function pickExit(
  net: RoadNet, c: Cars["c"], cell: number, edge: number, dir: number, lane: number, options: number, rng: Rng,
): number {
  if (!net.junction) return rng.int(options);
  if (weights.length < options) weights = new Float64Array(2 * options);
  net.junction(cell, edge, dir, J);
  const here = J[JUNCTION.bearing]!, rank = Math.floor(J[JUNCTION.rank]! / 16), lanes = net.lanes(cell, edge, dir);
  const [right, left] = [lane === lanes - 1, lane === 0];
  let total = 0;
  for (let pass = 0; pass < 2 && total === 0; pass++) {
    for (let k = 0; k < options; k++) {
      net.junction(exits[3 * k]!, exits[3 * k + 1]!, -exits[3 * k + 2]!, X);
      const t = deg360(X[JUNCTION.bearing]! - (here + 180)), turn = t > 180 ? t - 360 : t;
      const fits = (lanes === 1 || Math.abs(turn) <= STRAIGHT || (turn > 0 ? right : left)) && !backedUp(net, c, exits[3 * k]!, exits[3 * k + 1]!, exits[3 * k + 2]!);
      const w = pass === 0 && !fits ? 0 : TURN_OFF ** Math.max(0, rank - Math.floor(X[JUNCTION.rank]! / 16));
      weights[k] = w;
      total += w;
    }
  }
  if (total === 0) return rng.int(options);
  let r = rng.next() * total;
  for (let k = 0; k < options; k++) if ((r -= weights[k]!) < 0) return k;
  return options - 1;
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
  const n = cars.count, up = ACCELERATION * dt, down = -BRAKING * dt;
  const follow = following(cars, dt);
  const yieldCap = rightOfWay(cars, net, dt);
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
      flowing.set(laneKey(car.cell, car.edge, car.dir, car.lane), FLOW);  // its lane is moving through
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
const tail = new Map<number, number>(), before = new Map<number, number>();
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
    const [a, b] = [zip[z - 1]!, zip[z]!];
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
    let [ahead, gap]: [number | undefined, number] = [undefined, Infinity];
    for (const k of [onward, left]) {
      if (k === undefined || k === i) continue;
      const g = c.length[i]! - c.s[i]! + c.s[k]!;
      if (g < gap) [ahead, gap] = [k, g];
    }
    // The one before it into the same lane: as far ahead as it's nearer the node.
    if (zipped !== undefined) {
      const g = (c.length[i]! - c.s[i]!) - (c.length[zipped]! - c.s[zipped]!);
      if (g < gap) [ahead, gap] = [zipped, g];
    }
    limit[i] = ahead === undefined ? Infinity : allow(ahead, gap);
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
/** Lanes a car just left through a junction, and for how many seconds more they count as flowing. */
const flowing = new Map<number, number>();
const back = new Map<number, number>();
let askOrder = new Uint32Array(0);
const front = new Map<number, number>();

/** Degrees in [0, 360). */
const deg360 = (a: number) => ((a % 360) + 360) % 360;
/** Whether angle a is strictly inside the clockwise arc from lo to hi. */
const within = (a: number, lo: number, hi: number) => deg360(a - lo) > 0 && deg360(a - lo) < deg360(hi - lo);

/** Whether asks a and b's paths through their junction conflict: their chords cross, or they leave by the same road. */
function conflict(a: number, b: number): boolean {
  // The same road in: only lanes merging into one (the one behind in a lane follows).
  if (askBearing[a] === askBearing[b]) return askOut[a] === askOut[b] && askLane[a] === askLane[b];
  if (askOut[a] === askOut[b]) return true;
  // Right-hand traffic: in on the counterclockwise side of a road's bearing, out on the clockwise side.
  const [a0, a1, b0, b1] = [askBearing[a]! - SIDE, askOut[a]! + SIDE, askBearing[b]! - SIDE, askOut[b]! + SIDE];
  return within(b0, a0, a1) !== within(b1, a0, a1);
}

/** Ask a's turn through its junction: 0 straight, positive right, negative left (degrees). */
const turnOf = (a: number) => {
  const t = deg360(askOut[a]! - (askBearing[a]! + 180));
  return t > 180 ? t - 360 : t;
};

/** Whether ask a yields to ask b (they conflict). */
function yields(a: number, b: number, wait: Float32Array): boolean {
  if (askCommitted[a] !== askCommitted[b]) return askCommitted[b] === 1;
  if (askCommitted[a]) return false;
  // Out of patience: it goes; two of them, the one stopped longer, or the smaller bearing.
  const [wa, wb] = [wait[askCar[a]!]!, wait[askCar[b]!]!], [ia, ib] = [wa > PATIENCE, wb > PATIENCE];
  if (ia !== ib) return ib;
  if (ia) return Math.abs(wa - wb) > WAITED ? wb > wa : askBearing[a]! > askBearing[b]!;
  // A flowing lane keeps going.
  if (askFlowing[a] !== askFlowing[b]) return askFlowing[b] === 1;
  // Lanes of one road merging: the one nearer the junction goes.
  if (askBearing[a] === askBearing[b]) return askStop[a]! > askStop[b]! || (askStop[a] === askStop[b] && askCar[a]! > askCar[b]!);
  if (askRank[a] !== askRank[b]) return askRank[a]! < askRank[b]!;
  if (askAllWay[a]) {
    const [wa, wb] = [wait[askCar[a]!]!, wait[askCar[b]!]!];
    if ((wa > 0) !== (wb > 0)) return wb > 0;
    if (Math.abs(wa - wb) > WAITED) return wb > wa;
  }
  // Where b comes from, seen from a: its road's bearing from a's, clockwise.
  const d = deg360(askBearing[b]! - askBearing[a]!);
  if (d > 135 && d < 225) {
    // Oncoming: a left turn yields to a straight or right.
    const [la, lb] = [turnOf(a) < -45, turnOf(b) < -45];
    if (la !== lb) return la;
  } else {
    // Crossing: b on a's right (its road 90° counterclockwise of a's, as bearings out of the junction go) goes.
    return d >= 225;
  }
  return askBearing[a]! > askBearing[b]!;
}

/** The last step's junction caps, by car row (for tools that ask why a car is stopped). */
export const junctionCaps = (): Float32Array => yieldCap;
/** Why each car was held at its junction the last step: the car it yielded to (a row), or a HELD reason. */
export const junctionHeldBy = (): Int32Array => heldBy;
export const HELD = { free: -1, allWay: -2, blocked: -3 } as const;
let heldBy = new Int32Array(0);

/**
 * Each car's cap from the junctions ahead (Infinity: free to go): every lane's front car near a junction asks, and
 * one that must yield to another is capped to stop at its line. Cars stopped at their line count their wait.
 */
function rightOfWay(cars: Cars, net: RoadNet, dt: number): Float32Array {
  const n = cars.count, c = cars.c;
  if (yieldCap.length < n) {
    yieldCap = new Float32Array(2 * n);
    heldBy = new Int32Array(2 * n);
    [askCar, askOrder] = [new Uint32Array(2 * n), new Uint32Array(2 * n)];
    [askNode, askBearing, askOut] = [new Float64Array(2 * n), new Float64Array(2 * n), new Float64Array(2 * n)];
    [askRank, askStop] = [new Float64Array(2 * n), new Float64Array(2 * n)];
    [askAllWay, askCommitted, askLane] = [new Uint8Array(2 * n), new Uint8Array(2 * n), new Uint8Array(2 * n)];
    [askTop, askBlocked, askFlowing] = [new Float64Array(2 * n), new Uint8Array(2 * n), new Uint8Array(2 * n)];
  }
  yieldCap.fill(Infinity, 0, n);
  heldBy.fill(HELD.free, 0, n);
  if (!net.junction) return yieldCap;
  for (const [lane, left] of flowing) {
    if (left <= dt) flowing.delete(lane);
    else flowing.set(lane, left - dt);
  }
  // Each lane's front car (the one furthest along) and back car (the one least far).
  front.clear();
  back.clear();
  for (let i = 0; i < n; i++) {
    const k = laneKey(c.cell[i]!, c.edge[i]!, c.dir[i]!, c.lane[i]!), f = front.get(k), b = back.get(k);
    if (f === undefined || c.s[i]! > c.s[f]!) front.set(k, i);
    if (b === undefined || c.s[i]! < c.s[b]!) back.set(k, i);
  }
  let asks = 0;
  for (const i of front.values()) {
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
    askCommitted[asks] = J[JUNCTION.inside] === 1 || v * v > 2 * BRAKING * 1.5 * (stop + OVERRUN) ? 1 : 0;
    // The lane it's taking full at its start (its last car close and slow): it may not go in.
    const last = back.get(laneKey(c.ncell[i]!, c.nedge[i]!, c.ndir[i]!, c.nlane[i]!));
    askBlocked[asks] = last !== undefined && last !== i && c.s[last]! < ROOM && c.speed[last]! < 2 ? 1 : 0;
    askFlowing[asks] = (flowing.get(laneKey(c.cell[i]!, c.edge[i]!, c.dir[i]!, c.lane[i]!)) ?? 0) > 0 ? 1 : 0;
    askOrder[asks] = asks;
    if (stop < 2 && v < STOPPED) c.wait[i]! += dt;
    asks++;
  }
  // By junction: who yields to whom.
  const order = askOrder.subarray(0, asks).sort((a, b) => askNode[a]! - askNode[b]!);
  for (let lo = 0; lo < asks;) {
    let hi = lo + 1;
    while (hi < asks && askNode[order[hi]!] === askNode[order[lo]!]) hi++;
    let free = 0, first = -1;
    for (let k = lo; k < hi; k++) {
      const a = order[k]!;
      let held = false;
      for (let m = lo; m < hi && !held; m++) {
        if (m !== k && conflict(a, order[m]!) && yields(a, order[m]!, c.wait)) [held, heldBy[askCar[a]!]] = [true, askCar[order[m]!]!];
      }
      // Where all ranks are the same, everyone stops at the line first; and nobody goes into a full lane.
      if (!held && askAllWay[a] && !askCommitted[a] && c.wait[askCar[a]!] === 0) [held, heldBy[askCar[a]!]] = [true, HELD.allWay];
      if (!held && askBlocked[a] && !askCommitted[a]) [held, heldBy[askCar[a]!]] = [true, HELD.blocked];
      if (held) {
        yieldCap[askCar[a]!] = Math.sqrt(2 * BRAKING * Math.max(0, askStop[a]!));
        if (first < 0 || askBearing[a]! < askBearing[first]!) first = a;
      } else {
        free++;
        // Giving way: able to stop at the line till it's there (then free, it goes).
        if (askRank[a]! < askTop[a]! && !askCommitted[a]) yieldCap[askCar[a]!] = Math.sqrt(2 * BRAKING * Math.max(0, askStop[a]!)) + GIVE_WAY;
      }
    }
    // Everyone yielding to someone (and stopped where they must): the smallest bearing goes.
    if (free === 0 && first >= 0 && !askBlocked[first] && (!askAllWay[first] || c.wait[askCar[first]!]! > 0)) {
      yieldCap[askCar[first]!] = Infinity;
    }
    lo = hi;
  }
  return yieldCap;
}
