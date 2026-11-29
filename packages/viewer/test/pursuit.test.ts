import { describe, expect, it } from "vitest";
import { buildRoadGraph, enuFrame, enuProjection, enuUnprojection, type RoadWayInput } from "@game/world";
import { ahead, BUST, FIRE, Pursuit } from "../src/pursuit.ts";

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

  it("a threat, its officer stands their ground, pistol up, and doesn't come for them", () => {
    const p = new Pursuit(flat), me: [number, number, number] = [0, 2, 0];
    p.add(frame, [-60, 0, 0], 1, 0, 0, 0);
    let busted = false;
    for (let t = 0; t < 30; t += 1 / 30) busted ||= p.step(1 / 30, frame, me, me, false, 0, true, [{ roads: g, model: identity }], new Float64Array(0), 0).busted;
    let aiming = 0, near = Infinity;
    p.officers(frame, (pos, _fwd, a) => {
      if (a) aiming++;
      near = Math.hypot(pos[0] - me[0], pos[1] - me[1]);
    });
    expect([busted, aiming]).toEqual([false, 1]);
    expect(near).toBeGreaterThan(BUST.foot);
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
      const p = new Pursuit(flat), me: [number, number, number] = [0, 2, 0];
      p.add(frame, [-gap, 0, 0], 1, 0, 0, 0);
      let fired = 0, hit = 0;
      for (let t = 0; t < 600; t += 0.2) {
        // Held where it is: only seeing and shooting (steps finer than its quickest gap between shots).
        p.step(0.2, frame, me, me, false, 0, true, [], new Float64Array(0), 0);
        p.table.c.x[0] = -gap;
        p.table.c.vx[0] = 0;
        p.shoot(0.2, frame, me, gunfight, (_from, h) => { fired++; if (h) hit++; });
      }
      return { fired, hit };
    };
    // Field odds: about 30% a shot, fewer far off or in a gunfight; none out of range.
    // (Its officer gets out within 25 m: the far case is past 20 m, where they hit less.)
    const mid = shots(8), far = shots(24), fight = shots(8, true), out = shots(FIRE.range + 10);
    expect(mid.fired).toBeGreaterThan(400);
    expect(far.fired).toBeGreaterThan(400);
    expect(mid.hit / mid.fired).toBeGreaterThan(0.15);
    expect(mid.hit / mid.fired).toBeLessThan(0.45);
    expect(far.hit / far.fired).toBeLessThan(mid.hit / mid.fired);
    expect(fight.hit / fight.fired).toBeLessThan(mid.hit / mid.fired);
    expect(out.fired).toBe(0);
  });
});
