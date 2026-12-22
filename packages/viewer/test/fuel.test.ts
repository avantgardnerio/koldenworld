import { describe, expect, it } from "vitest";
import { PICKUP_TRUCK, SEDAN } from "@game/sim";
import { burn, tankOf } from "../src/fuel.ts";

describe("fuel", () => {
  it("a pickup's 98 L tank at 13 L/100 km; a sedan's 60 at 8", () => {
    expect(tankOf(PICKUP_TRUCK)).toEqual({ tank: 98, per100: 13 });
    expect(tankOf(SEDAN)).toEqual({ tank: 60, per100: 8 });
  });

  it("burns by the distance, a little idling, never below empty", () => {
    expect(burn(PICKUP_TRUCK, 49, 100_000, 0)).toBeCloseTo(36, 6);  // 100 km
    expect(burn(SEDAN, 10, 0, 3600)).toBeCloseTo(9.2, 6);            // an hour idling
    expect(burn(SEDAN, 1, 100_000, 0)).toBe(0);
  });
});
