import { describe, expect, it } from "vitest";
import { buildRoadGraph, enuFrame, enuProjection, enuUnprojection, type RoadWayInput } from "@game/world";
import { alongLine, findRoute, routeLine, turns } from "../src/route.ts";

// A 100 m square block: a two-way loop round it, except its east side, one-way north; and a cell beyond, joined at the
// north-east corner (OSM node 3), with a road on east from there.
const frame = enuFrame({ lat: 0, lon: 0, h: 0 }), ll = enuUnprojection(frame);
const road = (id: number, nodes: number[], pts: [number, number][], oneway = false, name: string | null = null, cls: RoadWayInput["class"] = "residential"): RoadWayInput => ({
  osmWayId: id, nodeIds: nodes, points: pts.map(([x, y]) => ll(x, y)), class: cls, name,
  lanesFwd: 1, lanesBack: oneway ? 0 : 1, speedLimitMps: 11,
});
const block = buildRoadGraph([
  road(1, [1, 2], [[0, 0], [100, 0]]), road(2, [2, 3], [[100, 0], [100, 100]], true),
  road(3, [3, 4], [[100, 100], [0, 100]]), road(4, [4, 1], [[0, 100], [0, 0]]),
], enuProjection(frame));
const beyond = buildRoadGraph([road(5, [3, 5], [[100, 100], [300, 100]])], enuProjection(frame));
const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const cells = [{ roads: block, model: identity }, { roads: beyond, model: identity }];
const length = (line: Float64Array) => alongLine(line, line[0]!, line[1]!).left;

describe("findRoute", () => {
  it("takes the shortest way, on into the next cell where they share a node", () => {
    const r = findRoute(cells, [1, 1], [299, 101], true)!;
    const line = routeLine(r);
    expect([line[0], line[1]]).toEqual([0, 0].map((v) => expect.closeTo(v, 3)));
    expect([...line.slice(-2)]).toEqual([300, 100].map((v) => expect.closeTo(v, 3)));
    expect(length(line)).toBeCloseTo(400, 0);  // east, north up the one-way, east on
  });

  it("keeps to one-ways driving, not on foot", () => {
    // From the north-east corner to the south-east one: down the one-way on foot (100 m), round the block driving.
    expect(length(routeLine(findRoute(cells, [100, 100], [100, 0], false)!))).toBeCloseTo(100, 0);
    expect(length(routeLine(findRoute(cells, [100, 100], [100, 0], true)!))).toBeCloseTo(300, 0);
  });

  it("measures how far off the line they are, and how much is left", () => {
    const line = Float64Array.of(0, 0, 100, 0, 100, 100);
    const along = alongLine(line, 50, 10);
    expect(along).toMatchObject({ off: expect.closeTo(10, 6), left: expect.closeTo(150, 6) });
    expect([...along.ahead]).toEqual([50, 0, 100, 0, 100, 100]);  // what's behind them gone
    expect([...alongLine(line, 110, 60).ahead]).toEqual([100, 60, 100, 100]);
  });
});

describe("turns", () => {
  // Main Street east 200 m, then College Avenue north; an alley cutting the corner (shorter, but a service road).
  const g = buildRoadGraph([
    road(10, [10, 11], [[0, 0], [100, 0]], false, "Main Street"), road(11, [11, 12], [[100, 0], [200, 0]], false, "Main Street"),
    road(12, [12, 13], [[200, 0], [200, 200]], false, "College Avenue"),
    road(13, [11, 13], [[100, 0], [110, 100], [200, 200]], false, null, "service"),
  ], enuProjection(frame));
  const town = [{ roads: g, model: identity }];

  it("drives the streets, not the alley; turns left onto College 200 m on", () => {
    const r = findRoute(town, [0, 0], [200, 200], true)!;
    expect(length(routeLine(r))).toBeCloseTo(400, 0);
    const t = turns(r);
    expect(t.turns).toEqual([{ at: expect.closeTo(200, 0), way: "left", onto: "College Avenue" }]);
    expect(t.streets[0]).toBe("Main Street");
  });

  it("walks the alley, it being shorter on foot", () => {
    expect(length(routeLine(findRoute(town, [0, 0], [200, 200], false)!))).toBeLessThan(400);
  });
});

