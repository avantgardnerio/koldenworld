import { describe, expect, it } from "vitest";
import { buildRoadGraph, enuFrame, enuProjection, enuUnprojection, type RoadWayInput } from "@game/world";
import { ahead, BUST, Pursuit } from "../src/pursuit.ts";

// A straight road east–west through the origin, on flat ground with no walls; the view frame ENU at the origin.
const frame = enuFrame({ lat: 0, lon: 0, h: 0 }), ll = enuUnprojection(frame);
const road = (id: number, nodes: number[], pts: [number, number][]): RoadWayInput => ({
  osmWayId: id, nodeIds: nodes, points: pts.map(([x, y]) => ll(x, y)), class: "residential", name: null,
  lanesFwd: 1, lanesBack: 1, speedLimitMps: 11,
});
const g = buildRoadGraph([road(1, [1, 2, 3], [[-300, 0], [0, 0], [300, 0]])], enuProjection(frame));
const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const flat = { groundAt: () => 0, walls: () => undefined };

describe("ahead", () => {
  it("is the point that far on along the line past the nearest, or its end", () => {
    const line = Float64Array.of(0, 0, 10, 0, 10, 10);
    expect(ahead(line, 2, 1, 5)).toEqual([7, 0]);
    expect(ahead(line, 9, 0, 6)).toEqual([10, 5]);
    expect(ahead(line, 0, 0, 100)).toEqual([10, 10]);
  });
});

describe("pursuit", () => {
  it("drives along the street to someone on foot, sees them, stops by them and busts them", () => {
    const p = new Pursuit(flat), me: [number, number, number] = [0, 2, 0];
    p.add(frame, [-150, 0, 0], 1, 0, 0, 0);
    let seen = false, busted = false, t = 0;
    for (; t < 40 && !busted; t += 1 / 30) {
      const r = p.step(1 / 30, frame, me, me, false, 0, [{ roads: g, model: identity }], new Float64Array(0), 0);
      seen ||= r.seen;
      busted = r.busted;
    }
    expect(seen).toBe(true);
    expect(busted).toBe(true);
    expect(p.nearest(frame, me)).toBeLessThan(BUST.foot);
    expect(t).toBeLessThan(30);
  });

  it("doesn't bust them while they're driving off", () => {
    const p = new Pursuit(flat), me: [number, number, number] = [0, 2, 0];
    p.add(frame, [-60, 0, 0], 1, 0, 0, 0);
    let busted = false;
    for (let t = 0; t < 20; t += 1 / 30) busted ||= p.step(1 / 30, frame, me, me, true, 10, [{ roads: g, model: identity }], new Float64Array(0), 0).busted;
    expect(busted).toBe(false);
  });
});
