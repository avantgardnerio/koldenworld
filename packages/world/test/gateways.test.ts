import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GATEWAY, gatewayAround, gatewaysFromArrow, greatCircle } from "../src/index.ts";

// The table as cellgen wrote it (`cellgen gateways`), if it's been fetched here (scratch: not in the repo).
const file = process.env.GATEWAYS_ARROW;

describe("gateways", () => {
  it("measures the globe: a degree of latitude is about 111 km", () => {
    expect(greatCircle(0, 0, 1, 0)).toBeCloseTo(111_195, -2);
    expect(greatCircle(-33.9, 179.9, -33.9, -179.9)).toBeLessThan(20_000);  // across the date line
  });

  it.skipIf(!file)("reads cellgen's table, and finds a way in around Cape Town", () => {
    const g = gatewaysFromArrow(new Uint8Array(readFileSync(file!)));
    expect(g.count).toBeGreaterThan(40_000);
    const at = [-33.92, 18.42] as const;
    const port = gatewayAround(g, ...at, 0, 20_000, [GATEWAY.port], 0);
    expect(g.name[port]).toMatch(/^Port of /);
    expect(g.country[port]).toBe("ZA");
    const strip = gatewayAround(g, ...at, 5_000, 80_000, [GATEWAY.small], 0.5);
    expect(greatCircle(...at, g.lat[strip]!, g.lon[strip]!)).toBeLessThan(80_000);
    expect(gatewayAround(g, 0, -140, 0, 50_000, [GATEWAY.small], 0)).toBe(-1);  // mid-Pacific
  });
});
