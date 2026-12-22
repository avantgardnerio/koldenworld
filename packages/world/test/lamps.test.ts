import { describe, expect, it } from "vitest";
import { buildRoadGraph, edgeHalfWidth, enuFrame, enuProjection, enuUnprojection, LAMP_HEIGHT, streetLamps, type RoadClass, type RoadWayInput } from "../src/index.ts";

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

  it("staggers them on wide roads; none on service roads, nor where it doesn't own the edge", () => {
    const { l } = lamps(road("primary", 2));
    expect(Math.sign(l[1]!)).toBe(-Math.sign(l[4]!));
    expect(lamps(road("service")).l.length).toBe(0);
    const g = buildRoadGraph([road("residential")], enuProjection(frame));
    expect(streetLamps(g, () => false, () => 0).length).toBe(0);
  });
});
