import { describe, expect, it } from "vitest";
import { OWNER } from "@game/sim";
import { BROKEN, brokenModel, buildRoadGraph, enuFrame, enuProjection, enuUnprojection, type RoadWayInput } from "@game/world";
import { emptyInstances, TrafficView } from "../src/traffic-view.ts";

// A small network: a two-way road east with a 45° bend at a junction (two lanes each way, then
// one), a road north from the junction, and dead ends at every far end (U-turns).
const frame = enuFrame({ lat: 0, lon: 0, h: 0 });
const ll = enuUnprojection(frame);
const road = (id: number, nodes: number[], pts: [number, number][], extra: Partial<RoadWayInput> = {}): RoadWayInput => ({
  osmWayId: id, nodeIds: nodes, points: pts.map(([x, y]) => ll(x, y)), class: "primary", name: null,
  lanesFwd: 1, lanesBack: 1, speedLimitMps: 15, ...extra,
});
const g = buildRoadGraph([
  road(1, [1, 2], [[0, 0], [200, 0]], { lanesFwd: 2, lanesBack: 2 }),
  road(2, [2, 3, 4], [[200, 0], [300, 100], [300, 400]]),
  road(3, [2, 5], [[200, 0], [200, 300]]),
], enuProjection(frame));
const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/** One car's poses, frame by frame, from a start on (edge, dir, lane, s). */
function drive(edge: number, dir: number, lane: number, s: number, seconds: number): number[][] {
  const t = new TrafficView(edge * 7 + lane);
  const tc = t.add(g, {
    count: 1, model: Uint8Array.of(0), edge: Uint32Array.of(edge), dir: Int8Array.of(dir), lane: Uint8Array.of(lane),
    s: Float32Array.of(s),
  }, identity);
  tc.visible = true;
  const out = emptyInstances(), poses: number[][] = [];
  for (let k = 0; k < seconds * 30; k++) {
    t.update(1 / 30, () => 0, 1, 2, true);
    t.instances(out);
    expect(out.count[0]).toBe(1);
    poses.push([...out.data[0]!.subarray(0, 6)]);
  }
  return poses;
}

describe("traffic view", () => {
  it("never jumps: position and heading change smoothly through bends, junctions, lane changes and U-turns", () => {
    for (let e = 0; e < g.edges.count; e++) {
      for (const dir of [1, -1]) {
        const lanes = dir > 0 ? g.edges.lanesFwd[e]! : g.edges.lanesBack[e]!;
        for (let lane = 0; lane < lanes; lane++) {
          const poses = drive(e, dir, lane, 20, 90);
          for (let k = 1; k < poses.length; k++) {
            const [x0, y0, z0, fx0, fy0, fz0] = poses[k - 1]!, [x1, y1, z1, fx1, fy1, fz1] = poses[k]!;
            // At most 20 m/s (15 + 10 mph per lane) for 1/30 s, with room for curves longer than their reach.
            expect(Math.hypot(x1! - x0!, y1! - y0!, z1! - z0!), `edge ${e} dir ${dir} lane ${lane} frame ${k}`).toBeLessThan(1.5);
            const turn = (Math.acos(Math.min(1, fx0! * fx1! + fy0! * fy1! + fz0! * fz1!)) * 180) / Math.PI;
            expect(turn, `edge ${e} dir ${dir} lane ${lane} frame ${k}`).toBeLessThan(15);
          }
        }
      }
    }
  });

  it("a smashed car breaks its window on the side hit, stops for good, and can be taken out of the traffic", () => {
    const t = new TrafficView(1);
    const tc = t.add(g, {
      count: 1, model: Uint8Array.of(3), edge: Uint32Array.of(0), dir: Int8Array.of(1), lane: Uint8Array.of(1), s: Float32Array.of(20),
    }, identity);
    tc.visible = true;
    const out = emptyInstances(), hit = new Float64Array(10 + OWNER), near = new Float64Array(50);
    for (let k = 0; k < 90; k++) {
      t.yieldTo(undefined, near);
      t.update(1 / 30, () => 0, 1, 2, true);
    }
    t.instances(out);
    const [x, y, z] = out.data[3]!;
    expect(t.smash([x! + 50, y!, z! + 1], 0.1, hit)).toBe(false);  // nothing there
    // Heading east: its left is north (+y).
    expect(t.smash([x!, y! + 1, z! + 1], 0.1, hit)).toBe(true);
    expect(hit[5]).toBe(BROKEN.left);
    expect(t.smash([x!, y! + 1, z! + 1], 0.1, hit)).toBe(false);  // once
    for (let k = 0; k < 150; k++) {
      t.yieldTo(undefined, near);
      t.update(1 / 30, () => 0, 1, 2, true);
    }
    t.instances(out);
    expect(out.count[3]).toBe(0);
    expect(out.count[brokenModel(3, BROKEN.left)]).toBe(1);
    const stopped = [...out.data[brokenModel(3, BROKEN.left)]!.subarray(0, 3)];
    t.yieldTo(undefined, near);
    t.update(1, () => 0, 1, 2, true);
    t.instances(out);
    expect([...out.data[brokenModel(3, BROKEN.left)]!.subarray(0, 3)]).toEqual(stopped);
    expect(t.held([stopped[0]! + 20, stopped[1]!], 3.5)).toBe(false);
    expect(t.held([stopped[0]!, stopped[1]! + 2], 3.5)).toBe(true);
    expect(t.take([stopped[0]!, stopped[1]! + 2], 3.5, hit)).toBe(true);
    expect(hit[5]).toBe(brokenModel(3, BROKEN.left));
    expect(t.cars.count).toBe(0);
  });

  it("held at gunpoint long enough, a car stops for good, its window intact; looking away starts over", () => {
    const t = new TrafficView(1);
    const tc = t.add(g, {
      count: 1, model: Uint8Array.of(2), edge: Uint32Array.of(0), dir: Int8Array.of(1), lane: Uint8Array.of(1), s: Float32Array.of(20),
    }, identity);
    tc.visible = true;
    const out = emptyInstances(), hit = new Float64Array(10 + OWNER), near = new Float64Array(50);
    t.yieldTo(undefined, near);
    t.update(1 / 30, () => 0, 1, 2, true);
    t.instances(out);
    const [x, y, z] = out.data[2]!;
    // From 10 m north, level with its doors, looking south at it.
    const from = [x!, y! + 10, z! + 1], down = [0, -1, 0], away = [0, 1, 0];
    expect(t.aim(from, down, 25, 0.5, hit)).toBe(false);
    expect(t.gunpoint).toBeGreaterThan(0);
    expect(t.aim(from, away, 25, 0.1, hit)).toBe(false);  // looked away
    expect(t.gunpoint).toBe(0);
    expect(t.aim(from, down, 5, 1, hit)).toBe(false);  // too far
    expect(t.aim(from, down, 25, 0.5, hit)).toBe(false);
    expect(t.aim(from, down, 25, 0.5, hit)).toBe(true);
    expect(hit[5]).toBe(BROKEN.none);
    expect(t.cars.c.held[0]).toBe(1);
    expect(t.cars.c.model[0]).toBe(2);
    expect(t.aim(from, down, 25, 1, hit)).toBe(false);  // it's stopped already
  });
});
