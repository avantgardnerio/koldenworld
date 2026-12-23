import { describe, expect, it } from "vitest";
import { buildRoadGraph, edgeHalfWidth, enuFrame, enuProjection, enuUnprojection, type Buildings, type Doors } from "@game/world";
import { pickHome } from "../src/home.ts";

const frame = enuFrame({ lat: 39.74, lon: -104.99, h: 0 }), ll = enuUnprojection(frame);
// An east–west street along y = 0, two-way.
const roads = buildRoadGraph([{
  osmWayId: 1, nodeIds: [1, 2], points: [ll(-500, 0), ll(500, 0)], class: "residential", name: null,
  lanesFwd: 1, lanesBack: 1, speedLimitMps: 11,
}], enuProjection(frame));
const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/** Houses (12 m squares) north of the street at these x, their front doors facing it; the first a shop's. */
function street(xs: number[], kind = "house"): { footprints: Buildings; doors: Doors } {
  const n = xs.length, f = (v: number) => new Float32Array(n).fill(v);
  const footprints = {
    count: n, kinds: [kind], kind: new Uint16Array(n), height: f(7), ringStart: Int32Array.from({ length: n + 1 }, (_, i) => i),
    pointStart: Int32Array.from({ length: n + 1 }, (_, i) => 4 * i),
    points: new Float32Array(xs.flatMap((x) => [x - 6, 10, x + 6, 10, x + 6, 22, x - 6, 22])),
  } as unknown as Buildings;
  const doors = {
    count: n, poi: Int32Array.from(xs, (_, i) => (i === 0 ? 3 : -1)), building: Int32Array.from(xs, (_, i) => i),
    x: Float32Array.from(xs), y: f(10), z: f(0), ux: f(1), uy: f(0),
  } as unknown as Doors;
  return { footprints, doors };
}

describe("pickHome", () => {
  it("picks a house's front door a run away (not a shop's, not too near or far), its truck at the kerb out front", () => {
    const home = pickHome([{ ...street([200, 50, 300, 900]), roads, model: IDENTITY }], [0, 0, 0], () => 0.99, 120, 500)!;
    expect(home.door[0]).toBe(300);  // 200 is a shop's, 50 too near, 900 too far: of the rest, the last
    expect(home.park[0]).toBeCloseTo(300, 3);
    expect(home.park[1]).toBeCloseTo(edgeHalfWidth(roads, 0) - 1.3, 3);  // north side: in from its edge
    expect(Math.abs(Math.cos(home.heading))).toBeCloseTo(1, 6);  // along the street
    expect(Math.cos(home.heading)).toBeLessThan(0);  // on the north side, facing west: with its traffic
  });

  it("finds none where there's no home near", () => {
    expect(pickHome([{ ...street([50, 900]), roads, model: IDENTITY }], [0, 0, 0], Math.random, 120, 500)).toBeUndefined();
    expect(pickHome([{ ...street([0, 300], "warehouse"), roads, model: IDENTITY }], [0, 0, 0], Math.random, 120, 500)).toBeUndefined();
  });
});
