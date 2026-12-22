// The moon, where it really is and how much of it is lit. Its ecliptic longitude and latitude are the Astronomical
// Almanac's low-precision series (about 0.3°), less the parallax of seeing it from the Earth's surface (up to about
// 1°, so it rises where it should); the phase from its angle from the sun (whose longitude is the Almanac's too).

const DEG = Math.PI / 180;
/** Julian day of the Unix epoch, and of J2000.0. */
const JD_UNIX = 2440587.5, J2000 = 2451545.0;

export interface MoonState {
  /** Unit vector toward the moon in the local east-north-up frame (its up negative while it's down). */
  direction: [east: number, north: number, up: number];
  /** Degrees above the horizon (negative below it). */
  elevation: number;
  /** How much of its disc is lit, 0 (new) to 1 (full). */
  lit: number;
  /** Whether it's waxing (new to full: lit on the side toward the sun, which has just set, in the west). */
  waxing: boolean;
}

/** The moon over (lat, lon) at `time`. */
export function moonAt(time: Date, lat: number, lon: number): MoonState {
  const d = time.getTime() / 86_400_000 + JD_UNIX - J2000;  // days since J2000.0
  const t = d / 36525;                                       // Julian centuries
  const s = (a: number, b: number) => Math.sin((a + b * t) * DEG);
  const lambda = (218.32 + 481267.881 * t + 6.29 * s(135.0, 477198.87) - 1.27 * s(259.3, -413335.36)
    + 0.66 * s(235.7, 890534.22) + 0.21 * s(269.9, 954397.74) - 0.19 * s(357.5, 35999.05)
    - 0.11 * s(186.5, 966404.03)) * DEG;
  const beta = (5.13 * s(93.3, 483202.02) + 0.28 * s(228.2, 960400.89) - 0.28 * s(318.3, 6003.15)
    - 0.17 * s(217.6, -407332.21)) * DEG;
  const parallax = (0.9508 + 0.0518 * Math.cos((135.0 + 477198.87 * t) * DEG)) * DEG;
  // Ecliptic to equatorial, then the hour angle from sidereal time.
  const eps = (23.439 - 0.013 * t) * DEG;
  const x = Math.cos(beta) * Math.cos(lambda);
  const y = Math.cos(eps) * Math.cos(beta) * Math.sin(lambda) - Math.sin(eps) * Math.sin(beta);
  const z = Math.sin(eps) * Math.cos(beta) * Math.sin(lambda) + Math.cos(eps) * Math.sin(beta);
  const ra = Math.atan2(y, x), decl = Math.asin(z);
  const sidereal = (280.46061837 + 360.98564736629 * d + lon) * DEG;
  const h = sidereal - ra, phi = lat * DEG;
  const up0 = Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(h);
  const east = -Math.cos(decl) * Math.sin(h);
  const north = Math.cos(phi) * Math.sin(decl) - Math.sin(phi) * Math.cos(decl) * Math.cos(h);
  // From the surface it sits lower than from the Earth's center, by the parallax times the cosine of its height.
  const alt = Math.asin(Math.max(-1, Math.min(1, up0))) - parallax * Math.sqrt(Math.max(0, 1 - up0 * up0));
  const across = Math.hypot(east, north) || 1, flat = Math.cos(alt);
  const direction: [number, number, number] = [east / across * flat, north / across * flat, Math.sin(alt)];
  // The sun's ecliptic longitude; the moon's elongation from it gives the lit fraction.
  const g = (357.528 + 0.9856003 * d) * DEG;
  const sunLambda = (280.46 + 0.9856474 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * DEG;
  const cosElong = Math.cos(beta) * Math.cos(lambda - sunLambda);
  const ahead = (((lambda - sunLambda) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  return { direction, elevation: alt / DEG, lit: (1 - cosElong) / 2, waxing: ahead < Math.PI };
}
