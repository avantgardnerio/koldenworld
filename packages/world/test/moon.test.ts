import { describe, expect, it } from "vitest";
import { moonAt } from "../src/index.ts";

const DENVER = { lat: 39.74, lon: -104.99 };
const at = (iso: string) => moonAt(new Date(iso), DENVER.lat, DENVER.lon);

describe("moonAt", () => {
  it("is lit by its phase: full, new, the first quarter waxing, the last waning", () => {
    expect(at("2024-12-15T09:02:00Z").lit).toBeGreaterThan(0.99);  // full
    expect(at("2024-12-30T22:27:00Z").lit).toBeLessThan(0.01);    // new
    const first = at("2024-12-08T15:27:00Z"), last = at("2024-12-22T22:18:00Z");
    expect(first.lit).toBeCloseTo(0.5, 1);
    expect(first.waxing).toBe(true);
    expect(last.lit).toBeCloseTo(0.5, 1);
    expect(last.waxing).toBe(false);
  });

  it("is where it really is: December's full moon high in the south at midnight, down at noon", () => {
    const midnight = at("2024-12-15T07:00:00Z");  // about local solar midnight in Denver
    expect(midnight.elevation).toBeGreaterThan(65);
    expect(midnight.direction[1]).toBeLessThan(0);
    expect(Math.hypot(...midnight.direction)).toBeCloseTo(1, 6);
    // At its lowest: about −(90° − 39.7°) + 25° (its declination) ≈ −25°.
    expect(at("2024-12-15T19:00:00Z").elevation).toBeLessThan(-15);
  });
});
