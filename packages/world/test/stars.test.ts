import { describe, expect, it } from "vitest";
import { brightStars, siderealAngle } from "../src/index.ts";

const DENVER = { lat: 39.74, lon: -104.99 }, DEG = Math.PI / 180;

/** A star's height (degrees) over Denver at `iso`. */
function elevation(ra: number, dec: number, iso: string): number {
  const h = siderealAngle(new Date(iso), DENVER.lon) - ra, phi = DENVER.lat * DEG;
  return Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(h)) / DEG;
}

describe("stars", () => {
  const stars = brightStars();

  it("unpack the catalog, brightest first: Sirius", () => {
    expect(stars.count).toBeGreaterThan(1500);
    expect(stars.mag[0]).toBeCloseTo(-1.46, 2);
    expect(stars.ra[0]! / DEG).toBeCloseTo(101.29, 1);
    expect(stars.dec[0]! / DEG).toBeCloseTo(-16.72, 1);
    expect(stars.mag[stars.count - 1]).toBeLessThanOrEqual(5);
  });

  it("turn with the sidereal day, keeping the seasons whatever the year", () => {
    const polaris = [...stars.dec].findIndex((d) => d / DEG > 89);
    // Polaris, 0.74° off the pole: always about as high as the latitude.
    for (const hour of [0, 6, 12, 18]) {
      expect(Math.abs(elevation(stars.ra[polaris]!, stars.dec[polaris]!, `2025-07-01T${String(hour).padStart(2, "0")}:00:00Z`) - DENVER.lat)).toBeLessThan(1);
    }
    // Betelgeuse (5h55m, +7.4°): high in the south on a January evening, below the horizon on a July one, in any year.
    const ra = 88.79 * DEG, dec = 7.41 * DEG;
    for (const year of [2025, 2700, 5361]) {
      expect(elevation(ra, dec, `${year}-01-16T04:00:00Z`)).toBeGreaterThan(50);
      expect(elevation(ra, dec, `${year}-07-16T04:00:00Z`)).toBeLessThan(0);
    }
  });
});
