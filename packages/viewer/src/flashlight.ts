// A flashlight: the prepper's Streamlight ProTac HL-X (the handheld, 88064), by its fact sheet: high 1,000 lumens
// (27,100 cd, 330 m) for 1.25 h, low 65 lumens (1,600 cd, 80 m) for 20 h, on two CR123As (its medium, 400 lumens for
// 3 h, and strobe left out). Its tail switch cycles off → high → low → off. The batteries run down in game time (at
// an hour of game a real minute, high lasts about 75 s); flat, it goes out. Each mode's beam, as a share of high's
// (lamplight.ts BEAMS: length and brightness at once; low's longer than its lumens alone, so it shows).

export const HL_X = {
  modes: [
    { name: "high", hours: 1.25, beam: 1 },
    { name: "low", hours: 20, beam: 0.3 },
  ],
} as const;

export interface Flashlight {
  has: boolean;
  mode: number;     // index into HL_X.modes; −1: off
  battery: number;  // 0..1: how much charge is left
}

export const createFlashlight = (): Flashlight => ({ has: false, mode: -1, battery: 1 });

/** Its tail switch: off → high → low → off (with no charge, it stays off). */
export function click(f: Flashlight): void {
  if (!f.has) return;
  f.mode = f.battery <= 0 ? -1 : f.mode + 1 >= HL_X.modes.length ? -1 : f.mode + 1;
}

/** Runs it `hours` (game time); whether it just went flat (and so out). */
export function drain(f: Flashlight, hours: number): boolean {
  if (f.mode < 0) return false;
  f.battery = Math.max(0, f.battery - hours / HL_X.modes[f.mode]!.hours);
  if (f.battery > 0) return false;
  f.mode = -1;
  return true;
}

/** Its beam now, as a share of high's; 0 off. */
export const beamOf = (f: Flashlight): number => (f.mode < 0 ? 0 : HL_X.modes[f.mode]!.beam);
