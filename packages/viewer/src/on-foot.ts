// On foot (F): the player as a person (sim's walker) on the loaded world,
// stepped in a LocalWorld (anchored where they started; re-anchored once
// they're far from it). Getting out of the car leaves it parked beside them:
// solid (its rectangle is four more walls), drawn where it stands, and theirs
// to get back into (F) within ENTER m of it.
//
// Controls, relative to the camera: W/S forward and back, A/D left and right,
// Shift to run, Space to jump; the mouse turns the camera (a third-person
// view behind and above them, looking where they look), and so the way
// forward. Walls: the fine cells' buildings, the parked car, and the traffic
// cars near them (setObstacles).
//
// They carry an inventory (sim's): the number keys pick what's in their hand.
// A gun is carried pointing at the ground: a pistol at the side (the right
// arm locked straight down: no swing, walking or running), a slung rifle in
// patrol ready (both hands on it in front of the chest, muzzle at the ground a
// foot in front of the left foot); only while the
// right mouse button is held is it aimed (raised along the camera's line,
// facing where it looks), and only then does the left fire. A shot goes from
// the camera through the crosshair: the first thing it hits (raycast) is
// where it stops; onShot hears of it (the muzzle and that point, in ECEF).
//
// The crosshair sways as they move (sway): still standing; on the move it
// follows a U in time with their feet (across once every four steps, dipping
// in the middle as it crosses), small walking, big running, bigger in the
// air; it trails the steps, smoothed, as an aim lags a body. It eases between
// sizes. Shots go where it is.

import {
  createInventory, fire, held, heldGun, longGun, placeWalker, reload, select, stepInventory, stepWalker, WALKER, walkerGait,
  type Inventory, type ItemKind, type Walker,
} from "@game/sim";
import { enuProjection, geodeticToEcef, MUZZLE, SHOULDER, type Frame, type Vec3 } from "@game/world";
import { fromYawPitch, LOOK_RADIANS_PER_PX, type CameraInput } from "./camera.ts";
import type { Parked } from "./drive.ts";
import type { GlobeCamera } from "./globe-camera.ts";
import { CAR_TOP, LocalWorld, rectangle, type LoadedWorld } from "./local-world.ts";
import { PLAYER_LOOK, POSE, type PersonInstances } from "./person-layer.ts";

/**
 * The camera: this far behind (m, along where it looks) and up from their feet to where it looks, never under the
 * ground; kept `wall` m short of a wall behind them, and no nearer than `nearest`.
 */
const VIEW = { back: 3.8, eye: 2.3, clearance: 0.5, wall: 0.3, nearest: 0.4, pitch: [-1.2, 0.5] as const, start: -0.2 };
/** Indoors: the camera at their eyes (m up), easing there and back over this long (s). */
const FIRST_PERSON = { eye: 1.65, ease: 0.25 };
/** Getting out: how far from the car's middle, to its left (the driver's side), m. */
const DOOR = 1.7;
/** Getting back in: within this far of the car's middle, m. */
export const ENTER = 3.5;
/** After a shot, the arm holds the angle it was fired at this long (s), before following the camera again. */
const SHOT_HOLD = 0.3;
/**
 * The crosshair's U, radians: how far the steps would swing it either side and raise its ends above its middle,
 * walking and running (in the air, running's and a fifth again); how fast it eases to a new size; its rhythm (U cycles
 * a walk cycle: across once every four steps); how fast the aim follows the steps (/s: the aim trails them, so it
 * moves slower and softer than the feet).
 */
const SWAY = { walk: [0.011, 0.006], run: [0.04, 0.03], air: 1.2, ease: 4, rate: 0.5, follow: 5 } as const;
/** Swinging a sign: s to swing it through, and back to rest. */
const SWING = { out: 0.3, back: 0.4 };

export class OnFoot {
  readonly walker: Walker;
  readonly local: LocalWorld;
  /** The car they got out of (or theirs, parked somewhere: park): where (to drive it again), and in this frame (to
   * draw it, and bump into it). */
  car?: Parked;
  private carAt?: { x: number; y: number; heading: number };
  private half: readonly [number, number];
  private yaw: number;    // the camera's heading, radians counterclockwise from east
  private pitch = VIEW.start;
  private w: LoadedWorld;
  /** What they carry: their own, kept from one time on foot to the next (main's), else empty-handed. */
  inventory: Inventory = createInventory();
  /** Hears of each shot: the muzzle and where it stopped (ECEF), whether it hit something, and the gun. */
  onShot?: (muzzle: Vec3, end: Vec3, hit: boolean, gun: ItemKind) => void;
  /** Whether they're inside a building (main.ts sets it, each frame): the camera goes to their eyes. */
  indoors = false;
  /** How far the camera is into first person: 0 behind them, 1 at their eyes (eased toward `indoors`). */
  private inside = 0;
  private sinceShot = Infinity;  // s
  private aimPitch = 0;          // radians: the right arm's, aiming
  private swayAmp = 0;           // the crosshair's U: 0 still, 1 walking, more running (eased)

  /**
   * Standing at a point facing `heading` (radians counterclockwise from east); or, out of a parked car (`car`, its
   * rectangle `half` long and wide), at its driver's door.
   */
  constructor(lat: number, lon: number, heading: number, w: LoadedWorld, car?: Parked, half: readonly [number, number] = [0, 0]) {
    this.w = w;
    this.local = new LocalWorld(lat, lon, w);
    this.half = half;
    let [x, y] = [0, 0];
    if (car) {
      // The anchor is where the car stands, so it's at the origin facing its own heading.
      this.car = car;
      this.carAt = { x: 0, y: 0, heading: car.heading };
      [x, y] = [-Math.sin(car.heading) * DOOR, Math.cos(car.heading) * DOOR];
      heading = car.heading + Math.PI / 2;  // stepping out, away from the car
    }
    this.walker = placeWalker(x, y, heading, this.local);
    this.yaw = car ? car.heading : heading;
    this.setObstacles(new Float64Array(0), 0, this.local.anchorFrame, [0, 0]);
  }

  step(input: CameraInput, dt: number): void {
    this.yaw -= input.look[0] * LOOK_RADIANS_PER_PX;
    this.pitch = Math.max(VIEW.pitch[0], Math.min(VIEW.pitch[1], this.pitch - input.look[1] * LOOK_RADIANS_PER_PX));
    stepInventory(this.inventory, dt);
    this.sinceShot += dt;
    this.inside = Math.max(0, Math.min(1, this.inside + (this.indoors ? 1 : -1) * (dt / FIRST_PERSON.ease)));
    this.aimHeld = !!input.aim;
    const aiming = this.aiming;
    // The trigger works only aimed: otherwise the gun stays pointed at the ground.
    if (aiming) for (let k = 0; k < (input.fire ?? 0); k++) if (fire(this.inventory)) this.shoot();
    // Carrying a sign, a click swings it (once the last swing is over), toward where the camera looks.
    this.sinceSwing += dt;
    if (this.carrying && input.fire && this.sinceSwing >= SWING.out + SWING.back) [this.sinceSwing, this.swingLanded] = [0, false];
    if (this.sinceSwing < SWING.out) this.walker.heading = this.yaw;
    if (aiming && this.sinceShot >= SHOT_HOLD) this.aimPitch = this.pitch;
    // Forward is where the camera looks, level; right is to its right.
    const [fx, fy] = [Math.cos(this.yaw), Math.sin(this.yaw)], [rx, ry] = [fy, -fx];
    const [m0, m1] = [input.move[0], input.move[1]];
    stepWalker(this.walker, { dx: fx * m1 + rx * m0, dy: fy * m1 + ry * m0, run: input.fast, jump: input.move[2] > 0 }, dt, this.local);
    // The crosshair's U eases toward the size for how they're moving: walkerGait's 0 still, 1 walking, more running.
    const w = this.walker, target = w.air ? WALKER.runGait * SWAY.air : walkerGait(w);
    this.swayAmp += (target - this.swayAmp) * Math.min(1, SWAY.ease * dt);
    // The U's own phase, at a fraction of the steps' (their phase wraps at a full turn).
    const dp = (((w.phase - this.lastPhase) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    this.swayPhase = (this.swayPhase + dp * SWAY.rate) % (2 * Math.PI);
    this.lastPhase = w.phase;
    // The aim trails the steps: smoothed, so it's slower and softer than the feet.
    const [tx, ty] = this.steps, k = Math.min(1, SWAY.follow * dt);
    this.swayX += (tx - this.swayX) * k;
    this.swayY += (ty - this.swayY) * k;
    // Aiming, they face where the camera looks, whichever way they're going.
    if (aiming) this.walker.heading = this.yaw;
    const r = this.local.reanchor(this.walker.x, this.walker.y);
    if (r) {
      const w = this.walker;
      [w.x, w.y] = r.point(w.x, w.y);
      [w.vx, w.vy] = r.vector(w.vx, w.vy);
      [w.heading, this.yaw] = [r.heading(w.heading), r.heading(this.yaw)];
      if (this.carAt) {
        [this.carAt.x, this.carAt.y] = r.point(this.carAt.x, this.carAt.y);
        this.carAt.heading = r.heading(this.carAt.heading);
      }
    }
  }

  /** The traffic cars near them (as TrafficView.yieldTo writes them, in `view`) become walls, as does the parked car. */
  setObstacles(near: Float64Array, n: number, view: Frame, half: readonly [number, number]): void {
    const extra: number[] = [];
    const c = this.carAt;
    if (c) rectangle(c.x, c.y, Math.cos(c.heading), Math.sin(c.heading), this.half, this.local.height(c.x, c.y) + CAR_TOP, extra);
    this.local.setObstacles(near, n, view, half, extra);
  }

  /** What's in their hand. */
  get holding(): ItemKind {
    return held(this.inventory);
  }

  /** A street sign they've yanked out and carry in both hands: its blades' texts. */
  carrying?: readonly [string, string];
  private sinceSwing = Infinity;  // s
  /** This swing has hit something already (one thing a swing). */
  swingLanded = false;

  /**
   * How far through a swing of the sign they are: 0 at rest, rising to 1 (swung through, to the left) in SWING.out s,
   * eased; back to rest in SWING.back.
   */
  get swing(): number {
    const t = this.sinceSwing, ease = (x: number) => x * x * (3 - 2 * x);
    if (t < SWING.out) return ease(t / SWING.out);
    if (t < SWING.out + SWING.back) return 1 - ease((t - SWING.out) / SWING.back);
    return 0;
  }

  /** Takes inventory slot i in hand (not while their hands are full with a sign). */
  select(i: number): void {
    if (!this.carrying) select(this.inventory, i);
  }

  /** Reloads the gun in hand. */
  reload(): void {
    reload(this.inventory);
  }

  /** Whether the arm is up: a gun in hand and the aim button held. */
  get aiming(): boolean {
    return !!heldGun(this.inventory) && this.aimHeld;
  }
  private aimHeld = false;  // the aim button, as of the last step

  /**
   * A shot: from the camera along where it looks (through the crosshair), starting at them, to the first thing it
   * hits or as far as the gun carries; from the muzzle, the arm pointed at where it stopped.
   */
  private shoot(): void {
    const w = this.walker, gun = heldGun(this.inventory)!;
    const { from, d } = this.crosshairRay();
    const { t, hit } = this.local.raycast(from, d, gun.range);
    const end: Vec3 = [from[0] + d[0] * t, from[1] + d[1] * t, from[2] + d[2] * t];
    // Facing where the camera looks; the right shoulder, and the arm from it toward where the shot stopped.
    w.heading = this.yaw;
    const [fx, fy] = [Math.cos(this.yaw), Math.sin(this.yaw)];
    const s: Vec3 = [w.x + fy * MUZZLE.x, w.y - fx * MUZZLE.x, w.z + SHOULDER];
    this.aimPitch = Math.atan2(end[2] - s[2], Math.hypot(end[0] - s[0], end[1] - s[1]));
    const arm = SHOULDER - (longGun(this.holding) ? MUZZLE.rifleZ : MUZZLE.z), ca = Math.cos(this.aimPitch);
    const muzzle: Vec3 = [s[0] + fx * arm * ca, s[1] + fy * arm * ca, s[2] + arm * Math.sin(this.aimPitch)];
    this.sinceShot = 0;
    const ecef = (p: Vec3) => geodeticToEcef({ ...this.local.geodetic(p[0], p[1]), h: p[2] });
    this.onShot?.(ecef(muzzle), ecef(end), hit, this.holding);
  }

  /**
   * The line through the crosshair, as a shot takes it (in this frame): from the camera along where it looks (swayed:
   * where the crosshair is), starting beside them.
   */
  crosshairRay(): { from: Vec3; d: Vec3 } {
    const w = this.walker, cp = Math.cos(this.pitch);
    // Along where the crosshair is now: the camera's line, swayed (right is a smaller yaw).
    const [sx, sy] = this.sway, [yaw, pitch] = [this.yaw - sx, this.pitch + sy], cq = Math.cos(pitch);
    const d: Vec3 = [Math.cos(yaw) * cq, Math.sin(yaw) * cq, Math.sin(pitch)];
    // The camera, as camera() places it (without its ground clearance), and the ray from beside them.
    const [cx, cy] = [Math.cos(this.yaw) * cp, Math.sin(this.yaw) * cp], back = this.cameraDistance();
    const eye: Vec3 = [w.x - cx * back, w.y - cy * back, w.z + this.eyeHeight - Math.sin(this.pitch) * back];
    return { from: [eye[0] + d[0] * back, eye[1] + d[1] * back, eye[2] + d[2] * back], d };
  }

  /** Where the crosshair is off the camera's line now, radians: right and up (trailing their steps' U). */
  get sway(): [number, number] {
    return [this.swayX, this.swayY];
  }
  private swayX = 0;
  private swayY = 0;
  private swayPhase = 0;  // radians: the U's own cycle
  private lastPhase = 0;  // the walker's phase, last step

  /**
   * Where their steps would put the crosshair, radians right and up: a U in time with their feet, across once every
   * 1/SWAY.rate walk cycles, rising toward its ends.
   */
  private get steps(): [number, number] {
    const a = this.swayAmp, ph = this.swayPhase, run = WALKER.runGait;
    // Growing to walking's size by the gait, then to running's, then past it (in the air).
    const size = (i: number) => {
      if (a <= 1) return a * SWAY.walk[i]!;
      if (a <= run) return SWAY.walk[i]! + ((SWAY.run[i]! - SWAY.walk[i]!) * (a - 1)) / (run - 1);
      return (SWAY.run[i]! * a) / run;
    };
    // Across and back once a cycle of its own, dipping each time it crosses the middle.
    return [size(0) * Math.sin(ph), size(1) * Math.sin(ph) ** 2];
  }

  /** Close enough to the parked car to get in. */
  get nearCar(): boolean {
    return !!this.carAt && Math.hypot(this.walker.x - this.carAt.x, this.walker.y - this.carAt.y) < ENTER;
  }

  /** Whether the camera's at their eyes (indoors, eased all the way): their figure's not drawn then. */
  get firstPerson(): boolean {
    return this.inside >= 1;
  }

  /** How high above their feet the camera's line starts: over their head behind them, their eyes indoors (eased). */
  private get eyeHeight(): number {
    return VIEW.eye + (FIRST_PERSON.eye - VIEW.eye) * this.inside;
  }

  /**
   * The camera: behind and above them, looking where it looks; never under the ground (inside a shop, its floor).
   * Indoors, at their eyes.
   */
  camera(): GlobeCamera {
    const w = this.walker, c = Math.cos(this.pitch);
    const head: Vec3 = [w.x, w.y, w.z + this.eyeHeight], back: Vec3 = [-Math.cos(this.yaw) * c, -Math.sin(this.yaw) * c, -Math.sin(this.pitch)];
    const dist = this.cameraDistance();
    const [x, y] = [head[0] + back[0] * dist, head[1] + back[1] * dist];
    const { lat, lon } = this.local.geodetic(x, y);
    const h = Math.max(head[2] + back[2] * dist, this.local.height(x, y) + VIEW.clearance);
    return { lat, lon, h, rot: fromYawPitch(this.yaw - Math.PI / 2, this.pitch) };
  }

  /**
   * How far back from above their head the camera is: VIEW.back, but no further than the first wall that way (a
   * shop's, say), less a margin.
   */
  private cameraDistance(): number {
    const w = this.walker, c = Math.cos(this.pitch);
    const head: Vec3 = [w.x, w.y, w.z + this.eyeHeight], back: Vec3 = [-Math.cos(this.yaw) * c, -Math.sin(this.yaw) * c, -Math.sin(this.pitch)];
    const { t } = this.local.raycast(head, back, VIEW.back + VIEW.wall);
    return Math.max(VIEW.nearest, Math.min(VIEW.back, t - VIEW.wall)) * (1 - this.inside);
  }

  /** Where they stand and face, in a view frame. */
  pose(view: Frame): { pos: Vec3; fwd: Vec3 } {
    const w = this.walker;
    return this.local.pose(view, w.x, w.y, w.z, w.heading);
  }

  /** Where they stand, facing where they look (the camera's heading, not their body's), in a view frame. */
  lookPose(view: Frame): { pos: Vec3; fwd: Vec3 } {
    const w = this.walker;
    return this.local.pose(view, w.x, w.y, w.z, this.yaw);
  }

  /** Their car, parked away from them (`car`: where and facing which way), to walk to and drive. */
  park(car: Parked): void {
    const [x, y] = enuProjection(this.local.anchorFrame)(car.lon, car.lat);
    this.car = car;
    this.carAt = { x, y, heading: car.heading };
  }

  /** The parked car's position and forward direction in a view frame, if there is one. */
  carPose(view: Frame): { pos: Vec3; fwd: Vec3 } | undefined {
    const c = this.carAt;
    return c && this.local.pose(view, c.x, c.y, this.local.height(c.x, c.y), c.heading);
  }

  /** Writes them, walking (and aiming, if they are), into `out` (one instance), in a view frame. */
  instance(view: Frame, out: PersonInstances): void {
    const { pos, fwd } = this.pose(view), w = this.walker;
    // A gun not aimed: a pistol carried at the side, a rifle in patrol ready; aimed, raised. A sign: both hands on it.
    const rifle = longGun(this.holding);
    const pose = this.aiming ? (rifle ? POSE.aimRifle : POSE.aim) : rifle || this.carrying ? POSE.patrol
      : heldGun(this.inventory) ? POSE.carry : POSE.upright;
    out.data.set([...pos, ...fwd, w.phase, walkerGait(w), pose, this.aimPitch, PLAYER_LOOK], 0);
    out.count = 1;
  }
}
