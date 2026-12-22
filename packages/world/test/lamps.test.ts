import { describe, expect, it } from "vitest";
import {
  buildingGlows, buildRoadGraph, doorLights, edgeHalfWidth, enuFrame, enuProjection, enuUnprojection, GLOW_STRIDE, LAMP_HEIGHT, streetLamps,
  type Buildings, type RoadClass, type RoadWayInput,
} from "../src/index.ts";

const frame = enuFrame({ lat: 39.74, lon: -104.99, h: 0 }), ll = enuUnprojection(frame);
const road = (cls: RoadClass, lanes = 1): RoadWayInput => ({
  osmWayId: 1, nodeIds: [1, 2], points: [ll(0, 0), ll(200, 0)], class: cls, name: null,
  lanesFwd: lanes, lanesBack: lanes, speedLimitMps: 11,
});
const lamps = (w: RoadWayInput) => {
  const g = buildRoadGraph([w], enuProjection(frame));
  return { g, l: streetLamps(g, () => true, () => 10) };
};

describe("streetLamps", () => {
  it("lights a residential street every 38 m at its right kerb, the first half a spacing in, the heads up high", () => {
    const { g, l } = lamps(road("residential"));
    const xs = Array.from({ length: l.length / 3 }, (_, i) => l[3 * i]!);
    expect(xs.length).toBe(5);  // 19, 57, 95, 133, 171
    expect(xs[0]).toBeCloseTo(19, 0);
    expect(xs[1]! - xs[0]!).toBeCloseTo(38, 0);
    expect(l[1]).toBeCloseTo(-(edgeHalfWidth(g, 0) + 0.6), 1);  // right of an eastbound street: south
    expect(l[2]).toBe(10 + LAMP_HEIGHT);
  });

  it("lights the sidewalk outside every shop, and outside most front doors", () => {
    // Walls running east (ux 1): outward is south.
    const n = 200, f = (v: number) => new Float32Array(n).fill(v);
    const doors = {
      count: n, poi: Int32Array.from({ length: n }, (_, i) => (i === 0 ? 5 : -1)), building: new Int32Array(n),
      x: f(10), y: f(20), z: f(3), ux: f(1), uy: f(0),
    };
    const { shops, porches } = doorLights(doors);
    expect([...shops]).toEqual([10, 17.5, 3]);
    expect(porches.length / 3).toBeGreaterThan(0.5 * (n - 1));
    expect(porches.length / 3).toBeLessThan(0.8 * (n - 1));
    expect(porches[1]).toBeCloseTo(18.8, 5);
  });

  it("glows round each building on the ground: its footprint's box along its longest wall, brighter the taller", () => {
    // A 40 × 10 m slab, 12 m tall, its long side running north-east from (10, 0); a part up in the air: no glow.
    const c = Math.SQRT1_2, slab = [10, 0, 10 + 40 * c, 40 * c, 10 + 30 * c, 50 * c, 10 - 10 * c, 10 * c];
    const b = {
      count: 2, minHeight: new Float32Array([0, 5]), height: new Float32Array([12, 30]), ringStart: new Int32Array([0, 1, 2]),
      pointStart: new Int32Array([0, 4, 8]), points: new Float32Array([...slab, ...slab]),
    } as unknown as Buildings;
    const g = buildingGlows(b, new Float32Array([3, 3]));
    expect(g.length).toBe(GLOW_STRIDE);
    const [x, y, z, ha, hb, w, glow] = g;
    expect(x).toBeCloseTo(10 + 15 * c, 4);
    expect(y).toBeCloseTo(25 * c, 4);
    expect(z).toBe(3);
    expect(Math.hypot(ha!, hb!)).toBeCloseTo(20, 4);
    expect(ha! / hb!).toBeCloseTo(1, 4);
    expect(w).toBeCloseTo(5, 4);
    expect(glow).toBeGreaterThan(0.6);
    expect(glow).toBeLessThan(1);
  });

  it("staggers them on wide roads; none on service roads, nor where it doesn't own the edge", () => {
    const { l } = lamps(road("primary", 2));
    expect(Math.sign(l[1]!)).toBe(-Math.sign(l[4]!));
    expect(lamps(road("service")).l.length).toBe(0);
    const g = buildRoadGraph([road("residential")], enuProjection(frame));
    expect(streetLamps(g, () => false, () => 0).length).toBe(0);
  });
});
