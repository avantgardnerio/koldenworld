import { describe, expect, it } from "vitest";
import { createCars, JUNCTION, Rng, spawnCar, stepTraffic, type Cars, type RoadNet } from "../src/index.ts";

// A four-way junction (node 0) in one cell: roads in from the north, east, south and west (edges 0–3, 100 m, one
// lane each way), each from its own outer node (1–4). dir +1 runs toward the junction. Bearings out of the junction:
// north 0°, east 90°, south 180°, west 270°.
const N = 0, E = 1, S = 2, W = 3;
const BEARING = [0, 90, 180, 270];
function cross(rank: number[]): RoadNet {
  return {
    length: () => 100,
    speedLimit: () => 13,
    lanes: () => 1,
    exits(_c, e, dir, out) {
      if (dir > 0) for (let o = 0; o < 4; o++) if (o !== e) out.push(0, o, -1);
    },
    junction(_c, e, dir, out) {
      out[JUNCTION.id] = dir > 0 ? 0 : 1 + e;
      out[JUNCTION.bearing] = dir > 0 ? BEARING[e]! : (BEARING[e]! + 180) % 360;
      out[JUNCTION.rank] = rank[e]!;
      out[JUNCTION.stop] = 8;
      out[JUNCTION.top] = dir > 0 ? Math.max(...rank) : rank[e]!;
      out[JUNCTION.bottom] = dir > 0 ? Math.min(...rank) : rank[e]!;
      out[JUNCTION.roads] = dir > 0 ? 4 : 1;
    },
  };
}

/** A car (its model its name) coming in on `from`, `s` m along, at `speed`, leaving by `to`. */
function car(cars: Cars, net: RoadNet, name: number, from: number, to: number, s: number, speed = 0): void {
  const i = spawnCar(cars, net, { model: name, cell: 0, edge: from, dir: 1, lane: 0, s }, new Rng(1));
  [cars.c.ncell[i], cars.c.nedge[i], cars.c.ndir[i], cars.c.nlane[i], cars.c.speed[i]] = [0, to, -1, 0, speed];
}

/** Steps until every car has crossed (or `seconds` pass): when each crossed into its next road, by name. */
function run(cars: Cars, net: RoadNet, seconds = 60): Map<number, number> {
  const crossed = new Map<number, number>(), dt = 0.05, rng = new Rng(2);
  for (let t = 0; t < seconds; t += dt) {
    stepTraffic(cars, net, dt, rng);
    for (let i = 0; i < cars.count; i++) if (cars.c.dir[i]! < 0 && !crossed.has(cars.c.model[i]!)) crossed.set(cars.c.model[i]!, t);
  }
  return crossed;
}

describe("right of way", () => {
  it("has the minor road yield to the major one", () => {
    const net = cross([2, 1, 2, 1]), cars = createCars();
    car(cars, net, 1, E, W, 85);         // waiting on the minor road
    car(cars, net, 2, N, S, 40, 13);     // coming along the major one
    const t = run(cars, net);
    expect(t.get(2)).toBeLessThan(t.get(1)!);
  });

  it("at an all-way junction, has everyone stop and go in the order they stopped", () => {
    const net = cross([1, 1, 1, 1]), cars = createCars();
    car(cars, net, 1, E, W, 50, 10);     // further out
    car(cars, net, 2, S, N, 85);          // already at its line
    const t = run(cars, net);
    expect(t.get(2)).toBeLessThan(t.get(1)!);
  });

  it("at the same time, yields to the one on the right", () => {
    const net = cross([1, 1, 1, 1]), cars = createCars();
    car(cars, net, 1, S, N, 85);  // from the south: the east road is on its right
    car(cars, net, 2, E, W, 85);
    const t = run(cars, net);
    expect(t.get(2)).toBeLessThan(t.get(1)!);
  });

  it("lets opposite cars go straight together", () => {
    const net = cross([1, 1, 1, 1]), cars = createCars();
    car(cars, net, 1, N, S, 85);
    car(cars, net, 2, S, N, 85);
    const t = run(cars, net);
    expect(Math.abs(t.get(1)! - t.get(2)!)).toBeLessThan(0.5);
  });

  it("has a left turn yield to the oncoming straight", () => {
    const net = cross([2, 1, 2, 1]), cars = createCars();
    car(cars, net, 1, N, E, 85);          // from the north, turning left (east)
    car(cars, net, 2, S, N, 50, 13);      // oncoming, straight on
    const t = run(cars, net);
    expect(t.get(2)).toBeLessThan(t.get(1)!);
  });

  it("never deadlocks: four at once all get through", () => {
    const net = cross([1, 1, 1, 1]), cars = createCars();
    for (const [name, from] of [[1, N], [2, E], [3, S], [4, W]] as const) car(cars, net, name, from, (from + 2) % 4, 85);
    const t = run(cars, net);
    expect([...t.keys()].sort()).toEqual([1, 2, 3, 4]);
  });
});
