// The first errand of day 0 (memory day0-prepper-slice): top off the truck while the pumps still run. A gas station
// (OSM amenity=fuel) works with the grid up; down, only those with a generator (GENERATOR: one in five, by its OSM id,
// the same every time), cash only, a line growing as people catch on (queueMinutes), and dry once its tanks are
// (no deliveries: DRY_HOURS).

/** One station in GENERATOR has one; a gallon's price ($); litres a gallon. */
const GENERATOR = 5, PER_GALLON = 3.2, LITRES = 3.785;
/** Hours after day 0 a station with a generator runs dry, at the earliest; and as much again, at the latest. */
const DRY_HOURS = 30;
/**
 * The line's wait (game minutes) by hours since day 0: none at first (it'll be back on soon), building through the
 * evening as people catch on, long on day 1 (after Sandy, hours; we keep it playable).
 */
const QUEUE: [hours: number, minutes: number][] = [[0, 0], [2, 0], [6, 20], [12, 35], [24, 75]];

/** 0..1, stable per OSM id. */
function hash(id: number): number {
  return ((Math.imul((id % 2 ** 31) ^ 0x9e3779b9, 0x85ebca6b) >>> 0) % 10_000) / 10_000;
}

/** What a station's pumps do now: work (with a line, minutes), or not ("dark": no power; "dry": out of gas). */
export function pumps(osmId: number, gridUp: boolean, hoursSince: number): { works: true; wait: number } | { works: false; why: "dark" | "dry" } {
  if (gridUp) return { works: true, wait: 0 };
  if (Math.floor(hash(osmId) * GENERATOR) !== 0) return { works: false, why: "dark" };
  if (hoursSince > DRY_HOURS * (1 + hash(osmId * 7 + 1))) return { works: false, why: "dry" };
  return { works: true, wait: queueMinutes(hoursSince) };
}

/** The line's wait (game minutes), hours after day 0 (QUEUE, between its points). */
export function queueMinutes(hours: number): number {
  for (let k = 1; k < QUEUE.length; k++) {
    const [h0, m0] = QUEUE[k - 1]!, [h1, m1] = QUEUE[k]!;
    if (hours <= h1) return m0 + ((m1 - m0) * Math.max(0, hours - h0)) / (h1 - h0);
  }
  return QUEUE[QUEUE.length - 1]![1];
}

/** Filling `litres` with `money` ($): how many it gets, and what it costs. */
export function fill(litres: number, money: number): { litres: number; cost: number } {
  const per = PER_GALLON / LITRES, got = Math.min(litres, money / per);
  return { litres: got, cost: Math.round(got * per * 100) / 100 };
}

export const GALLON = LITRES;
