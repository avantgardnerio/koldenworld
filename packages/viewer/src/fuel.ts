// Fuel: each car's tank and what it burns, by its body (sim's specs): a full-size pickup or SUV about 26 US gal
// (98 L) at 18 mpg (13 L/100 km); anything smaller about 16 gal (60 L) at 29 mpg (8 L/100 km). Burned by the distance
// driven, and a little idling (IDLE); empty, the engine stops (drive.ts gives no throttle).

import { PICKUP_TRUCK, RANGE_ROVER, SUBURBAN, SUV, TAHOE, type CarSpec } from "@game/sim";

/** Litres an hour, idling. */
const IDLE = 0.8;
/** Big ones: a pickup, the full-size SUVs. */
const BIG = new Set<CarSpec>([PICKUP_TRUCK, SUV, TAHOE, SUBURBAN, RANGE_ROVER]);

/** A car's tank (L) and what it burns (L per 100 km). */
export function tankOf(spec: CarSpec): { tank: number; per100: number } {
  return BIG.has(spec) ? { tank: 98, per100: 13 } : { tank: 60, per100: 8 };
}

/** The fuel left (L) after `metres` driven over `seconds` with the engine running. */
export function burn(spec: CarSpec, fuel: number, metres: number, seconds: number): number {
  const { per100 } = tankOf(spec);
  return Math.max(0, fuel - (metres / 100_000) * per100 - (seconds / 3600) * IDLE);
}
