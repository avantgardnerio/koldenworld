import { describe, expect, it } from "vitest";
import { sunAt } from "../src/index.ts";

const DENVER = { lat: 39.74, lon: -104.99 };
const at = (iso: string, { lat, lon } = DENVER) => sunAt(new Date(iso), lat, lon);

describe("sunAt", () => {
  it("is where the real sun is by day", () => {
    // Denver, the June solstice near solar noon (19:00 UTC): ~73.6° up, due south.
    const s = at("2026-06-21T19:00:00Z");
    expect(s.elevation).toBeGreaterThan(72);
    expect(s.elevation).toBeLessThan(75);
    expect(Math.abs(s.direction[0])).toBeLessThan(0.05);  // hardly east or west
    expect(s.direction[1]).toBeLessThan(0);                // south
    expect(s.strength).toBe(1);
    // Mid-morning: in the east, partway up.
    expect(at("2026-06-21T15:00:00Z").direction[0]).toBeGreaterThan(0.5);
  });

  it("sets: under the horizon at night, with no direct light; strong down to the horizon", () => {
    // Real midnight (07:00 UTC is about 00:00 local solar time in Denver): well under the northern horizon.
    const midnight = at("2026-06-21T07:00:00Z");
    expect(midnight.elevation).toBeLessThan(-20);
    expect(midnight.direction[1]).toBeGreaterThan(0);
    expect(midnight.strength).toBe(0);
    expect(Math.hypot(...midnight.direction)).toBeCloseTo(1, 6);
    // Just after sunrise: low in the east, golden but strong.
    const after = at("2026-06-21T11:40:00Z");
    expect(after.direction[0]).toBeGreaterThan(0);
    expect(after.elevation).toBeGreaterThan(0);
    expect(after.elevation).toBeLessThan(5);
    expect(after.strength).toBeGreaterThanOrEqual(0.7);
  });

  it("stays up through polar day and down through polar night", () => {
    const tromso = { lat: 69.65, lon: 18.96 };
    expect(at("2026-06-21T23:00:00Z", tromso).elevation).toBeGreaterThan(0);  // the midnight sun
    expect(at("2026-12-21T10:45:00Z", tromso).elevation).toBeLessThan(0);    // noon, but the polar night
  });
});
