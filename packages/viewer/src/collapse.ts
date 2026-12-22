// A collapse (docs/collapse.md): ?collapse=<scenario>&since=<how long ago> puts the game that long (game time: 90m,
// 6h, 2d, 3w) after day 0, when it broke, and the clock runs on from there; &in=<how long> instead, day 0 is that far
// ahead (90m: a minute and a half of play in the world as it is, then it breaks). Grid down: everything on the mains goes
// dark (street lamps, windows, shops, the city's skyglow, aviation lights); what runs on its own power (a car's
// headlights) doesn't. No ?collapse: the world as it is.

/** The scenarios there are. */
export const SCENARIOS = ["grid"] as const;
export type Scenario = (typeof SCENARIOS)[number];

const UNIT_MS: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };

export interface Collapse {
  scenario: Scenario;
  /** Day 0: when it broke, game time (ms since 1970, as the game's clock). */
  start: number;
}

/** The collapse the URL asks for, `now` being the game's clock at load (ms); undefined: none. */
export function collapseFrom(params: URLSearchParams, now: number): Collapse | undefined {
  const scenario = SCENARIOS.find((s) => s === params.get("collapse"));
  if (!scenario) return undefined;
  const ahead = params.get("in");
  return { scenario, start: ahead !== null ? now + sinceMs(ahead) : now - sinceMs(params.get("since") ?? "0h") };
}

/**
 * The phone's emergency alert when the grid goes down (a Wireless Emergency Alert; from no agency in particular), real
 * ms after it does (the towers still up on their batteries); none if the game starts more than `within` game ms after.
 */
export const OUTAGE_ALERT = {
  title: "Emergency Alert",
  text: "Widespread power outage in your area. Restoration time unknown. Conserve water and phone battery. "
    + "Avoid travel. Check on neighbors.",
  delay: 4000,
  within: 3_600_000,
};

/** "90m", "6h", "2d", "3w" (or plain hours) → ms; nonsense: 0. */
export function sinceMs(s: string): number {
  const m = /^\s*(\d+(?:\.\d+)?)\s*([mhdw]?)\s*$/.exec(s);
  return m ? Number(m[1]) * UNIT_MS[m[2] || "h"]! : 0;
}

/** Whether the mains are on at game time `time` (ms). */
export function gridOn(c: Collapse | undefined, time: number): boolean {
  return !c || time < c.start;
}

/** Whole days since day 0 at game time `time` (ms): 0 on the day it broke; negative before. */
export function dayOf(c: Collapse, time: number): number {
  return Math.floor((time - c.start) / UNIT_MS.d!);
}
