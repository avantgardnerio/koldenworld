import { describe, expect, it } from "vitest";
import { NO_CROSSING, PASSAGE } from "@game/sim";
import { buildRoadGraph, enuFrame, enuProjection, enuUnprojection, type RoadWayInput } from "@game/world";
import { PeopleView } from "../src/people-view.ts";
import { PERSON_STRIDE, type PersonInstances } from "../src/person-layer.ts";
import { emptyParts, PART_COUNT, PART_STRIDE } from "../src/parts-layer.ts";
import { TrafficView } from "../src/traffic-view.ts";

/** Whoever's standing their ground's pistols (none here). */
const guns: PersonInstances = { data: new Float32Array(PERSON_STRIDE * 4), count: 0 };

// A crossroads: four 100 m roads out of a junction at the origin, east, north, west and south, sidewalks on both
// sides, each ending in a dead end; the north road is two ways, joined at OSM node 3, 50 m out.
const frame = enuFrame({ lat: 0, lon: 0, h: 0 });
const ll = enuUnprojection(frame);
const road = (id: number, nodes: number[], pts: [number, number][]): RoadWayInput => ({
  osmWayId: id, nodeIds: nodes, points: pts.map(([x, y]) => ll(x, y)), class: "primary", name: null,
  lanesFwd: 1, lanesBack: 1, speedLimitMps: 15, sidewalks: 3,
});
const g = buildRoadGraph([
  road(1, [1, 2], [[0, 0], [100, 0]]),
  road(2, [1, 3], [[0, 0], [0, 50]]),
  road(5, [3, 4], [[0, 50], [0, 100]]),
  road(3, [1, 5], [[0, 0], [-100, 0]]),
  road(4, [1, 6], [[0, 0], [0, -100]]),
], enuProjection(frame));
const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const none = { count: 0, model: new Uint8Array(0), edge: new Uint32Array(0), dir: new Int8Array(0), lane: new Uint8Array(0), s: new Float32Array(0) };

/** The crossroads registered, and populated (its cell 0 m away). */
function crossroads(): PeopleView {
  const tc = new TrafficView(1).add(g, none, identity);
  tc.visible = true;
  const v = new PeopleView(2);
  v.add(tc, 3);
  step(v, 0);
  return v;
}
const step = (v: PeopleView, dt: number, distance = 0) => v.update(dt, () => distance, 1, 2, true);

describe("people view", () => {
  it("populates a cell's sidewalks when it's near, and empties them when it's far", () => {
    const v = crossroads();
    expect(v.people.count).toBeGreaterThan(15);
    const n = v.people.count;
    step(v, 1, 1.5);  // between near and far: as it was
    expect(v.people.count).toBe(n);
    step(v, 1, 3);
    expect(v.people.count).toBe(0);
    step(v, 1, 0);  // back: the same placements
    expect(v.people.count).toBe(n);
  });

  it("never jumps: everyone moves and turns smoothly along sidewalks, round corners and across crosswalks", () => {
    const v = crossroads(), out: PersonInstances = { data: new Float32Array(PERSON_STRIDE * 64), count: 0 };
    const n = v.people.count;
    let last: Float32Array | undefined;
    for (let k = 0; k < 30 * 300; k++) {
      step(v, 1 / 30);
      v.instances(out, out, guns);  // men and women in one list
      expect(out.count).toBe(n);
      const now = out.data.slice(0, PERSON_STRIDE * n);
      if (last) {
        for (let i = 0; i < n; i++) {
          const o = PERSON_STRIDE * i;
          // At most 1.65 m/s for 1/30 s, with room for passages measured shorter than they walk.
          expect(Math.hypot(now[o]! - last[o]!, now[o + 1]! - last[o + 1]!), `person ${i} frame ${k}`).toBeLessThan(0.15);
          const turn = (Math.acos(Math.min(1, now[o + 3]! * last[o + 3]! + now[o + 4]! * last[o + 4]!)) * 180) / Math.PI;
          expect(turn, `person ${i} frame ${k}`).toBeLessThan(25);
        }
      }
      last = now;
    }
  });

  it("round corners, cross roads, and only walk on along a street", () => {
    const v = crossroads(), c = v.people.c;
    let corners = 0, crossings = 0;
    const along = new Set<number>();
    for (let k = 0; k < 30 * 600; k++) {
      step(v, 1 / 30);
      for (let i = 0; i < v.people.count; i++) {
        if (c.leg[i] !== PASSAGE || c.s[i]! > 0.06) continue;  // just set out
        // At the node along the north road, they walk on, on the same side of the street (both ways run north).
        const e = c.edge[i]!, node = g.nodes.osmId[c.dir[i]! > 0 ? g.edges.to[e]! : g.edges.from[e]!];
        if (node === 3) {
          expect(c.xcell[i]).toBe(NO_CROSSING);
          expect(c.nedge[i]).not.toBe(e);
          expect([g.edges.from[c.nedge[i]!], g.edges.to[c.nedge[i]!]].map((n) => g.nodes.osmId[n!])).toContain(3);
          expect(c.nside[i]).toBe(c.side[i]);
          along.add(i);
        } else if (c.nedge[i] !== c.edge[i]) {
          if (c.xcell[i] === NO_CROSSING) corners++;
          else crossings++;
        }
      }
    }
    expect(along.size).toBeGreaterThan(0);
    expect(corners).toBeGreaterThan(5);
    expect(crossings).toBeGreaterThan(5);
  });

  it("scared, those near run away from it (turned round if they were coming toward it); those far walk on", () => {
    const v = crossroads(), c = v.people.c, men: PersonInstances = { data: new Float32Array(PERSON_STRIDE * 8), count: 0 };
    const where = () => {
      const women: PersonInstances = { data: new Float32Array(PERSON_STRIDE * 8), count: 0 };
      v.instances(men, women, guns);
      return [...Array(men.count).keys()].map((k) => [...men.data.subarray(PERSON_STRIDE * k, PERSON_STRIDE * k + 8)])
        .concat([...Array(women.count).keys()].map((k) => [...women.data.subarray(PERSON_STRIDE * k, PERSON_STRIDE * k + 8)]));
    };
    v.scare([0, 0, 0], 40, 10);
    const scared = where().filter(([x, y]) => Math.hypot(x!, y!) < 40);
    expect(scared.length).toBeGreaterThan(0);
    for (const [x, y, , fx, fy, , , gait] of scared) {
      if (Math.hypot(x!, y!) < 6) continue;  // at the junction itself: on a passage, any way
      expect(fx! * x! + fy! * y!, `at ${x}, ${y}`).toBeGreaterThan(0);  // heading away
      expect(gait).toBeGreaterThan(1);  // running
    }
    expect([...c.fear.subarray(0, v.people.count)].filter((f) => f > 0)).toHaveLength(scared.length);  // the rest: calm
  });

  it("a driver bolts onto the sidewalk beside their car, running from what scared them", () => {
    const v = crossroads(), n = v.people.count;
    v.bolt(0, 0, 1, 40, [30, 0, 0], 20);  // a car eastbound 40 m out the east road; the player 10 m west of it
    expect(v.people.count).toBe(n + 1);
    const c = v.people.c, i = n;
    expect(c.fear[i]).toBeGreaterThan(10);
    expect(c.dir[i]).toBe(1);  // east, away
    expect(c.side[i]).toBe(1);  // the car's right
    step(v, 1);
    expect(c.s[i]).toBeGreaterThan(44);
  });

  it("struck, someone breaks into their parts where they stood, which fly off with the blow and come to rest", () => {
    const v = crossroads(), c = v.people.c, men: PersonInstances = { data: new Float32Array(PERSON_STRIDE * 8), count: 0 };
    const women: PersonInstances = { data: new Float32Array(PERSON_STRIDE * 8), count: 0 };
    v.instances(men, women, guns);
    const standing = men.count + women.count, [x, y, z] = men.count ? men.data : women.data, at = new Float64Array(3);
    expect(v.strike([x! + 5, y!, z! + 1], 0.35, 1000, [x! - 1, y!, z!], at)).toBe(false);  // missed
    expect(v.strike([x!, y!, z! + 1], 0.35, 1000, [x! - 1, y!, z!], at)).toBe(true);
    expect([...at]).toEqual([x, y, z].map((n) => expect.closeTo(n!, 4)));
    expect([...c.broken.subarray(0, v.people.count)].filter((b) => b)).toHaveLength(1);
    v.instances(men, women, guns);
    expect(men.count + women.count).toBe(standing - 1);
    // Its parts: one of each, starting where they stood; then off along the blow (east), lying still.
    const mids = [new Float64Array(3 * PART_COUNT), new Float64Array(3 * PART_COUNT)] as const;
    const [mp, wp] = [emptyParts(), emptyParts()];
    v.parts(mp, wp, mids);
    for (let k = 0; k < PART_COUNT; k++) expect(mp.count[k]! + wp.count[k]!).toBe(1);
    const first = (mp.count[0] ? mp : wp).data[0]!.slice(0, PART_STRIDE);
    expect(first[0]).toBeCloseTo(x!, 3);
    for (let t = 0; t < 20; t++) step(v, 0.5);
    v.parts(mp, wp, mids);
    const rest = (mp.count[0] ? mp : wp).data[0]!.slice(0, 3);
    expect(rest[0]).toBeGreaterThan(x!);  // east: struck from the west
    step(v, 5);
    v.parts(mp, wp, mids);
    expect([...(mp.count[0] ? mp : wp).data[0]!.slice(0, 3)]).toEqual([...rest]);
  });

  it("shot, the first one standing along the line breaks apart, and the shot stops there", () => {
    const v = crossroads(), c = v.people.c, men: PersonInstances = { data: new Float32Array(PERSON_STRIDE * 8), count: 0 };
    const women: PersonInstances = { data: new Float32Array(PERSON_STRIDE * 8), count: 0 };
    v.instances(men, women, guns);
    const [x, y, z] = men.count ? men.data : women.data;
    // From 20 m south of them and 10 m north past them, at chest height; then high over their head.
    expect(v.shoot([x!, y! - 20, z! + 1.3], [x!, y! + 10, z! + 1.3], 500)).toBeCloseTo(2 / 3, 1);
    expect([...c.broken.subarray(0, v.people.count)].filter((b) => b)).toHaveLength(1);
    expect(c.energy[c.broken.indexOf(1)]).toBe(500);
    expect(v.shoot([x! + 50, y! - 20, z! + 4], [x! + 50, y! + 10, z! + 4], 500)).toBe(-1);
  });

  it("run over, everyone the car reaches breaks apart, thrown the way it goes", () => {
    const v = crossroads(), c = v.people.c, men: PersonInstances = { data: new Float32Array(PERSON_STRIDE * 8), count: 0 };
    const women: PersonInstances = { data: new Float32Array(PERSON_STRIDE * 8), count: 0 };
    v.instances(men, women, guns);
    const [x, y, z] = men.count ? men.data : women.data;
    expect(v.runOver([x! + 10, y!, z!], 1, 0, 2.4, 0.9, 10, 4000)).toBe(0);  // 10 m off
    expect(v.runOver([x! - 1, y!, z!], 1, 0, 2.4, 0.9, -5, 1000)).toBeGreaterThan(0);  // backing over them, westward
    const i = c.broken.indexOf(1);
    expect(c.energy[i]).toBe(1000);
    expect(c.blowX[i]).toBeCloseTo(-1, 6);
  });

  it("witnesses: those who see it (no wall between) or hear it; the quickest one's call", () => {
    const v = crossroads(), open = () => false, walled = () => true;
    const seen = v.witness([0, 0, 0], 40, 0, open);
    expect(seen).toBeGreaterThanOrEqual(5);
    expect(seen).toBeLessThanOrEqual(15);
    expect(v.witness([0, 0, 0], 40, 0, walled)).toBe(-1);  // all behind walls
    expect(v.witness([0, 0, 0], 40, 40, walled)).toBeGreaterThan(0);  // but a gunshot's heard through them
    expect(v.witness([5000, 0, 0], 40, 40, open)).toBe(-1);  // no one there
  });

  it("hailing: the nearest one far enough off stops and waits, then walks on", () => {
    const v = crossroads(), at = new Float64Array(3), i = v.hail([0, 0, 0], 0, 1000, 5);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(v.anyWaiting).toBe(true);
    expect(v.at(i, at)).toBe(true);
    expect(v.waiting([at[0]!, at[1]!, at[2]!], 0.5)).toBe(i);
    const s = v.people.c.s[i]!;
    step(v, 2);
    expect(v.people.c.s[i]).toBe(s);  // stood still
    v.release(i);
    step(v, 1);
    expect([v.anyWaiting, v.people.c.s[i]! > s]).toEqual([false, true]);
    expect(v.hail([5000, 0, 0], 0, 25, 5)).toBe(-1);  // no one there
  });
});
