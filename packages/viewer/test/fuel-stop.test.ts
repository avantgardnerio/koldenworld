import { describe, expect, it } from "vitest";
import { fill, pumps, queueMinutes } from "../src/fuel-stop.ts";

describe("fuel stop", () => {
  it("every station pumps with the grid up; down, about one in five (the same ones every time), the rest dark", () => {
    expect(pumps(123, true, 50)).toEqual({ works: true, wait: 0 });
    let working = 0;
    for (let id = 1; id <= 2000; id++) if (pumps(id, false, 1).works) working++;
    expect(working / 2000).toBeGreaterThan(0.15);
    expect(working / 2000).toBeLessThan(0.25);
    for (let id = 1; id <= 50; id++) expect(pumps(id, false, 1).works).toBe(pumps(id, false, 1).works);
  });

  it("has no line at first, then one that grows as people catch on; runs dry by day 3", () => {
    expect(queueMinutes(1)).toBe(0);
    expect(queueMinutes(4)).toBeCloseTo(10, 6);
    expect(queueMinutes(24)).toBe(75);
    expect(queueMinutes(40)).toBe(75);
    const id = [...Array(500).keys()].find((k) => pumps(k, false, 1).works)!;
    expect(pumps(id, false, 61)).toEqual({ works: false, why: "dry" });
  });

  it("fills what's wanted, or what the money buys", () => {
    expect(fill(37.85, 100)).toEqual({ litres: 37.85, cost: 32 });  // 10 gal at $3.20
    expect(fill(37.85, 16).litres).toBeCloseTo(18.925, 3);           // half that, $16 of it
  });
});
