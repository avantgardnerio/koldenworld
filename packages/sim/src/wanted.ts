// How wanted the player is: stars, 0 to 5. Pure.
//
// A crime counts only once it's reported: a witness calls 911 (report, with
// the call's delay), or the police see it themselves (no delay). When a
// report gets through, the stars rise to the crime's (CRIMES), or higher for
// a run of victims: VICTIMS.four or more within VICTIMS.window s make it four
// stars, VICTIMS.five five. Stars only climb, until they cool off: out of
// the police's sight for COOL[stars] s, they drop a star (and the clock starts
// again for the one below); seen, the clock stops and starts over.

/** Each crime's stars. */
export const CRIMES = {
  gunCall: 1,       // seen in public with a gun out, or armor on: a "man with a gun" call
  vandalism: 1,     // a window smashed with no one in the car
  carjack: 2,       // a car taken with a sign
  gunfire: 2,       // a gun fired in public
  armedCarjack: 3,  // a car taken at gunpoint
  assault: 3,       // someone struck with a sign
  hitAndRun: 3,     // someone run over
  robbery: 4,       // a bank (or a store) held up at gunpoint
  shooting: 4,      // someone shot
  menacing: 4,      // a gun aimed at the police
  copAttack: 5,     // a police officer attacked
} as const;
export type Crime = keyof typeof CRIMES;

/** s out of sight that drops a star, by the stars there are (index 0 unused). */
export const COOL = [0, 30, 60, 90, 120, 180];
/** A run of victims: within `window` s, `four` of them make four stars, `five` five. */
export const VICTIMS = { window: 60, four: 2, five: 4 };

export interface Wanted {
  stars: number;
  cool: number;       // s out of the police's sight, these stars
  time: number;       // s since it started (for the run of victims)
  calls: number[];    // reports on their way: the stars each will bring, then s till it gets through, interleaved
  victims: number[];  // when each victim fell (time), within the window
}

export const createWanted = (): Wanted => ({ stars: 0, cool: 0, time: 0, calls: [], victims: [] });

/** A crime reported, getting through in `delay` s (0: the police saw it); `victim`: someone fell to it. */
export function report(w: Wanted, crime: Crime, delay: number, victim = false): void {
  let stars: number = CRIMES[crime];
  if (victim) {
    w.victims.push(w.time);
    const recent = w.victims.filter((t) => w.time - t <= VICTIMS.window).length;
    if (recent >= VICTIMS.five) stars = 5;
    else if (recent >= VICTIMS.four) stars = Math.max(stars, 4);
  }
  w.calls.push(stars, delay);
}

/** Advances it by dt: reports getting through; the stars cooling off, unless the police can see them (`seen`). */
export function stepWanted(w: Wanted, dt: number, seen: boolean): void {
  w.time += dt;
  w.victims = w.victims.filter((t) => w.time - t <= VICTIMS.window);
  for (let k = w.calls.length - 2; k >= 0; k -= 2) {
    w.calls[k + 1]! -= dt;
    if (w.calls[k + 1]! > 0) continue;
    if (w.calls[k]! > w.stars) [w.stars, w.cool] = [w.calls[k]!, 0];
    w.calls.splice(k, 2);
  }
  if (w.stars === 0) return;
  w.cool = seen ? 0 : w.cool + dt;
  if (w.cool >= COOL[w.stars]!) [w.stars, w.cool] = [w.stars - 1, 0];
}

/** Whether a 911 call is on its way. */
export const calling = (w: Wanted): boolean => w.calls.length > 0;
