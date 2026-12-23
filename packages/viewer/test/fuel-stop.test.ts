import { describe, expect, it } from "vitest";
import { fill, pumps, queueMinutes } from "../src/fuel-stop.ts";

describe("fuel stop", () => {
  it("every station pumps with the grid up; down, only those with a generator", () => {
    expect(pumps(123, false, true, 50)).toEqual({ works: true, wait: 0 });
    expect(pumps(123, false, false, 1)).toEqual({ works: false, why: "dark" });
    expect(pumps(123, true, false, 1).works).toBe(true);
  });

  it("has no line at first, then one that grows as people catch on; runs dry by day 3", () => {
    expect(queueMinutes(1)).toBe(0);
    expect(queueMinutes(4)).toBeCloseTo(10, 6);
    expect(queueMinutes(24)).toBe(75);
    expect(queueMinutes(40)).toBe(75);
    expect(pumps(7, true, false, 61)).toEqual({ works: false, why: "dry" });
  });

  it("fills what's wanted, or what the money buys", () => {
    expect(fill(37.85, 100)).toEqual({ litres: 37.85, cost: 32 });  // 10 gal at $3.20
    expect(fill(37.85, 16).litres).toBeCloseTo(18.925, 3);           // half that, $16 of it
  });
});
