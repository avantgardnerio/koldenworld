// A figure broken apart by a blow (a sign, a bullet, a car): each of its
// parts (PART) flies off, lands and slides to rest, worked out afresh at any
// time since the blow from what the blow was (its energy, its direction) and
// a seed; nothing is stepped, nothing per part is kept. Pure.
//
// The parts share the blow's energy: launched at v = √(2 · E · SCATTER.share
// / SCATTER.mass) (at most SCATTER.most), each along the blow, turned and
// scaled a little by its own draw of the seed, with a hop up besides (so even
// a tap breaks them). Flight is ballistic until the part comes down to its
// resting height (as it lies), then it slides at SCATTER.bounce of its speed,
// slowed by friction, to a stop. It tumbles about a level axis of its own,
// and comes to rest lying flat: its turn eases, as it slides, to the nearest
// odd quarter turn ahead.
//
// In the figure's frame: x to its right, y ahead, z up, from the ground at
// its feet; a part's place is where its middle (as the figure stands) has
// gone, its turn is about that middle.

import { rng } from "./vehicles.ts";

/** s at least a part takes, once down, to settle flat. */
const SETTLE = 0.3;

export const SCATTER = {
  mass: 75,       // kg: the whole figure
  share: 0.7,     // of the blow's energy going into the parts' flight
  most: 25,       // m/s at most
  hop: 1.2,       // m/s up besides
  spread: 0.7,    // radians either side of the blow
  bounce: 0.5,    // of its speed kept, landing
  friction: 0.6,  // of g, sliding
  gravity: 9.81,
  rest: 0.07,     // m: a part's middle above the ground, lying
};

/**
 * Part `part` of a figure broken `t` s ago by a blow of `energy` J along (bx, by) (unit, the figure's frame), the
 * part's middle at `mid` as it stood: where its middle is (out[0..2]) and its turn (out[3..11], a 3×3, column-major).
 */
export function scatterPart(part: number, mid: ArrayLike<number>, seed: number, energy: number, bx: number, by: number, t: number, out: Float64Array): void {
  const C = SCATTER, g = C.gravity, r = rng((seed ^ Math.imul(part + 1, 0x9e3779b9)) >>> 0);
  const v0 = Math.min(C.most, Math.sqrt((2 * energy * C.share) / C.mass));
  // Its launch: along the blow, turned and scaled by its draw; up, besides the hop.
  const turn = (2 * r() - 1) * C.spread, k = 0.6 + 0.8 * r(), [c, s] = [Math.cos(turn), Math.sin(turn)];
  const [vx, vy, vz] = [(bx * c - by * s) * v0 * k, (bx * s + by * c) * v0 * k, C.hop + v0 * (0.2 + 0.5 * r())];
  const h0 = Math.max(mid[2]!, C.rest), down = (vz + Math.sqrt(vz * vz + 2 * g * (h0 - C.rest))) / g;
  // Its tumble: about a level axis, faster the harder the blow; it lands turned, and settles to lying flat.
  const azimuth = 2 * Math.PI * r(), spin = (3 + 6 * r()) * (0.5 + v0 / 5);
  const landed = spin * down, flat = (Math.ceil(landed / Math.PI - 0.5) + 0.5) * Math.PI;
  // The slide: its speed, friction's slowing, when it stops; the settling to flat takes as long (at least SETTLE s).
  const slide = Math.hypot(vx, vy) * C.bounce, a = C.friction * g, stop = slide / a, settle = Math.max(SETTLE, stop);
  let [x, y, z, angle] = [mid[0]!, mid[1]!, h0, 0];
  if (t < down) {
    [x, y, z, angle] = [x + vx * t, y + vy * t, h0 + vz * t - (g * t * t) / 2, spin * t];
  } else {
    // Down, then sliding along the way it was going, to a stop.
    const u = Math.min(t - down, stop), hv = Math.hypot(vx, vy) || 1, along = slide * u - (a * u * u) / 2;
    const ease = Math.min(1, (t - down) / settle), e = ease * ease * (3 - 2 * ease);
    [x, y, z, angle] = [x + vx * down + (vx / hv) * along, y + vy * down + (vy / hv) * along, C.rest, landed + (flat - landed) * e];
  }
  out[0] = x;
  out[1] = y;
  out[2] = z;
  // The turn about the axis (cos azimuth, sin azimuth, 0): Rodrigues.
  const [ax, ay] = [Math.cos(azimuth), Math.sin(azimuth)], [ca, sa] = [Math.cos(angle), Math.sin(angle)], va = 1 - ca;
  out.set([
    ca + ax * ax * va, ax * ay * va, -ay * sa,
    ax * ay * va, ca + ay * ay * va, ax * sa,
    ay * sa, -ax * sa, ca,
  ], 3);
}

