import { describe, expect, it } from "vitest";
import type { Buildings, Doors } from "@game/world";
import { AT, IN_SAFE, stageSupplies, SUPPLIES } from "../src/supplies.ts";

// A 10 × 12 m house, its front door on its south wall (running east), near its east corner.
const house = {
  count: 1, ringStart: new Int32Array([0, 1]), pointStart: new Int32Array([0, 4]),
  points: new Float32Array([0, 0, 10, 0, 10, 12, 0, 12]),
} as unknown as Buildings;
const door = (x: number) => ({
  count: 1, poi: new Int32Array([-1]), building: new Int32Array([0]), x: new Float32Array([x]), y: new Float32Array([0]),
  z: new Float32Array([2]), ux: new Float32Array([1]), uy: new Float32Array([0]),
}) as unknown as Doors;

describe("stageSupplies", () => {
  it("stages them in rows just in from the door; the guns and armor locked in the safe; the tub near the back", () => {
    const s = stageSupplies(door(5), 0, house);
    expect([...s.at]).toEqual(SUPPLIES.map((k) => (IN_SAFE.includes(k) ? AT.safe : AT.house)));
    for (let i = 0; i < SUPPLIES.length; i++) {
      if (IN_SAFE.includes(SUPPLIES[i]!)) continue;
      expect(s.y[i]).toBeGreaterThan(1);
      expect(s.y[i]).toBeLessThan(4);
      expect(s.z[i]).toBe(2);
    }
    expect(s.tub[1]).toBeCloseTo(12 - 1.2, 5);
  });

  it("with the door in a corner: the tub shifted to fit, the safe beside it, everything inside, nothing overlapping", () => {
    const s = stageSupplies(door(9.5), 0, house);
    expect(s.tub[0]).toBeLessThanOrEqual(10 - 0.85);         // its length clear of the east wall
    expect(Math.abs(s.safe[0] - s.tub[0])).toBeCloseTo(1.6, 5);  // beside it, on the side with room
    const spots = [...SUPPLIES.map((_, i) => [s.x[i]!, s.y[i]!]), [s.tub[0], s.tub[1]], [s.safe[0], s.safe[1]]];
    for (const [x, y] of spots) {
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(10);
      expect(y).toBeGreaterThan(0);
      expect(y).toBeLessThan(12);
    }
    for (let i = 0; i < SUPPLIES.length; i++) {
      for (let j = i + 1; j < SUPPLIES.length; j++) expect(Math.hypot(s.x[i]! - s.x[j]!, s.y[i]! - s.y[j]!)).toBeGreaterThanOrEqual(0.3);
    }
  });
});
