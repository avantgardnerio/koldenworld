// Cars, generated (decision 27's models, now our own): a sedan from its
// spec's numbers, in each of CAR_PAINTS. Facing +y, z up, x to its right, its
// middle at x = y = 0, its tires on z = 0, m. Colors are swatches in
// CAR_PALETTE, a 32 × 1 texture the uvs point at.
//
// The body is lofted along its length: at every station (each place one of
// its profiles bends) a ring of eight points across it, its sill, its
// widest, its beltline and the top of its greenhouse, either side; between
// two stations, a band of quads. The profiles: the sill, rising over each
// wheel in an arch; the beltline (the hood's and the trunk's top, between
// them the windows' bottom edge); the greenhouse's top (on the hood and the
// trunk, the beltline itself; between, up the windshield, along the roof,
// down the rear window). The glass is the faces of the greenhouse that aren't
// pillars: the windshield, the side windows either side of the B pillar, the
// rear window; each its own faces, in its own swatch. A broken model has a
// front side window smashed (left or right): crazed white, as tempered glass
// goes.
//
// Round wheels in the arches, lights and a grille front and back, mirrors.
//
// A police car is the same sedan in black and white (white doors and roof),
// a push bar on its nose and a light bar on its roof: red on the left, blue
// on the right, dark, or one side lit (its models alternate, flashing).
//
// A pickup is lofted the same way from its own lines (a long hood, a cab, a
// bed behind it): the bed's top left open, a floor and a front wall inside it
// (the renderer draws both sides of every face, so its walls show inside).

import { Builder } from "./aircraft.ts";
import type { ModelMesh } from "./model-mesh.ts";

/** A car's size, m (sim's CarSpec has these): its axles centered, its wheels at the corners of wheelbase × track. */
export interface CarShape {
  length: number; width: number; height: number;
  wheelbase: number; track: number; wheelRadius: number; wheelWidth: number;
}

/** Paints, by how common they are on the road. */
export const CAR_PAINTS = ["white", "black", "gray", "silver", "blue", "red", "beige", "green"] as const;
export const PAINT_WEIGHTS = [24, 20, 17, 14, 10, 9, 3, 3];
const PAINT_COLORS = ["#e9eaec", "#1c1e22", "#6b7077", "#b4b8bd", "#2c4f86", "#a5262a", "#c9b994", "#2f5a43"];

const SWATCH = {
  glass: 8, tire: 9, rim: 10, dark: 11, headlight: 12, taillight: 13, broken: 14,
  redOff: 15, redOn: 16, blueOff: 17, blueOn: 18, policeWhite: 19, policeBlack: 20,
} as const;
const PALETTE = [
  ...PAINT_COLORS, "#283542", "#1a1a1a", "#a9adb2", "#2a2c2f", "#f4f1e0", "#c0221e", "#d3d9de",
  "#4a1212", "#ff2b2b", "#132046", "#3a78ff", "#f2f3f5", "#141619",
];
const PALETTE_SIZE = 32;

/** RGBA, 32 × 1: the texture cars' uvs point at. */
export const CAR_PALETTE: Uint8Array = (() => {
  const out = new Uint8Array(4 * PALETTE_SIZE);
  PALETTE.forEach((hex, i) => {
    for (let c = 0; c < 3; c++) out[4 * i + c] = parseInt(hex.slice(1 + 2 * c, 3 + 2 * c), 16);
    out[4 * i + 3] = 255;
  });
  return out;
})();

/** Which front side window is broken: none, the left's (the driver's), the right's. */
export const BROKEN = { none: 0, left: 1, right: 2 } as const;

/** A police car's light bar: dark, the red (left) side lit, the blue (right). */
export const LIGHTS = { off: 0, red: 1, blue: 2 } as const;

/**
 * Every car model, by index: the sedan in each paint (VEHICLE_MODELS' order: what traffic is placed as), then each with
 * its left front window broken, then its right; then the police car, by its window (intact, left, right), by its
 * lights (LIGHTS); then the pickup, as the sedan (each paint; intact, then broken left, then right).
 */
const CIVILIAN = CAR_PAINTS.length * 3;
export const POLICE_MODEL = CIVILIAN;
export const PICKUP_MODEL = CIVILIAN + 9;
export const CAR_MODEL_COUNT = PICKUP_MODEL + CAR_PAINTS.length * 3;
export const isPolice = (model: number) => model >= CIVILIAN && model < PICKUP_MODEL;
export const isPickup = (model: number) => model >= PICKUP_MODEL;
/** A pickup's model, in a paint (CAR_PAINTS' index). */
export const pickupModel = (paint: number, broken: number = BROKEN.none) => PICKUP_MODEL + paint + CAR_PAINTS.length * broken;
/** A police car's model, its window (BROKEN) and lights (LIGHTS). */
export const policeModel = (broken: number, lights: number) => CIVILIAN + 3 * broken + lights;
/** A model with a front side window broken (BROKEN.left or right), from its intact one. */
export const brokenModel = (model: number, side: number) =>
  isPickup(model) ? pickupModel((model - PICKUP_MODEL) % CAR_PAINTS.length, side)
    : isPolice(model) ? policeModel(side, (model - CIVILIAN) % 3) : (model % CAR_PAINTS.length) + CAR_PAINTS.length * side;
/** A police car's model with its lights so (LIGHTS); another car's as it is. */
export const withLights = (model: number, lights: number) =>
  isPolice(model) ? policeModel(Math.floor((model - CIVILIAN) / 3), lights) : model;

/**
 * The sedan's lines, m: its sill; the arches' clearance over the tire; where the hood meets the windshield (the cowl,
 * behind the front axle), the roof's front and back ends and the deck (the rear window's foot, ahead of the trunk's
 * end), from the middle; the pillars: how far behind the cowl the side glass starts, the B pillar, the C pillar's width; the beltline's height at the nose, the cowl, the deck and the tail;
 * the greenhouse's tumblehome (the roof's width, of the body's).
 */
interface Lines {
  sill: number; archClear: number; cowl: number; roofFront: number; roofBack: number; deck: number;
  aPillar: number; bPillar: [number, number]; cPillar: number; doors: [number, number];
  belt: { nose: number; hood: number; cowl: number; deck: number; tail: number }; roofWidth: number;
  nose: number; tail: number;  // the body's bottom at its very ends
  widest: number;              // the height of the body's widest line (at most)
  grille: number;              // the grille's foot
  bed?: number;                // a pickup: its bed's floor (behind the deck, the top left open)
}
const SEDAN_LINES: Lines = {
  sill: 0.24, archClear: 0.07, cowl: 0.95, roofFront: -0.05, roofBack: -0.95, deck: -1.65,
  aPillar: 0.25, bPillar: [-0.45, -0.55], cPillar: 0.12, doors: [0.85, -1.2],
  belt: { nose: 0.64, hood: 0.8, cowl: 0.9, deck: 0.98, tail: 0.8 }, roofWidth: 0.72,
  nose: 0.4, tail: 0.42, widest: 0.58, grille: 0.44,
};
/** A pickup's: a long, tall hood, a crew cab, a bed behind its upright rear window (its floor at `bed`). */
const PICKUP_LINES: Lines = {
  sill: 0.42, archClear: 0.06, cowl: 1.15, roofFront: 0.7, roofBack: -0.55, deck: -0.63,
  aPillar: 0.25, bPillar: [0.02, -0.08], cPillar: 0.08, doors: [1.0, -0.6],
  belt: { nose: 1.0, hood: 1.1, cowl: 1.14, deck: 1.2, tail: 1.18 }, roofWidth: 0.82,
  nose: 0.5, tail: 0.55, widest: 0.9, grille: 0.55, bed: 0.82,
};

/** Every car model (CAR_MODEL_COUNT of them, in their order): `shape` the sedan's, `pickup` the pickup's. */
export function carMeshes(shape: CarShape, pickup: CarShape): ModelMesh[] {
  const windows = [BROKEN.none, BROKEN.left, BROKEN.right];
  return [
    ...windows.flatMap((broken) => CAR_PAINTS.map((_, paint) => sedanMesh(shape, paint, broken))),
    ...windows.flatMap((broken) => [LIGHTS.off, LIGHTS.red, LIGHTS.blue].map((lights) => sedanMesh(shape, 0, broken, lights))),
    ...windows.flatMap((broken) => CAR_PAINTS.map((_, paint) => pickupMesh(pickup, paint, broken))),
  ];
}

/** A pickup of a given shape, in paint `paint`, a front side window broken or not (BROKEN). */
export function pickupMesh(s: CarShape, paint: number, broken: number = BROKEN.none): ModelMesh {
  return bodyMesh(s, PICKUP_LINES, paint, broken);
}

/**
 * A sedan of a given shape, in paint `paint` (its swatch), a front side window broken or not (BROKEN); a police car,
 * if it has `lights` (LIGHTS), in its own colors (paint aside).
 */
export function sedanMesh(s: CarShape, paint: number, broken: number = BROKEN.none, lights?: number): ModelMesh {
  return bodyMesh(s, SEDAN_LINES, paint, broken, lights);
}

/** A body lofted along its lines (see the file's notes), and all on it. */
function bodyMesh(s: CarShape, S: Lines, paint: number, broken: number, lights?: number): ModelMesh {
  const police = lights !== undefined;
  if (police) paint = SWATCH.policeBlack;
  const b = new Builder(PALETTE_SIZE), W = s.width / 2, [yF, yR] = [s.length / 2, -s.length / 2];
  const [axleF, axleR, r] = [s.wheelbase / 2, -s.wheelbase / 2, s.wheelRadius];

  // The profiles, as (y, value) from front to back: piecewise linear between.
  const arch = (axle: number): [number, number][] => {
    const R = r + S.archClear;
    return [-12, 30, 70, 110, 150, 192].map((deg) => [axle + R * Math.cos((deg * Math.PI) / 180), r + R * Math.sin((deg * Math.PI) / 180)]);
  };
  const sill: [number, number][] = [[yF, S.nose], [yF - 0.15, S.sill], ...arch(axleF), ...arch(axleR), [yR + 0.15, S.sill + 0.02], [yR, S.tail]];
  const belt: [number, number][] = [
    [yF, S.belt.nose], [yF - 0.25, S.belt.hood], [S.cowl, S.belt.cowl], [S.deck, S.belt.deck], [yR + 0.2, S.belt.deck], [yR, S.belt.tail],
  ];
  const cabin: [number, number][] = [[S.cowl, S.belt.cowl], [S.roofFront, s.height], [S.roofBack, s.height - 0.03], [S.deck, S.belt.deck]];
  const roofWidth: [number, number][] = [[S.cowl, 0.95 * W], [S.roofFront, S.roofWidth * W], [S.roofBack, S.roofWidth * W], [S.deck, 0.95 * W]];
  const at = (p: [number, number][], y: number) => {
    if (y >= p[0]![0]) return p[0]![1];
    for (let i = 1; i < p.length; i++) {
      const [y0, v0] = p[i - 1]!, [y1, v1] = p[i]!;
      if (y >= y1) return y0 === y1 ? v1 : v0 + ((v1 - v0) * (y - y0)) / (y1 - y0);
    }
    return p.at(-1)![1];
  };
  const inCabin = (y: number) => y <= S.cowl && y >= S.deck;
  const top = (y: number) => (inCabin(y) ? at(cabin, y) : at(belt, y));
  const topWidth = (y: number) => (inCabin(y) ? at(roofWidth, y) : 0.95 * W);

  // The stations: every bend of every profile, and the pillars' edges.
  const pillars = [S.cowl - S.aPillar, ...S.bPillar, S.roofBack + S.cPillar];
  const ys = [...new Set([...sill, ...belt, ...cabin].map(([y]) => y).concat(pillars, S.doors))]
    .filter((y) => y <= yF && y >= yR).sort((a, b) => b - a);
  type V3 = [number, number, number];
  // The ring at y: right side bottom to top, then left side top to bottom.
  const ring = (y: number): V3[] => {
    const zs = at(sill, y), zb = at(belt, y), zm = Math.max(zs + 0.04, Math.min(S.widest, zb - 0.1)), zt = top(y), wt = topWidth(y);
    return [[0.93 * W, y, zs], [W, y, zm], [0.95 * W, y, zb], [wt, y, zt], [-wt, y, zt], [-0.95 * W, y, zb], [-W, y, zm], [-0.93 * W, y, zs]];
  };
  // A band's faces: e is the edge from ring point e to e + 1 (7: the bottom, from the left sill to the right).
  const glassSide = (y: number) => y < pillars[0]! && y > pillars[3]! && !(y < S.bPillar[0]! && y > S.bPillar[1]!);
  const glassTop = (y: number) => (y < S.cowl && y > S.roofFront) || (y < S.roofBack && y > S.deck);
  // The broken window: the front one's side faces (edge 2 is the right side's greenhouse, 4 the left's).
  const shattered = (e: number, y: number) =>
    y > S.bPillar[0]! && ((broken === BROKEN.right && e === 2) || (broken === BROKEN.left && e === 4));
  // A police car's white: its doors (the sides below the windows, between the door lines) and its roof.
  const white = (e: number, y: number) =>
    police && (((e <= 1 || e === 5 || e === 6) && y < S.doors[0]! && y > S.doors[1]!) || (e === 3 && y < S.roofFront && y > S.roofBack));
  const swatch = (e: number, y: number) =>
    e === 7 ? SWATCH.dark : (e === 2 || e === 4) && glassSide(y) ? (shattered(e, y) ? SWATCH.broken : SWATCH.glass)
      : e === 3 && glassTop(y) ? SWATCH.glass : white(e, y) ? SWATCH.policeWhite : paint;
  for (let i = 0; i + 1 < ys.length; i++) {
    const [a, c] = [ring(ys[i]!), ring(ys[i + 1]!)], ym = (ys[i]! + ys[i + 1]!) / 2;
    for (let e = 0; e < 8; e++) {
      if (S.bed !== undefined && e === 3 && ym < S.deck) continue;  // the bed: open
      b.quad(a[e]!, a[(e + 1) % 8]!, c[(e + 1) % 8]!, c[e]!, swatch(e, ym));
    }
  }
  if (S.bed !== undefined) {
    // The bed's floor, and its front wall (the cab's back, below the window).
    const [x, z, zt] = [0.93 * W, S.bed, S.belt.deck];
    b.quad([-x, S.deck, z], [x, S.deck, z], [x, yR, z], [-x, yR, z], SWATCH.dark);
    b.quad([-x, S.deck, z], [x, S.deck, z], [x, S.deck, zt], [-x, S.deck, zt], paint);
  }
  // The nose and the tail: each a fan over its end ring; lights, a grille.
  for (const y of [yF, yR]) {
    const p = ring(y), mid: V3 = [0, y, p.reduce((z, q) => z + q[2], 0) / 8];
    for (let e = 0; e < 8; e++) b.tri(mid, p[e]!, p[(e + 1) % 8]!, paint);
  }
  const face = (y: number, x0: number, x1: number, z0: number, z1: number, sw: number) =>
    b.quad([x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], sw);
  const [nose, tail] = [ring(yF), ring(yR)], noseTop = nose[2]![2], tailTop = tail[2]![2];
  for (const side of [1, -1]) {
    face(yF + 0.005, side * 0.45 * W, side * 0.85 * W, noseTop - 0.13, noseTop - 0.03, SWATCH.headlight);
    face(yR - 0.005, side * 0.5 * W, side * 0.88 * W, tailTop - 0.14, tailTop - 0.04, SWATCH.taillight);
  }
  face(yF + 0.005, -0.38 * W, 0.38 * W, S.grille, noseTop - 0.06, SWATCH.dark);
  // Mirrors, at the windshield's foot.
  for (const side of [1, -1]) {
    const x0 = side * 0.93 * W, x1 = side * (W + 0.14), zb = S.belt.cowl;
    b.box(Math.min(x0, x1), Math.max(x0, x1), S.cowl - 0.25, S.cowl - 0.15, zb + 0.04, zb + 0.16, paint);
  }
  for (const y of [axleF, axleR]) for (const side of [1, -1]) wheel(b, side * (s.track / 2), y, r, s.wheelWidth, side);
  if (police) {
    // The light bar across the roof's front half: its base, red on the left, blue on the right; the push bar.
    const [y0, y1, z] = [S.roofFront - 0.42, S.roofFront - 0.22, s.height];
    b.box(-0.58, 0.58, y0, y1, z, z + 0.03, SWATCH.dark);
    b.box(-0.56, -0.02, y0 + 0.01, y1 - 0.01, z + 0.03, z + 0.1, lights === LIGHTS.red ? SWATCH.redOn : SWATCH.redOff);
    b.box(0.02, 0.56, y0 + 0.01, y1 - 0.01, z + 0.03, z + 0.1, lights === LIGHTS.blue ? SWATCH.blueOn : SWATCH.blueOff);
    b.box(-0.42, 0.42, yF, yF + 0.12, 0.32, 0.7, SWATCH.dark);
    for (const x of [-0.3, 0.3]) b.box(x - 0.03, x + 0.03, yF - 0.05, yF + 0.12, 0.32, 0.7, SWATCH.dark);
  }
  return b.mesh();
}

/** A round wheel on an axle along x at (x, y), its radius r, w wide: a tire, its outer face (toward `side`) a rim. */
function wheel(b: Builder, x: number, y: number, r: number, w: number, side: number): void {
  const n = 14, [xi, xo] = [x - (side * w) / 2, x + (side * w) / 2];
  const pt = (xx: number, k: number, rr: number): [number, number, number] => {
    const a = Math.PI / 2 + (2 * Math.PI * k) / n;  // a point straight down, on the ground
    return [xx, y + rr * Math.cos(a), r + rr * Math.sin(a)];
  };
  for (let k = 0; k < n; k++) {
    b.quad(pt(xi, k, r), pt(xi, k + 1, r), pt(xo, k + 1, r), pt(xo, k, r), SWATCH.tire);
    // The sidewall out to the rim, and the rim, a little in from the face.
    b.quad(pt(xo, k, r), pt(xo, k + 1, r), pt(xo, k + 1, 0.62 * r), pt(xo, k, 0.62 * r), SWATCH.tire);
    b.tri([xo - side * 0.02, y, r], pt(xo, k, 0.62 * r), pt(xo, k + 1, 0.62 * r), SWATCH.rim);
  }
}
