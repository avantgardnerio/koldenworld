// A drivable car (arcade handling), stepped in a local flat frame (x east,
// y north, m). Pure: the world comes in as callbacks, the ground's height and
// the wall segments near a box, so the sim knows nothing of cells or frames.
//
// Handling: the velocity lives in the frame; each step splits it into the
// car's forward and sideways parts. Throttle, brake, drag, engine braking and
// the slope act on the forward part (brake, then reverse only once stopped
// for REVERSE_DELAY with the brake still held); grip damps the sideways part (less with the handbrake
// on, so the car slides). The heading turns at speed × tan(steer) / wheelbase
// (a bicycle model); steering is rate-limited, and limited more at speed.
//
// The ground: on it, the car sits on the heights under its four wheels
// (height, pitch, roll) and moves up and down with them. It leaves the ground
// where the ground falls away faster than the car can follow (its own
// vertical speed beats the ground's by more than LIFT: a crest at speed, a
// ramp, an edge; smaller changes, like the terrain's triangle edges, the
// suspension soaks up). In the air: gravity, drag and nothing else, so no
// throttle, brakes, grip or steering; it keeps its pitch. It lands where it
// meets the ground again, a hard landing scrubbing some speed.
//
// Walls: the car is a rectangle; against each wall segment
// near it, the separating axis test finds the shallowest way out; the car is
// pushed out along it, its velocity into the wall bounced back a little and
// along the wall scrubbed.

/** One car's state, in the local frame. */
export interface Vehicle {
  x: number;
  y: number;
  z: number;          // the ground under it, m
  heading: number;    // radians, counterclockwise from east (x)
  vx: number;         // m/s
  vy: number;
  steer: number;      // the front wheels' angle, radians (left positive)
  pitch: number;      // radians, nose up positive
  roll: number;       // radians, right side up positive
  stopped: number;    // s it has been stopped with the brake held (reverse after REVERSE_DELAY)
  vz: number;         // m/s, up positive
  air: number;        // s in the air (0: on the ground)
  spec: CarSpec;      // what kind of car
}

export interface DriveInput {
  throttle: number;   // −1 (brake, then reverse) .. 1
  steer: number;      // −1 (left) .. 1 (right)
  handbrake: boolean;
}

export interface VehicleWorld {
  /** The ground's height at a point, m. */
  height(x: number, y: number): number;
  /** Every wall segment (a building's edge) that may touch a box (x0, y0)–(x1, y1), and how high it reaches if known. */
  walls(x0: number, y0: number, x1: number, y1: number, visit: (ax: number, ay: number, bx: number, by: number, top?: number) => void): void;
}

/**
 * A kind of car: its size (m; the axles centered, the wheels at the corners of wheelbase × track) and how it drives.
 * Its body is drawn from the same numbers (world's carMesh).
 */
export interface CarSpec {
  length: number; width: number; height: number;
  wheelbase: number; track: number; wheelRadius: number; wheelWidth: number;
  accel: number; brake: number; reverseMax: number; maxSpeed: number;  // m/s², m/s
  drag: number; engineBrake: number; coastDrag: number;  // 1/m (air, ∝ v²); m/s² off the throttle: from 10 m/s up, and on top
  reverseDelay: number;                                  // s stopped, brake held, before backing up
  maxSteer: number; steerRate: number; steerFalloff: number;  // rad, rad/s, m/s: steering halves at this speed
  grip: number; slideGrip: number;                       // 1/s: how fast sideways speed dies
}

/** A mid-size sedan. */
export const SEDAN: CarSpec = {
  length: 4.8, width: 1.83, height: 1.45, wheelbase: 2.8, track: 1.58, wheelRadius: 0.33, wheelWidth: 0.22,
  accel: 5, brake: 12, reverseMax: 7, maxSpeed: 50,
  drag: 0.0012, engineBrake: 1.8, coastDrag: 0.3,
  reverseDelay: 0.3,
  maxSteer: 0.55, steerRate: 2.2, steerFalloff: 18,
  grip: 9, slideGrip: 1.2,
};

/** A full-size crew-cab pickup: bigger, heavier (slower to speed up and to stop), on taller wheels; a bed behind. */
export const PICKUP_TRUCK: CarSpec = {
  length: 5.6, width: 2.0, height: 1.9, wheelbase: 3.6, track: 1.72, wheelRadius: 0.4, wheelWidth: 0.27,
  accel: 4, brake: 10, reverseMax: 6, maxSpeed: 45,
  drag: 0.0016, engineBrake: 2.2, coastDrag: 0.35,
  reverseDelay: 0.3,
  maxSteer: 0.5, steerRate: 2, steerFalloff: 16,
  grip: 8, slideGrip: 1.1,
};

/** A small hatchback: short, light and quick to turn; its tail cut off upright. */
export const HATCHBACK: CarSpec = {
  length: 4.2, width: 1.78, height: 1.45, wheelbase: 2.6, track: 1.54, wheelRadius: 0.31, wheelWidth: 0.2,
  accel: 4.5, brake: 12, reverseMax: 7, maxSpeed: 46,
  drag: 0.0013, engineBrake: 1.8, coastDrag: 0.3,
  reverseDelay: 0.3,
  maxSteer: 0.58, steerRate: 2.4, steerFalloff: 18,
  grip: 9, slideGrip: 1.2,
};

/** A compact crossover: a tall hatchback on a raised floor. */
export const CROSSOVER: CarSpec = {
  length: 4.6, width: 1.85, height: 1.68, wheelbase: 2.68, track: 1.6, wheelRadius: 0.35, wheelWidth: 0.23,
  accel: 4.5, brake: 11, reverseMax: 7, maxSpeed: 47,
  drag: 0.0014, engineBrake: 1.9, coastDrag: 0.32,
  reverseDelay: 0.3,
  maxSteer: 0.55, steerRate: 2.2, steerFalloff: 17,
  grip: 8.5, slideGrip: 1.15,
};

/** A big body-on-frame SUV: upright and boxy, long flat roof, heavy. */
export const SUV: CarSpec = {
  length: 5.1, width: 2.0, height: 1.88, wheelbase: 2.95, track: 1.7, wheelRadius: 0.39, wheelWidth: 0.26,
  accel: 4, brake: 10, reverseMax: 6, maxSpeed: 46,
  drag: 0.0017, engineBrake: 2.2, coastDrag: 0.35,
  reverseDelay: 0.3,
  maxSteer: 0.5, steerRate: 2, steerFalloff: 16,
  grip: 8, slideGrip: 1.1,
};

/** A minivan: one box, a short hood under a long raked windshield. */
export const MINIVAN: CarSpec = {
  length: 5.15, width: 1.98, height: 1.76, wheelbase: 3.03, track: 1.7, wheelRadius: 0.35, wheelWidth: 0.23,
  accel: 4, brake: 10.5, reverseMax: 6, maxSpeed: 45,
  drag: 0.0016, engineBrake: 2, coastDrag: 0.33,
  reverseDelay: 0.3,
  maxSteer: 0.52, steerRate: 2, steerFalloff: 16,
  grip: 8, slideGrip: 1.1,
};

/** A sports coupe: low and wide, a long hood, a fastback; quick. */
export const COUPE: CarSpec = {
  length: 4.5, width: 1.9, height: 1.25, wheelbase: 2.55, track: 1.6, wheelRadius: 0.34, wheelWidth: 0.26,
  accel: 7, brake: 13, reverseMax: 7, maxSpeed: 65,
  drag: 0.001, engineBrake: 1.8, coastDrag: 0.28,
  reverseDelay: 0.3,
  maxSteer: 0.55, steerRate: 2.6, steerFalloff: 20,
  grip: 10, slideGrip: 1.3,
};

/** A Chrysler 300 (2011 on): a long, heavy full-size sedan on big wheels; strong (its V6, not the Hemi). */
export const CHRYSLER_300: CarSpec = {
  length: 5.04, width: 1.9, height: 1.48, wheelbase: 3.05, track: 1.62, wheelRadius: 0.36, wheelWidth: 0.24,
  accel: 5.5, brake: 11.5, reverseMax: 7, maxSpeed: 55,
  drag: 0.0012, engineBrake: 1.9, coastDrag: 0.3,
  reverseDelay: 0.3,
  maxSteer: 0.52, steerRate: 2.1, steerFalloff: 18,
  grip: 9, slideGrip: 1.2,
};

/** A Dodge Charger (2015 on): the 300's size, lower; quicker and faster (its V8). */
export const CHARGER: CarSpec = {
  length: 5.04, width: 1.9, height: 1.46, wheelbase: 3.05, track: 1.62, wheelRadius: 0.36, wheelWidth: 0.25,
  accel: 6.5, brake: 12, reverseMax: 7, maxSpeed: 62,
  drag: 0.0011, engineBrake: 1.9, coastDrag: 0.3,
  reverseDelay: 0.3,
  maxSteer: 0.52, steerRate: 2.2, steerFalloff: 19,
  grip: 9.5, slideGrip: 1.2,
};

/** A Range Rover (2013 to 2021): big and tall on big wheels, heavy, but strong (its supercharged V8). */
export const RANGE_ROVER: CarSpec = {
  length: 5.0, width: 1.98, height: 1.84, wheelbase: 2.92, track: 1.69, wheelRadius: 0.4, wheelWidth: 0.27,
  accel: 5.5, brake: 10.5, reverseMax: 6, maxSpeed: 58,
  drag: 0.0016, engineBrake: 2.1, coastDrag: 0.34,
  reverseDelay: 0.3,
  maxSteer: 0.52, steerRate: 2, steerFalloff: 17,
  grip: 8.5, slideGrip: 1.1,
};

/** A Subaru Crosstrek (2018 to 2023): a small car up high on its long springs; slow (famously), sure-footed. */
export const CROSSTREK: CarSpec = {
  length: 4.48, width: 1.8, height: 1.62, wheelbase: 2.67, track: 1.55, wheelRadius: 0.35, wheelWidth: 0.23,
  accel: 3.8, brake: 11, reverseMax: 7, maxSpeed: 44,
  drag: 0.0014, engineBrake: 1.8, coastDrag: 0.32,
  reverseDelay: 0.3,
  maxSteer: 0.56, steerRate: 2.3, steerFalloff: 17,
  grip: 9.5, slideGrip: 1.3,
};

/** A BMW X5 (2014 to 2018): a big SUV that drives small; quick (its six), planted. */
export const X5: CarSpec = {
  length: 4.92, width: 1.94, height: 1.76, wheelbase: 2.93, track: 1.64, wheelRadius: 0.38, wheelWidth: 0.27,
  accel: 6, brake: 12, reverseMax: 7, maxSpeed: 58,
  drag: 0.0015, engineBrake: 2, coastDrag: 0.33,
  reverseDelay: 0.3,
  maxSteer: 0.53, steerRate: 2.2, steerFalloff: 18,
  grip: 9.5, slideGrip: 1.2,
};

/** A Toyota Prius (2010 to 2015): light, slow, slippery through the air; quiet. */
export const PRIUS: CarSpec = {
  length: 4.48, width: 1.75, height: 1.49, wheelbase: 2.7, track: 1.53, wheelRadius: 0.31, wheelWidth: 0.2,
  accel: 3.6, brake: 11.5, reverseMax: 7, maxSpeed: 47,
  drag: 0.001, engineBrake: 1.6, coastDrag: 0.25,
  reverseDelay: 0.3,
  maxSteer: 0.57, steerRate: 2.3, steerFalloff: 17,
  grip: 8.5, slideGrip: 1.2,
};

/** A Chevrolet Tahoe (2015 to 2020): big and heavy on a truck's frame; its V8 pulls, it doesn't stop or turn quickly. */
export const TAHOE: CarSpec = {
  length: 5.18, width: 2.04, height: 1.89, wheelbase: 2.95, track: 1.74, wheelRadius: 0.4, wheelWidth: 0.28,
  accel: 4.5, brake: 9.5, reverseMax: 6, maxSpeed: 50,
  drag: 0.0018, engineBrake: 2.3, coastDrag: 0.36,
  reverseDelay: 0.3,
  maxSteer: 0.5, steerRate: 1.9, steerFalloff: 15,
  grip: 7.5, slideGrip: 1.05,
};

/** A Chevrolet Suburban (2015 to 2020): the Tahoe, half a meter longer and heavier. */
export const SUBURBAN: CarSpec = { ...TAHOE, length: 5.7, wheelbase: 3.3, accel: 4.2, brake: 9, maxSteer: 0.48 };

/**
 * Every body's spec, in world's BODIES order (sedan, pickup, hatchback, crossover, suv, minivan, coupe, chrysler300,
 * charger, rangeRover, crosstrek, x5, prius, tahoe, suburban).
 */
export const BODY_SPECS: readonly CarSpec[] = [
  SEDAN, PICKUP_TRUCK, HATCHBACK, CROSSOVER, SUV, MINIVAN, COUPE, CHRYSLER_300, CHARGER, RANGE_ROVER, CROSSTREK,
  X5, PRIUS, TAHOE, SUBURBAN,
];

/** What's the same for every car. */
export const VEHICLE = {
  bounce: 0.15, scrub: 0.25,                           // hitting a wall: velocity into it kept, reversed; along it lost
  gravity: 9.81,
  maxRise: 4,                                          // m/s: the most it climbs with the ground (a steep ramp, fast)
  lift: 2.5,                                           // m/s: by this much the car's vertical speed must beat the ground's to leave it
  landingScrub: 0.03,                                  // per m/s of landing impact: the share of speed lost (at most a third)
};
const MAX_STEP = 1 / 120;

/** A car (a sedan, unless said) at rest at a point, facing `heading`. */
export function placeVehicle(x: number, y: number, heading: number, world: VehicleWorld, spec = SEDAN): Vehicle {
  const v: Vehicle = { x, y, z: 0, heading, vx: 0, vy: 0, steer: 0, pitch: 0, roll: 0, stopped: 0, vz: 0, air: 0, spec };
  const g = ground(v, world);
  [v.z, v.pitch, v.roll] = [g.z, g.pitch, g.roll];
  return v;
}

/** Advances a car by dt seconds (in substeps of at most MAX_STEP). */
export function stepVehicle(v: Vehicle, input: DriveInput, dt: number, world: VehicleWorld): void {
  if (!(dt > 0)) return;  // no time, no step (a redraw while paused: its speeds are per second, over dt)
  const n = Math.max(1, Math.ceil(dt / MAX_STEP));
  for (let k = 0; k < n; k++) substep(v, input, dt / n, world);
}

/** Forward speed, m/s (negative in reverse). */
export const forwardSpeed = (v: Vehicle) => v.vx * Math.cos(v.heading) + v.vy * Math.sin(v.heading);

function substep(v: Vehicle, input: DriveInput, dt: number, world: VehicleWorld): void {
  const C = v.spec;
  const [fx, fy] = [Math.cos(v.heading), Math.sin(v.heading)];
  let forward = v.vx * fx + v.vy * fy;
  let side = -v.vx * fy + v.vy * fx;
  // In the air the wheels still turn, but nothing else works: drag only.
  if (v.air > 0) {
    steerWheels(v, input, forward, dt);
    forward -= C.drag * forward * Math.abs(forward) * dt;
    side -= C.drag * side * Math.abs(side) * dt;
  } else {
    [forward, side] = onTheGround(v, input, forward, side, dt);
  }
  v.vx = forward * fx - side * fy;
  v.vy = forward * fy + side * fx;
  v.x += v.vx * dt;
  v.y += v.vy * dt;
  collide(v, world);
  rise(v, world, dt);
}

/** The ground's forces on the forward and sideways speeds, and the heading's turn; the new speeds. */
function onTheGround(v: Vehicle, input: DriveInput, forward: number, side: number, dt: number): [number, number] {
  const C = v.spec;
  // Forward: throttle, or brake (down to a stop, then reverse once stopped a moment); drag, engine braking, the slope.
  const t = Math.max(-1, Math.min(1, input.throttle));
  const toward = (target: number, rate: number) => {
    forward += Math.sign(target - forward) * Math.min(Math.abs(target - forward), rate * dt);
  };
  if (t < 0 && forward > 0.05) {
    toward(0, C.brake * -t);
    v.stopped = 0;
  } else if (t < 0) {
    v.stopped += dt;
    if (v.stopped >= C.reverseDelay) forward -= C.accel * -t * dt;
    else toward(0, C.brake);
  } else if (t > 0 && forward < -0.05) {
    toward(0, C.brake * t);  // throttle while backing up: brake first
  } else {
    v.stopped = 0;
    forward += C.accel * t * dt;
  }
  forward -= C.drag * forward * Math.abs(forward) * dt;
  // Off the throttle: engine braking fades toward walking pace, so a car still rolls down a hill.
  if (t === 0) toward(0, C.coastDrag + C.engineBrake * Math.min(1, Math.abs(forward) / 10));
  forward -= VEHICLE.gravity * Math.sin(v.pitch) * dt;
  forward = Math.max(-C.reverseMax, Math.min(C.maxSpeed, forward));
  if (input.handbrake) forward -= Math.sign(forward) * Math.min(Math.abs(forward), C.brake * 0.5 * dt);

  // Sideways: grip pulls it toward nothing.
  side *= Math.exp(-(input.handbrake ? C.slideGrip : C.grip) * dt);

  // Steering: the wheels turn; the heading follows them.
  steerWheels(v, input, forward, dt);
  v.heading += (forward * Math.tan(v.steer) / C.wheelbase) * dt;
  return [forward, side];
}

/** The front wheels toward the input: less at speed, at a limited rate. */
function steerWheels(v: Vehicle, input: DriveInput, forward: number, dt: number): void {
  const C = v.spec;
  const target = -Math.max(-1, Math.min(1, input.steer)) * C.maxSteer / (1 + Math.abs(forward) / C.steerFalloff);
  const ds = target - v.steer;
  v.steer += Math.sign(ds) * Math.min(Math.abs(ds), C.steerRate * dt);
}

/**
 * Up and down: on the ground, the car follows it, unless the ground falls away faster than it can (then it takes off);
 * in the air, gravity, until it meets the ground again (a hard landing scrubs speed).
 */
function rise(v: Vehicle, world: VehicleWorld, dt: number): void {
  const C = VEHICLE;
  const g = ground(v, world);
  const vz = v.vz - C.gravity * dt;  // where gravity alone takes it
  const z = v.z + vz * dt;
  if (v.air > 0) {
    if (z > g.z) {
      [v.z, v.vz] = [z, vz];
      v.air += dt;
      return;
    }
    // Landing: as hard as it came down onto the ground's own slope.
    const impact = Math.max(0, (g.z - v.z) / dt - vz);
    const keep = 1 - Math.min(1 / 3, C.landingScrub * impact);
    [v.vx, v.vy] = [v.vx * keep, v.vy * keep];
  } else {
    const groundVz = (g.z - v.z) / dt;
    if (vz - groundVz > C.lift) {
      // The ground falls away faster than the car can follow: airborne, keeping its pitch.
      [v.z, v.vz, v.air] = [z, vz, dt];
      return;
    }
  }
  // On the ground: on its four wheels, moving with it; but a step in it (a seam between tiles, another car) isn't a
  // ramp, so what it carries up off it is capped (or it'd fly off the top, ballistic).
  const up = Math.max(-C.maxRise, Math.min(C.maxRise, (g.z - v.z) / dt));
  [v.vz, v.z, v.pitch, v.roll, v.air] = [up, g.z, g.pitch, g.roll, 0];
}

/** The ground under the car's four wheels: their mean height, and the pitch and roll they give. */
function ground(v: Vehicle, world: VehicleWorld): { z: number; pitch: number; roll: number } {
  const [fx, fy] = [Math.cos(v.heading), Math.sin(v.heading)];
  const { wheelbase, track } = v.spec, [hl, ht] = [wheelbase / 2, track / 2];
  const front = world.height(v.x + fx * hl, v.y + fy * hl), back = world.height(v.x - fx * hl, v.y - fy * hl);
  const left = world.height(v.x - fy * ht, v.y + fx * ht), right = world.height(v.x + fy * ht, v.y - fx * ht);
  return {
    z: (front + back + left + right) / 4,
    pitch: Math.atan2(front - back, wheelbase),
    roll: Math.atan2(left - right, track),
  };
}

/** Pushes the car out of every wall it overlaps (a few passes), bouncing and scrubbing its velocity. */
function collide(v: Vehicle, world: VehicleWorld): void {
  const C = VEHICLE, [hl, hw] = [v.spec.length / 2, v.spec.width / 2];
  const reach = hl + 0.5;
  for (let pass = 0; pass < 3; pass++) {
    let hit = false;
    world.walls(v.x - reach, v.y - reach, v.x + reach, v.y + reach, (ax, ay, bx, by) => {
      const mtv = rectangleSegment(v.x, v.y, v.heading, hl, hw, ax, ay, bx, by);
      if (!mtv) return;
      hit = true;
      const [nx, ny, depth] = mtv;
      v.x += nx * depth;
      v.y += ny * depth;
      const into = v.vx * nx + v.vy * ny;
      if (into < 0) {
        // Along the wall, scrubbed; into it, reversed and mostly lost.
        const [tx, ty] = [v.vx - into * nx, v.vy - into * ny];
        v.vx = tx * (1 - C.scrub) - into * C.bounce * nx;
        v.vy = ty * (1 - C.scrub) - into * C.bounce * ny;
      }
    });
    if (!hit) return;
  }
}

/**
 * The separating axis test, a rectangle (center, heading, half sizes) against a segment: undefined when they don't
 * overlap, else the shallowest way out for the rectangle, [unit x, unit y, depth].
 */
export function rectangleSegment(
  cx: number, cy: number, heading: number, hl: number, hw: number, ax: number, ay: number, bx: number, by: number,
): [number, number, number] | undefined {
  const [fx, fy] = [Math.cos(heading), Math.sin(heading)];
  const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
  if (len === 0) return undefined;
  const axes: [number, number][] = [[fx, fy], [-fy, fx], [-dy / len, dx / len]];
  let best: [number, number, number] | undefined;
  for (const [nx, ny] of axes) {
    // The rectangle's interval along the axis, and the segment's.
    const c = cx * nx + cy * ny, r = hl * Math.abs(fx * nx + fy * ny) + hw * Math.abs(-fy * nx + fx * ny);
    const [p, q] = [ax * nx + ay * ny, bx * nx + by * ny];
    const [s0, s1] = [Math.min(p, q), Math.max(p, q)];
    const overlap = Math.min(c + r - s0, s1 - (c - r));
    if (overlap <= 0) return undefined;
    if (!best || overlap < best[2]) {
      // Out the way the rectangle's center lies from the segment's.
      const side = c >= (s0 + s1) / 2 ? 1 : -1;
      best = [nx * side, ny * side, overlap];
    }
  }
  return best;
}
