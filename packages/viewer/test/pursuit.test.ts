import { describe, expect, it } from "vitest";
import { buildRoadGraph, enuFrame, enuProjection, enuUnprojection, type RoadWayInput } from "@game/world";
import { ahead, BUST, FIRE, Pursuit } from "../src/pursuit.ts";
import { emptyParts, PART_COUNT } from "../src/parts-layer.ts";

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
  it("drives along the street to someone on foot, pulls up, its officer gets out, walks up and busts them", () => {
    const p = new Pursuit(flat), me: [number, number, number] = [0, 2, 0];
    p.add(frame, [-150, 0, 0], 1, 0, 0, 0);
    let seen = false, busted = false, out = false, t = 0;
    for (; t < 40 && !busted; t += 1 / 30) {
      const r = p.step(1 / 30, frame, me, me, false, 0, false, [{ roads: g, model: identity }], new Float64Array(0), 0);
      seen ||= r.seen;
      busted = r.busted;
      out ||= p.table.c.out[0] === 1;
    }
    expect([seen, out, busted]).toEqual([true, true, true]);
    let near = Infinity;
    p.officers(frame, (pos) => (near = Math.hypot(pos[0] - me[0], pos[1] - me[1])));
    expect(near).toBeLessThan(BUST.foot);
    expect(t).toBeLessThan(30);
  });

  it("a threat on foot it sees, it drives straight at them, off the street, flat out, and runs them down", () => {
    // Them 30 m off the road (north of it): no street goes there.
    const p = new Pursuit(flat), me: [number, number, number] = [0, 30, 0];
    p.add(frame, [-80, 0, 0], 1, 0, 0, 0);
    let rammed = 0, t = 0;
    for (; t < 20 && rammed === 0; t += 1 / 30) rammed = p.step(1 / 30, frame, me, me, false, 0, true, [{ roads: g, model: identity }], new Float64Array(0), 0).rammed;
    expect(rammed).toBeGreaterThan(8);  // fast enough to kill
    expect(p.table.c.out[0]).toBe(0);   // never out of the car
  });

  it("a threat it can't stop, its officer already out stands their ground, pistol up, and doesn't come for them", () => {
    const p = new Pursuit(flat), me: [number, number, number] = [0, 2, 0];
    p.add(frame, [-60, 0, 0], 1, 0, 0, 0);
    for (let t = 0; t < 20; t += 1 / 30) p.step(1 / 30, frame, me, me, false, 0, false, [{ roads: g, model: identity }], new Float64Array(0), 0);
    expect(p.table.c.out[0]).toBe(1);  // out, coming for them; then they turn a threat
    let busted = false;
    for (let t = 0; t < 10; t += 1 / 30) busted ||= p.step(1 / 30, frame, [0, 2, 0], [0, 2, 0], false, 0, true, [{ roads: g, model: identity }], new Float64Array(0), 0).busted;
    let aiming = 0;
    p.officers(frame, (_pos, _fwd, a) => { if (a) aiming++; });
    expect([busted, aiming]).toEqual([false, 1]);
  });

  it("doesn't bust them while they're driving off", () => {
    const p = new Pursuit(flat), me: [number, number, number] = [0, 2, 0];
    p.add(frame, [-60, 0, 0], 1, 0, 0, 0);
    let busted = false;
    for (let t = 0; t < 20; t += 1 / 30) busted ||= p.step(1 / 30, frame, me, me, true, 10, false, [{ roads: g, model: identity }], new Float64Array(0), 0).busted;
    expect(busted).toBe(false);
  });

  it("its officer, out, shoots at a threat at police field odds: fewer far off or in a gunfight; none out of range", () => {
    const shots = (gap: number, gunfight = false) => {
      const p = new Pursuit(flat), me: [number, number, number] = [0, 2, 0], c = p.table.c;
      p.add(frame, [-gap, -4, 0], 1, 0, 0, 0);
      c.out[0] = 1;  // its officer out already, `gap` m off
      let fired = 0, hit = 0;
      for (let t = 0; t < 600; t += 0.2) {
        // Held where they are: only seeing and shooting (steps finer than their quickest gap between shots).
        [c.ox[0], c.oy[0], c.ovx[0], c.ovy[0]] = [-gap, 2, 0, 0];
        p.step(0.2, frame, me, me, false, 0, true, [], new Float64Array(0), 0);
        p.shoot(0.2, frame, me, gunfight, (_from, h) => { fired++; if (h) hit++; });
      }
      return { fired, hit };
    };
    // Field odds: about 30% a shot, fewer far off or in a gunfight; none out of range.
    const mid = shots(8), far = shots(FIRE.range - 2), fight = shots(8, true), out = shots(FIRE.range + 10);
    expect(mid.fired).toBeGreaterThan(400);
    expect(far.fired).toBeGreaterThan(400);
    expect(mid.hit / mid.fired).toBeGreaterThan(0.15);
    expect(mid.hit / mid.fired).toBeLessThan(0.45);
    expect(far.hit / far.fired).toBeLessThan(mid.hit / mid.fired);
    expect(fight.hit / fight.fired).toBeLessThan(mid.hit / mid.fired);
    expect(out.fired).toBe(0);
  });

  it("downs an officer a shot meets: in pieces, the unit no longer after them; called off, the downed stay", () => {
    const p = new Pursuit(flat), me: [number, number, number] = [0, 2, 0];
    p.add(frame, [-60, 0, 0], 1, 0, 0, 0);
    p.add(frame, [60, 0, 0], -1, 0, 0, 0);
    // Out of their cars, coming for them.
    for (let t = 0; t < 8; t += 1 / 30) p.step(1 / 30, frame, me, me, false, 0, false, [{ roads: g, model: identity }], new Float64Array(0), 0);
    let at: number[] = [];
    p.officers(frame, (pos, _f, _a, _p, _g, unit) => { if (unit === 0) at = [...pos]; });
    expect(at).toHaveLength(3);
    // From them, through the officer and on.
    const from: [number, number, number] = [me[0], me[1], 1.3], past: [number, number, number] = [2 * at[0]! - me[0], 2 * at[1]! - me[1], 1.3];
    expect(p.shotAt(frame, from, past, 500)).toBeCloseTo(0.5, 1);
    expect(p.count).toBe(1);
    expect(p.distances(frame, me)).toHaveLength(1);  // its siren off
    const parts = emptyParts();
    p.downedParts(frame, parts, new Float64Array(3 * PART_COUNT));
    expect(parts.count).toEqual(new Array(PART_COUNT).fill(1));
    p.clear();
    expect([p.count, p.table.count]).toEqual([0, 1]);
  });
});
