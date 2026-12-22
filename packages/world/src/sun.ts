// The sun, where it really is: up by day, below the horizon at night. Direct sunlight stays strong down to the horizon
// (golden hour, coloured by the viewer) and is gone once the sun is under it; the viewer's light.ts takes it from
// there through twilight into night.
//
// The position is NOAA's general solar position (declination and equation of time from the fractional year; about
// 0.1°, plenty for lighting).

/** Degrees of elevation over which direct sunlight comes up to full from SUN_FLOOR at the horizon. */
export const SUN_FADE_DEG = 10;
/** Direct sunlight's strength at the horizon: golden hour, not dusk. */
export const SUN_FLOOR = 0.7;

const DEG = Math.PI / 180;

export interface SunState {
  /** Unit vector toward the sun in the local east-north-up frame (its up negative at night). */
  direction: [east: number, north: number, up: number];
  /** Degrees above the horizon (negative below it). */
  elevation: number;
  /** SUN_FLOOR at the horizon to 1 from SUN_FADE_DEG up: how much direct light there is (none below the horizon). */
  strength: number;
}

/** The sun over (lat, lon) at `time`. */
export function sunAt(time: Date, lat: number, lon: number): SunState {
  const { declination, hourAngle } = solarAngles(time, lon);
  const direction = sunDirection(lat * DEG, declination, hourAngle);
  const elevation = Math.asin(Math.max(-1, Math.min(1, direction[2]))) / DEG;
  return {
    direction,
    elevation,
    strength: elevation < 0 ? 0 : SUN_FLOOR + (1 - SUN_FLOOR) * Math.min(1, elevation / SUN_FADE_DEG),
  };
}

/** The real sun's declination and hour angle (radians, hour angle −π..π, positive west of the meridian). */
export function solarAngles(time: Date, lon: number): { declination: number; hourAngle: number } {
  const start = Date.UTC(time.getUTCFullYear(), 0, 1);
  const days = (time.getTime() - start) / 86_400_000;  // since the year began, fractional
  const leap = new Date(Date.UTC(time.getUTCFullYear(), 1, 29)).getUTCMonth() === 1;
  const g = (2 * Math.PI / (leap ? 366 : 365)) * days;  // fractional year
  const eqTime = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g)
    - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));  // minutes
  const declination = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g)
    + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const utcMinutes = time.getUTCHours() * 60 + time.getUTCMinutes() + time.getUTCSeconds() / 60
    + time.getUTCMilliseconds() / 60_000;
  const solarMinutes = utcMinutes + eqTime + 4 * lon;  // true solar time
  const hourAngle = ((((solarMinutes / 4 - 180) % 360) + 540) % 360 - 180) * DEG;
  return { declination, hourAngle };
}

/** The unit vector toward a body at declination `decl` and hour angle `h`, seen from latitude `phi` (radians), ENU. */
function sunDirection(phi: number, decl: number, h: number): [number, number, number] {
  const up = Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(h);
  const east = -Math.cos(decl) * Math.sin(h);
  const north = Math.cos(phi) * Math.sin(decl) - Math.sin(phi) * Math.cos(decl) * Math.cos(h);
  return [east, north, up];
}
