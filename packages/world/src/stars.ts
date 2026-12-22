// The bright stars (stars-data.ts: the Yale Bright Star Catalog to magnitude 5, J2000) and the sidereal time that
// turns them over a place. The game's clock runs far into the future (main.ts: the real clock ×60), where precession
// would have moved them; they're placed as on the same day of the year and time in 2000 instead, so the night sky
// keeps its seasons: Orion on winter evenings.

import { STAR_COUNT, STARS_BASE64 } from "./stars-data.ts";

const DEG = Math.PI / 180;

/** The stars, column by column: right ascension and declination (radians), V magnitude, B−V colour. */
export interface Stars {
  count: number;
  ra: Float32Array;
  dec: Float32Array;
  mag: Float32Array;
  bv: Float32Array;
}

/** The catalog, unpacked. */
export function brightStars(): Stars {
  const bytes = Uint8Array.from(atob(STARS_BASE64), (c) => c.charCodeAt(0));
  const v = new DataView(bytes.buffer);
  const s: Stars = {
    count: STAR_COUNT, ra: new Float32Array(STAR_COUNT), dec: new Float32Array(STAR_COUNT),
    mag: new Float32Array(STAR_COUNT), bv: new Float32Array(STAR_COUNT),
  };
  for (let i = 0; i < STAR_COUNT; i++) {
    s.ra[i] = (v.getInt16(i * 8, true) / 32768) * Math.PI;
    s.dec[i] = (v.getInt16(i * 8 + 2, true) / 32767) * (Math.PI / 2);
    s.mag[i] = v.getInt16(i * 8 + 4, true) / 1000;
    s.bv[i] = v.getInt16(i * 8 + 6, true) / 1000;
  }
  return s;
}

/** The local sidereal time over `lon` at `time` (radians, 0..2π), as on its day of the year and time in 2000. */
export function siderealAngle(time: Date, lon: number): number {
  const start = Date.UTC(time.getUTCFullYear(), 0, 1);
  const d = (time.getTime() - start) / 86_400_000 - 0.5;  // days since J2000.0, in 2000
  const deg = (280.46061837 + 360.98564736629 * d + lon) % 360;
  return (deg < 0 ? deg + 360 : deg) * DEG;
}
