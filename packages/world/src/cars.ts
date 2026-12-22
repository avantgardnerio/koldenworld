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
// front side window smashed (left or right): gone, its faces left out, as
// tempered glass goes (it falls out in crumbs).
//
// Round wheels in the arches, lights and a grille front and back, mirrors.
//
// Each body comes twice: as traffic sees it from the road (carMeshes: the ring
// above) and finer, for up close (carFineMeshes: a ring of 18, its roof's
// edges, its shoulders and its sills rounded; its profiles' corners smoothed
// (Chaikin, twice); its nose and tail pinched in plan; rounder wheels). A
// signature model (a real one, as it reads at a glance) is a body with its own
// lines and cues: a grille's width, chrome around it and across it, chrome
// rims; and, up close, its badges on the tail below the lights, in chrome
// block letters (glyphs.ts): the brand on the left, the model on the right
// (parody names, tools/cars/us_signature_models.tsv).
//
// A police car is the same sedan in black and white (white doors and roof),
// a push bar on its nose and a light bar on its roof: red on the left, blue
// on the right, dark, or one side lit (its models alternate, flashing).
//
// A pickup is lofted the same way from its own lines (a long hood, a cab, a
// bed behind it): the bed's top left open, a floor and a front wall inside it
// (the renderer draws both sides of every face, so its walls show inside).
//
// The other bodies (BODIES) are lofted the same way from their own lines: a
// hatchback and a crossover (their tails cut off near upright, the rear glass
// down to a bumper ledge), a big boxy SUV (flat roof, upright everywhere), a
// minivan (a short hood under a long raked windshield) and a sports coupe (low,
// a long hood, a fastback, no B pillar to speak of). Then the signature models:
// the Chrysler 300 (a long slab-sided sedan, its beltline high and its windows
// a slit, a big upright chrome grille); the Dodge Charger (its platform, lower,
// a fastback roof, a slim grille, one taillight across the tail); the Range
// Rover (upright and square, its roof floating on black pillars, its name
// across the hood); the Subaru Crosstrek (a lifted hatchback in black
// cladding, roof rails); the BMW X5 (the kidney grille, chrome under the
// glass); the Toyota Prius (a wedge, glass across its chopped tail); the
// Chevrolet Tahoe and Suburban (square, a thick chrome bar across the grille,
// side steps).

import { Builder } from "./aircraft.ts";
import { GLYPH_H, textColumns, textRuns } from "./glyphs.ts";
import type { ModelMesh } from "./model-mesh.ts";

/** A car's size, m (sim's CarSpec has these): its axles centered, its wheels at the corners of wheelbase × track. */
export interface CarShape {
  length: number; width: number; height: number;
  wheelbase: number; track: number; wheelRadius: number; wheelWidth: number;
}

/** Paints, by how common they are on the road: every body's, unless it has its own (Lines' paints). */
export const CAR_PAINTS = ["white", "black", "gray", "silver", "blue", "red", "beige", "green"] as const;
export const PAINT_WEIGHTS = [24, 20, 17, 14, 10, 9, 3, 3];
const PAINT_COLORS = ["#e9eaec", "#1c1e22", "#6b7077", "#b4b8bd", "#2c4f86", "#a5262a", "#c9b994", "#2f5a43"];
/** Signature models' own factory colors, by name (each after the real one it stands for). */
const MODEL_COLORS = {
  maroon: "#5a1a22",          // Chrysler's Velvet Red, Land Rover's Firenze Red
  navy: "#1e2c4a",            // Jazz Blue, Loire Blue
  champagne: "#b9a37e",       // Cashmere, Aruba
  racingGreen: "#24382e",     // Aintree Green
  torRed: "#c8321e",          // Dodge's TorRed
  goMango: "#e2631a",         // Go Mango
  plumCrazy: "#4b2a6b",       // Plum Crazy
  b5Blue: "#2a6fd1",          // B5 Blue
  sunshineOrange: "#e87722",  // Subaru's Sunshine Orange
  plasmaYellow: "#d9c53a",    // Plasma Yellow
  khaki: "#8b8f7e",           // Cool Gray Khaki
  horizonBlue: "#6f8fae",     // Horizon Blue
  carbonBlack: "#18202e",     // BMW's Carbon Black (a blue-black)
  seaGlass: "#9fc9c0",        // Toyota's Sea Glass Pearl
} as const;
export type Paint = (typeof CAR_PAINTS)[number] | keyof typeof MODEL_COLORS;

const SWATCH = {
  glass: 8, tire: 9, rim: 10, dark: 11, headlight: 12, taillight: 13,  // 14: unused (was broken glass)
  redOff: 15, redOn: 16, blueOff: 17, blueOn: 18, policeWhite: 19, policeBlack: 20, chrome: 21,
} as const;
const MODEL_COLOR_SWATCH = 22;  // the first of MODEL_COLORS'
const PALETTE = [
  ...PAINT_COLORS, "#283542", "#1a1a1a", "#a9adb2", "#2a2c2f", "#f4f1e0", "#c0221e", "#d3d9de",
  "#4a1212", "#ff2b2b", "#132046", "#3a78ff", "#f2f3f5", "#141619", "#dfe3e7", ...Object.values(MODEL_COLORS),
];
const PALETTE_SIZE = 64;
/** How many swatches wide the cars' palette texture is. */
export const CAR_PALETTE_SIZE = PALETTE_SIZE;
/** A paint's swatch. */
const paintSwatch = (p: Paint) => {
  const common = CAR_PAINTS.indexOf(p as (typeof CAR_PAINTS)[number]);
  return common >= 0 ? common : MODEL_COLOR_SWATCH + Object.keys(MODEL_COLORS).indexOf(p);
};

/** A swatch's alpha, which says whether it glows: not (opaque), as a lamp (once the sun's down: headlights and
 * taillights), always (a police light bar's lit side), or as a lamp on the mains (a street lamp's: dark with the grid
 * down). Near opaque, so nothing reads it as transparency. */
export const GLOW = { none: 255, lamp: 250, always: 251, mains: 252 } as const;
const GLOWING: Partial<Record<number, number>> = {
  [SWATCH.headlight]: GLOW.lamp, [SWATCH.taillight]: GLOW.lamp, [SWATCH.redOn]: GLOW.always, [SWATCH.blueOn]: GLOW.always,
};

/** RGBA, CAR_PALETTE_SIZE × 1: the texture cars' uvs point at (alpha: GLOW). */
export const CAR_PALETTE: Uint8Array = (() => {
  const out = new Uint8Array(4 * PALETTE_SIZE);
  PALETTE.forEach((hex, i) => {
    for (let c = 0; c < 3; c++) out[4 * i + c] = parseInt(hex.slice(1 + 2 * c, 3 + 2 * c), 16);
    out[4 * i + 3] = GLOWING[i] ?? GLOW.none;
  });
  return out;
})();

/** Which front side window is broken: none, the left's (the driver's), the right's. */
export const BROKEN = { none: 0, left: 1, right: 2 } as const;

/** A police car's light bar: dark, the red (left) side lit, the blue (right). */
export const LIGHTS = { off: 0, red: 1, blue: 2 } as const;

/** The bodies, by index (sim's BODY_SPECS in the same order). */
export const BODIES = [
  "sedan", "pickup", "hatchback", "crossover", "suv", "minivan", "coupe", "chrysler300", "charger", "rangeRover", "crosstrek",
  "x5", "prius", "tahoe", "suburban",
] as const;
export const BODY = {
  sedan: 0, pickup: 1, hatchback: 2, crossover: 3, suv: 4, minivan: 5, coupe: 6, chrysler300: 7, charger: 8, rangeRover: 9,
  crosstrek: 10, x5: 11, prius: 12, tahoe: 13, suburban: 14,
} as const;

/**
 * Every car model, by index: the sedan in each paint (VEHICLE_MODELS' order: what traffic is placed as), then each with
 * its left front window broken, then its right; then the police car, by its window (intact, left, right), by its
 * lights (LIGHTS); then the pickup, as the sedan (each paint; intact, then broken left, then right); then each other
 * body (BODIES from the hatchback on), as the pickup.
 */
const CIVILIAN = CAR_PAINTS.length * 3;
const PER_BODY = CAR_PAINTS.length * 3;
export const POLICE_MODEL = CIVILIAN;
export const PICKUP_MODEL = CIVILIAN + 9;
const OTHER_MODEL = PICKUP_MODEL + PER_BODY;
export const CAR_MODEL_COUNT = OTHER_MODEL + PER_BODY * (BODIES.length - 2);
export const isPolice = (model: number) => model >= CIVILIAN && model < PICKUP_MODEL;
export const isPickup = (model: number) => model >= PICKUP_MODEL && model < OTHER_MODEL;
/** A model's body (BODY): a police car is a sedan. */
export const bodyOf = (model: number) =>
  model < PICKUP_MODEL ? BODY.sedan : model < OTHER_MODEL ? BODY.pickup : 2 + Math.floor((model - OTHER_MODEL) / PER_BODY);
/** A civilian car's model: its body (BODY), paint (CAR_PAINTS' index), front window (BROKEN). */
export const bodyModel = (body: number, paint: number, broken: number = BROKEN.none) =>
  (body === BODY.sedan ? 0 : body === BODY.pickup ? PICKUP_MODEL : OTHER_MODEL + PER_BODY * (body - 2))
  + paint + CAR_PAINTS.length * broken;
/** A pickup's model, in a paint (CAR_PAINTS' index). */
export const pickupModel = (paint: number, broken: number = BROKEN.none) => bodyModel(BODY.pickup, paint, broken);
/** A police car's model, its window (BROKEN) and lights (LIGHTS). */
export const policeModel = (broken: number, lights: number) => CIVILIAN + 3 * broken + lights;
/** A model with a front side window broken (BROKEN.left or right), from its intact one. */
export const brokenModel = (model: number, side: number) => {
  if (isPolice(model)) return policeModel(side, (model - CIVILIAN) % 3);
  const body = bodyOf(model);
  return bodyModel(body, (model - bodyModel(body, 0)) % CAR_PAINTS.length, side);
};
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
  grilleWidth?: number;        // the grille's half width, of the body's (0.38 unless said)
  chromeGrille?: number;       // a chrome surround on the grille, and this many chrome bars across it
  chromeRims?: boolean;
  slimGrille?: boolean;        // a slim dark band across the nose, the headlights at its ends; an intake below
  racetrack?: boolean;         // one taillight across the whole tail
  spoiler?: boolean;           // a lip on the trunk's edge
  blackPillars?: boolean;      // every pillar dark: the roof floats over the glass
  fenderVents?: boolean;       // a slot on each front fender, behind the wheel
  sillTrim?: boolean;          // a chrome strip along each side between the wheels
  noseLetters?: string;        // spelled across the nose above the grille, up close
  cladding?: boolean;          // black plastic: flared arches, the sills, the bumpers' feet
  roofRails?: boolean;         // a rail along each side of the roof (the roof that much lower, under the car's height)
  barWidth?: number;           // how thick the chrome grille's bars are, m (0.016 unless said)
  kidneys?: boolean;           // the grille a pair of upright chrome-framed openings either side of the middle
  beltTrim?: boolean;          // a chrome line under the side glass
  tailGlass?: boolean;         // a strip of glass across the tail between the lights
  runningBoards?: boolean;     // a step along each side between the wheels
  paints?: readonly (readonly [Paint, number])[];  // its own eight paints and how common each is (CAR_PAINTS', unless)
  badge?: readonly [string, string];  // its brand and model, on the tail: left and right as seen from behind
}
const SEDAN_LINES: Lines = {
  sill: 0.24, archClear: 0.07, cowl: 0.95, roofFront: -0.05, roofBack: -0.95, deck: -1.65,
  aPillar: 0.25, bPillar: [-0.45, -0.55], cPillar: 0.12, doors: [0.85, -1.2],
  belt: { nose: 0.64, hood: 0.8, cowl: 0.9, deck: 0.98, tail: 0.8 }, roofWidth: 0.72,
  nose: 0.4, tail: 0.42, widest: 0.58, grille: 0.44, badge: ["Toyoka", "Camrey"],
};
/** A pickup's: a long, tall hood, a crew cab, a bed behind its upright rear window (its floor at `bed`). */
const PICKUP_LINES: Lines = {
  sill: 0.42, archClear: 0.06, cowl: 1.15, roofFront: 0.7, roofBack: -0.55, deck: -0.63,
  aPillar: 0.25, bPillar: [0.02, -0.08], cPillar: 0.08, doors: [1.0, -0.6],
  belt: { nose: 1.0, hood: 1.1, cowl: 1.14, deck: 1.2, tail: 1.18 }, roofWidth: 0.82,
  nose: 0.5, tail: 0.55, widest: 0.9, grille: 0.55, bed: 0.82, badge: ["Forde", "F-160"],
};
/** A hatchback's: a short nose, the roof run back nearly to the tail, an upright hatch. */
const HATCHBACK_LINES: Lines = {
  sill: 0.22, archClear: 0.07, cowl: 0.85, roofFront: 0.0, roofBack: -1.55, deck: -1.88,
  aPillar: 0.25, bPillar: [-0.25, -0.35], cPillar: 0.18, doors: [0.75, -0.9],
  belt: { nose: 0.62, hood: 0.78, cowl: 0.88, deck: 0.95, tail: 0.85 }, roofWidth: 0.74,
  nose: 0.38, tail: 0.42, widest: 0.56, grille: 0.42, badge: ["Hondo", "Civvic"],
};
/** A crossover's: the hatchback's lines, taller and raised off the ground. */
const CROSSOVER_LINES: Lines = {
  sill: 0.38, archClear: 0.07, cowl: 0.95, roofFront: 0.1, roofBack: -1.7, deck: -2.06,
  aPillar: 0.28, bPillar: [-0.3, -0.4], cPillar: 0.25, doors: [0.85, -1.0],
  belt: { nose: 0.82, hood: 0.98, cowl: 1.04, deck: 1.08, tail: 1.0 }, roofWidth: 0.78,
  nose: 0.5, tail: 0.55, widest: 0.75, grille: 0.55, badge: ["Toyoka", "RAV5"],
};
/** A big SUV's: a tall square nose, an upright windshield, a long flat roof, the tail straight down. */
const SUV_LINES: Lines = {
  sill: 0.45, archClear: 0.07, cowl: 1.05, roofFront: 0.35, roofBack: -2.2, deck: -2.3,
  aPillar: 0.3, bPillar: [-0.1, -0.22], cPillar: 0.22, doors: [0.95, -1.25],
  belt: { nose: 1.0, hood: 1.12, cowl: 1.16, deck: 1.2, tail: 1.15 }, roofWidth: 0.86,
  nose: 0.55, tail: 0.6, widest: 0.9, grille: 0.55, badge: ["Forde", "Explorator"],
};
/** A minivan's: the windshield's foot well forward over a short hood, raked up to a roof that runs to the tail. */
const MINIVAN_LINES: Lines = {
  sill: 0.3, archClear: 0.07, cowl: 1.45, roofFront: 0.55, roofBack: -2.15, deck: -2.33,
  aPillar: 0.35, bPillar: [0.25, 0.15], cPillar: 0.3, doors: [1.2, -1.0],
  belt: { nose: 0.78, hood: 0.92, cowl: 1.0, deck: 1.02, tail: 0.95 }, roofWidth: 0.82,
  nose: 0.4, tail: 0.45, widest: 0.7, grille: 0.45, badge: ["Dodger", "Grand Caravel"],
};
/** A coupe's: low, the cowl far back behind a long hood, a short roof sloping down a fastback to a short deck. */
const COUPE_LINES: Lines = {
  sill: 0.2, archClear: 0.06, cowl: 0.6, roofFront: -0.35, roofBack: -0.85, deck: -1.75,
  aPillar: 0.3, bPillar: [-0.6, -0.62], cPillar: 0.35, doors: [0.55, -0.75],
  belt: { nose: 0.55, hood: 0.7, cowl: 0.82, deck: 0.88, tail: 0.82 }, roofWidth: 0.68,
  nose: 0.3, tail: 0.38, widest: 0.52, grille: 0.36, badge: ["Forde", "Stallion"],
};
/**
 * The Chrysler 300's (its second generation, 2011 on): a long hood up to a far-back cowl, the beltline high all the
 * way so the side glass is a slit under a low roof, a short upright deck; a tall nose, a wide grille with a chrome
 * surround and bars, chrome wheels.
 */
const CHRYSLER_300_LINES: Lines = {
  sill: 0.27, archClear: 0.05, cowl: 0.78, roofFront: -0.22, roofBack: -1.08, deck: -1.72,
  aPillar: 0.32, bPillar: [-0.5, -0.64], cPillar: 0.26, doors: [0.7, -1.25],
  belt: { nose: 0.84, hood: 0.93, cowl: 1.02, deck: 1.07, tail: 1.0 }, roofWidth: 0.7,
  nose: 0.4, tail: 0.44, widest: 0.74, grille: 0.42,
  grilleWidth: 0.5, chromeGrille: 4, chromeRims: true, badge: ["Christer", "400"],
  paints: [["black", 35], ["white", 14], ["gray", 16], ["silver", 12], ["maroon", 9], ["navy", 6], ["blue", 4], ["champagne", 4]],
};
/**
 * The Dodge Charger's (2015 on), the 300's platform made mean: lower, the roof short and falling away fastback-style
 * to a short deck with a lip; a slim grille across the nose between slim headlights, an intake under it; the
 * "racetrack", one taillight across the whole tail.
 */
const CHARGER_LINES: Lines = {
  sill: 0.25, archClear: 0.05, cowl: 0.75, roofFront: -0.25, roofBack: -0.85, deck: -1.85,
  aPillar: 0.32, bPillar: [-0.5, -0.6], cPillar: 0.3, doors: [0.7, -1.2],
  belt: { nose: 0.74, hood: 0.86, cowl: 0.96, deck: 1.0, tail: 0.96 }, roofWidth: 0.7,
  nose: 0.36, tail: 0.42, widest: 0.7, grille: 0.38,
  slimGrille: true, racetrack: true, spoiler: true, badge: ["Dodger", "Chaser"],
  paints: [["black", 24], ["white", 14], ["gray", 16], ["silver", 12], ["torRed", 11], ["goMango", 7], ["plumCrazy", 6], ["b5Blue", 10]],
};
/**
 * The Range Rover's (2013 to 2021): big, upright and square, short overhangs, a flat clamshell hood, the waist rising a
 * little to the tail under a long flat roof that floats on blacked-out pillars; slim lights and a dark grille between
 * them, the name across the hood's front; a vent on each front fender, chrome along the sills.
 */
const RANGE_ROVER_LINES: Lines = {
  sill: 0.46, archClear: 0.06, cowl: 1.0, roofFront: 0.3, roofBack: -2.05, deck: -2.25,
  aPillar: 0.3, bPillar: [-0.15, -0.27], cPillar: 0.28, doors: [0.9, -1.2],
  belt: { nose: 1.05, hood: 1.1, cowl: 1.13, deck: 1.2, tail: 1.16 }, roofWidth: 0.86,
  nose: 0.55, tail: 0.6, widest: 0.95, grille: 0.55,
  slimGrille: true, blackPillars: true, fenderVents: true, sillTrim: true, noseLetters: "RoveRanger",
  badge: ["Landroamer", "RoveRanger"],
  paints: [["black", 30], ["white", 24], ["gray", 16], ["silver", 10], ["navy", 8], ["racingGreen", 4], ["maroon", 4], ["champagne", 4]],
};
/**
 * The Subaru Crosstrek's (2018 to 2023): a compact hatchback lifted high, a big gap over its tires; black cladding on
 * its flared arches, sills and bumpers, roof rails, a dark grille with a chrome bar across it.
 */
const CROSSTREK_LINES: Lines = {
  sill: 0.42, archClear: 0.08, cowl: 0.9, roofFront: 0.05, roofBack: -1.6, deck: -1.98,
  aPillar: 0.27, bPillar: [-0.3, -0.4], cPillar: 0.22, doors: [0.8, -0.95],
  belt: { nose: 0.86, hood: 1.0, cowl: 1.06, deck: 1.1, tail: 1.02 }, roofWidth: 0.76,
  nose: 0.52, tail: 0.56, widest: 0.8, grille: 0.58,
  grilleWidth: 0.34, chromeGrille: 1, cladding: true, roofRails: true, badge: ["Subaroo", "Crosstrack"],
  paints: [
    ["sunshineOrange", 14], ["khaki", 16], ["horizonBlue", 12], ["plasmaYellow", 8], ["white", 15], ["black", 12], ["gray", 13], ["red", 10],
  ],
};
/**
 * The BMW X5's (2014 to 2018): a long-hooded, tall but sporty SUV; the twin kidney grille in chrome between angled
 * headlights, chrome under the side glass, big wheels.
 */
const X5_LINES: Lines = {
  sill: 0.45, archClear: 0.06, cowl: 0.95, roofFront: 0.25, roofBack: -1.85, deck: -2.2,
  aPillar: 0.3, bPillar: [-0.2, -0.3], cPillar: 0.3, doors: [0.9, -1.15],
  belt: { nose: 0.98, hood: 1.06, cowl: 1.1, deck: 1.15, tail: 1.1 }, roofWidth: 0.82,
  nose: 0.5, tail: 0.58, widest: 0.9, grille: 0.52,
  grilleWidth: 0.26, kidneys: true, beltTrim: true, badge: ["WMB", "V5"],
  paints: [["black", 26], ["white", 22], ["gray", 16], ["silver", 12], ["navy", 10], ["carbonBlack", 6], ["maroon", 4], ["champagne", 4]],
};
/**
 * The Toyota Prius's (2010 to 2015): a wedge. A low nose under a long windshield raked up to a roof that peaks over
 * the front seats and slopes all the way back to a high, chopped tail; a strip of glass across the tail between the
 * lights; a small grille.
 */
const PRIUS_LINES: Lines = {
  sill: 0.22, archClear: 0.07, cowl: 1.25, roofFront: 0.0, roofBack: -0.6, deck: -2.02,
  aPillar: 0.3, bPillar: [-0.25, -0.35], cPillar: 0.3, doors: [0.85, -1.0],
  belt: { nose: 0.62, hood: 0.76, cowl: 0.84, deck: 0.98, tail: 0.92 }, roofWidth: 0.74,
  nose: 0.36, tail: 0.45, widest: 0.58, grille: 0.38,
  grilleWidth: 0.3, tailGlass: true, badge: ["Toyoka", "Pious"],
  paints: [["white", 26], ["silver", 20], ["gray", 16], ["black", 12], ["blue", 9], ["seaGlass", 7], ["red", 6], ["champagne", 4]],
};
/**
 * The Chevrolet Tahoe's (2015 to 2020): a big square body on a frame, the hood high and flat, upright everywhere; a
 * tall grille split by one thick chrome bar, steps along the sides, roof rails. The Suburban is the same, longer
 * (SUBURBAN_LINES).
 */
const TAHOE_LINES: Lines = {
  sill: 0.5, archClear: 0.06, cowl: 1.1, roofFront: 0.35, roofBack: -2.25, deck: -2.34,
  aPillar: 0.3, bPillar: [-0.05, -0.18], cPillar: 0.25, doors: [1.0, -1.15],
  belt: { nose: 1.15, hood: 1.2, cowl: 1.22, deck: 1.25, tail: 1.22 }, roofWidth: 0.86,
  nose: 0.6, tail: 0.62, widest: 0.98, grille: 0.6,
  grilleWidth: 0.55, chromeGrille: 1, barWidth: 0.08, runningBoards: true, roofRails: true, badge: ["Chevronet", "Tahoma"],
  paints: [["black", 28], ["white", 20], ["gray", 14], ["silver", 12], ["navy", 8], ["maroon", 8], ["champagne", 6], ["racingGreen", 4]],
};
/** The Chevrolet Suburban's: the Tahoe's, half a meter longer behind the doors. */
const SUBURBAN_LINES: Lines = { ...TAHOE_LINES, roofBack: -2.5, deck: -2.6, doors: [1.0, -1.25], badge: ["Chevronet", "Exurban"] };
const BODY_LINES: readonly Lines[] = [
  SEDAN_LINES, PICKUP_LINES, HATCHBACK_LINES, CROSSOVER_LINES, SUV_LINES, MINIVAN_LINES, COUPE_LINES, CHRYSLER_300_LINES,
  CHARGER_LINES, RANGE_ROVER_LINES, CROSSTREK_LINES, X5_LINES, PRIUS_LINES, TAHOE_LINES, SUBURBAN_LINES,
];

/** A body's eight paints (its models' paint slots, in order) and how common each is. */
export function bodyPaints(body: number): readonly (readonly [Paint, number])[] {
  return BODY_LINES[body]!.paints ?? CAR_PAINTS.map((p, i) => [p, PAINT_WEIGHTS[i]!] as const);
}

/** Every car model (CAR_MODEL_COUNT of them, in their order), from each body's shape (BODIES' order: sim's BODY_SPECS). */
export function carMeshes(shapes: readonly CarShape[]): ModelMesh[] {
  return allMeshes(shapes, false);
}

/** The same, finer: for up close. */
export function carFineMeshes(shapes: readonly CarShape[]): ModelMesh[] {
  return allMeshes(shapes, true);
}

function allMeshes(shapes: readonly CarShape[], fine: boolean): ModelMesh[] {
  const windows = [BROKEN.none, BROKEN.left, BROKEN.right];
  const body = (k: number) =>
    windows.flatMap((broken) => CAR_PAINTS.map((_, paint) => bodyMesh(shapes[k]!, BODY_LINES[k]!, paint, broken, undefined, fine)));
  return [
    ...body(BODY.sedan),
    ...windows.flatMap((broken) =>
      [LIGHTS.off, LIGHTS.red, LIGHTS.blue].map((lights) => bodyMesh(shapes[0]!, SEDAN_LINES, 0, broken, lights, fine))),
    ...BODIES.slice(1).flatMap((_, i) => body(i + 1)),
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

/** A body lofted along its lines (see the file's notes), and all on it; `fine`, the up-close one. */
function bodyMesh(s: CarShape, S: Lines, paint: number, broken: number, lights?: number, fine = false): ModelMesh {
  const police = lights !== undefined;
  paint = police ? SWATCH.policeBlack : paintSwatch(S.paints?.[paint]?.[0] ?? CAR_PAINTS[paint]!);  // the slot's swatch
  const b = new Builder(PALETTE_SIZE), W = s.width / 2, [yF, yR] = [s.length / 2, -s.length / 2];
  const [axleF, axleR, r] = [s.wheelbase / 2, -s.wheelbase / 2, s.wheelRadius];

  // The profiles, as (y, value) from front to back: piecewise linear between.
  const arch = (axle: number): [number, number][] => {
    const R = r + S.archClear;
    const degs = fine ? [-12, 8, 30, 50, 70, 90, 110, 130, 150, 172, 192] : [-12, 30, 70, 110, 150, 192];
    return degs.map((deg) => [axle + R * Math.cos((deg * Math.PI) / 180), r + R * Math.sin((deg * Math.PI) / 180)]);
  };
  const smooth = (p: [number, number][]) => (fine ? chaikin(chaikin(p)) : p);
  const sill: [number, number][] = [[yF, S.nose], [yF - 0.15, S.sill], ...arch(axleF), ...arch(axleR), [yR + 0.15, S.sill + 0.02], [yR, S.tail]];
  const belt = smooth([
    [yF, S.belt.nose], [yF - 0.25, S.belt.hood], [S.cowl, S.belt.cowl], [S.deck, S.belt.deck], [yR + 0.2, S.belt.deck], [yR, S.belt.tail],
  ]);
  const RAILS = 0.05, roof = s.height - (S.roofRails ? RAILS : 0);  // m: rails stand on the roof, up to the car's height
  const cabin = smooth([[S.cowl, S.belt.cowl], [S.roofFront, roof], [S.roofBack, roof - 0.03], [S.deck, S.belt.deck]]);
  const roofWidth = smooth([[S.cowl, 0.95 * W], [S.roofFront, S.roofWidth * W], [S.roofBack, S.roofWidth * W], [S.deck, 0.95 * W]]);
  const at = (p: [number, number][], y: number) => {
    if (y >= p[0]![0]) return p[0]![1];
    for (let i = 1; i < p.length; i++) {
      const [y0, v0] = p[i - 1]!, [y1, v1] = p[i]!;
      if (y >= y1) return y0 === y1 ? v1 : v0 + ((v1 - v0) * (y - y0)) / (y1 - y0);
    }
    return p.at(-1)![1];
  };
  const inCabin = (y: number) => y <= S.cowl && y >= S.deck;
  const top = (y: number) => (inCabin(y) ? Math.max(at(cabin, y), at(belt, y)) : at(belt, y));
  const topWidth = (y: number) => (inCabin(y) ? at(roofWidth, y) : 0.95 * W);
  // Up close the nose and the tail pinch in plan: the last PINCH m of each end narrows, rounding, to 92%.
  const PINCH = 0.35;
  const pinch = (y: number) => {
    if (!fine) return 1;
    const t = Math.max(0, (Math.abs(y) - (s.length / 2 - PINCH)) / PINCH);
    return 1 - 0.08 * t * t;
  };

  // The stations: every bend of every profile, and the pillars' edges; up close, the pinches' too.
  const pillars = [S.cowl - S.aPillar, ...S.bPillar, S.roofBack + S.cPillar];
  const pinches = fine ? [0.25, 0.5, 0.75, 0.9].flatMap((t) => [yF - PINCH * (1 - t), yR + PINCH * (1 - t)]) : [];
  const ys = [...new Set([...sill, ...belt, ...cabin].map(([y]) => y).concat(pillars, S.doors, pinches))]
    .filter((y) => y <= yF && y >= yR).sort((a, b) => b - a);
  type V3 = [number, number, number];
  // The ring at y: right side bottom to top, then left side top to bottom; each edge (from point e to e + 1, the last
  // back to the first) tagged with what it is: a side, the greenhouse's side (glass unless a pillar), the roof (or
  // the hood's and the trunk's top), the bottom.
  type Tag = "side" | "glass" | "roof" | "bottom";
  const TAGS: readonly Tag[] = fine
    ? ["side", "side", "side", "side", "glass", "roof", "roof", "roof", "glass", "side", "side", "side", "side", "bottom"]
    : ["side", "side", "glass", "roof", "glass", "side", "side", "bottom"];
  const ring = (y: number): V3[] => {
    const zs = at(sill, y), zb = at(belt, y), zm = Math.max(zs + 0.04, Math.min(S.widest, zb - 0.1)), zt = top(y), wt = topWidth(y);
    const k = pinch(y);
    if (!fine) {
      return [[0.93 * W, y, zs], [W, y, zm], [0.95 * W, y, zb], [wt, y, zt], [-wt, y, zt], [-0.95 * W, y, zb], [-W, y, zm], [-0.93 * W, y, zs]];
    }
    // Rounded: a tuck under the widest line, a shoulder over it; the roof's edge eased down to the side glass.
    const ease = Math.min(0.05, 0.4 * (zt - zb));
    const right: V3[] = [
      [0.93 * W, y, zs], [0.985 * W, y, zs + 0.4 * (zm - zs)], [W, y, zm], [0.985 * W, y, zm + 0.6 * (zb - zm)], [0.95 * W, y, zb],
      [wt, y, zt - ease], [wt - 1.2 * ease, y, zt],
    ];
    const pts = [...right, ...right.slice().reverse().map(([x, yy, z]): V3 => [-x, yy, z])];
    return pts.map(([x, yy, z]): V3 => [k * x, yy, z]);
  };
  const N = TAGS.length;
  const sideOf = (e: number) => (e < N / 2 ? 1 : -1);  // the right side's edges come first
  const glassSide = (y: number) => y < pillars[0]! && y > pillars[3]! && !(y < S.bPillar[0]! && y > S.bPillar[1]!);
  const glassTop = (y: number) => (y < S.cowl && y > S.roofFront) || (y < S.roofBack && y > S.deck);
  // The broken window: the front side glass on the side asked.
  const shattered = (e: number, y: number) =>
    y > S.bPillar[0]! && ((broken === BROKEN.right && sideOf(e) > 0) || (broken === BROKEN.left && sideOf(e) < 0));
  // A police car's white: its doors (the sides below the windows, between the door lines) and its roof.
  const white = (e: number, y: number) =>
    police && ((TAGS[e] === "side" && y < S.doors[0]! && y > S.doors[1]!) || (TAGS[e] === "roof" && y < S.roofFront && y > S.roofBack));
  const swatch = (e: number, y: number) => {
    const t = TAGS[e]!;
    return t === "bottom" ? SWATCH.dark : t === "glass" && glassSide(y) ? SWATCH.glass
      : t === "glass" && S.blackPillars ? SWATCH.dark
      : t === "roof" && glassTop(y) ? SWATCH.glass : white(e, y) ? SWATCH.policeWhite : paint;
  };
  for (let i = 0; i + 1 < ys.length; i++) {
    const [a, c] = [ring(ys[i]!), ring(ys[i + 1]!)], ym = (ys[i]! + ys[i + 1]!) / 2;
    for (let e = 0; e < N; e++) {
      if (S.bed !== undefined && TAGS[e] === "roof" && ym < S.deck) continue;  // the bed: open
      if (TAGS[e] === "glass" && glassSide(ym) && shattered(e, ym)) continue;  // the broken window: gone
      b.quad(a[e]!, a[(e + 1) % N]!, c[(e + 1) % N]!, c[e]!, swatch(e, ym));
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
    const p = ring(y), mid: V3 = [0, y, p.reduce((z, q) => z + q[2], 0) / N];
    for (let e = 0; e < N; e++) b.tri(mid, p[e]!, p[(e + 1) % N]!, paint);
  }
  const face = (y: number, x0: number, x1: number, z0: number, z1: number, sw: number) =>
    b.quad([x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], sw);
  const noseTop = at(belt, yF), tailTop = at(belt, yR), kF = pinch(yF), kR = pinch(yR);
  const gw = S.grilleWidth ?? 0.38, lampIn = Math.max(0.45, gw + 0.05);
  for (const side of [1, -1]) {
    if (!S.slimGrille) face(yF + 0.005, side * lampIn * W * kF, side * 0.86 * W * kF, noseTop - 0.13, noseTop - 0.03, SWATCH.headlight);
    if (!S.racetrack) face(yR - 0.005, side * 0.5 * W * kR, side * 0.88 * W * kR, tailTop - 0.14, tailTop - 0.04, SWATCH.taillight);
  }
  if (S.slimGrille) {
    // A dark band across the nose's top, slim headlights over its ends; an intake low in the bumper.
    face(yF + 0.005, -0.86 * W * kF, 0.86 * W * kF, noseTop - 0.14, noseTop - 0.05, SWATCH.dark);
    for (const side of [1, -1]) face(yF + 0.01, side * 0.58 * W * kF, side * 0.86 * W * kF, noseTop - 0.12, noseTop - 0.06, SWATCH.headlight);
    face(yF + 0.005, -0.6 * W * kF, 0.6 * W * kF, S.grille, S.grille + 0.12, SWATCH.dark);
  }
  if (S.racetrack) face(yR - 0.005, -0.9 * W * kR, 0.9 * W * kR, tailTop - 0.12, tailTop - 0.05, SWATCH.taillight);
  if (S.tailGlass) face(yR - 0.006, -0.48 * W * kR, 0.48 * W * kR, tailTop - 0.15, tailTop - 0.03, SWATCH.glass);
  if (S.beltTrim) {
    // Chrome along the beltline under the side glass, following it from the A pillar to the last one.
    const inGlass = ys.filter((y) => y <= pillars[0]! && y >= pillars[3]!);
    for (let i = 0; i + 1 < inGlass.length; i++) {
      const [ya, yb] = [inGlass[i]!, inGlass[i + 1]!], [za, zb] = [at(belt, ya), at(belt, yb)];
      for (const side of [1, -1]) {
        const x = side * 0.958 * W;
        b.quad([x, ya, za - 0.018], [x, yb, zb - 0.018], [x, yb, zb + 0.008], [x, ya, za + 0.008], SWATCH.chrome);
      }
    }
  }
  if (S.runningBoards) {
    // A dark step along each side between the wheels, below the sill.
    const R = r + S.archClear, [y0, y1] = [axleR + R + 0.05, axleF - R - 0.05];
    for (const side of [1, -1]) {
      const [xa, xb] = [side * 0.88 * W, side * (W + 0.06)];
      b.box(Math.min(xa, xb), Math.max(xa, xb), y0, y1, S.sill - 0.15, S.sill - 0.1, SWATCH.dark);
    }
  }
  if (S.spoiler) b.box(-0.8 * W * kR, 0.8 * W * kR, yR + 0.02, yR + 0.16, tailTop + 0.03, tailTop + 0.06, paint);
  // Chrome letters on an end face (y), centered on x, their top at z1, a pixel px; reading left to right as seen from
  // that end (from behind, toward +x; from the front, toward −x).
  const letters = (text: string, x: number, z1: number, y: number, px: number) => {
    const dir = y > 0 ? -1 : 1, x0 = x - (dir * px * textColumns(text)) / 2;
    for (const [c, r, n] of textRuns(text)) {
      const [xa, xb, za, zb] = [x0 + dir * c * px, x0 + dir * (c + n) * px, z1 - (r + 1) * px, z1 - r * px];
      b.quad([xa, y, za], [xb, y, za], [xb, y, zb], [xa, y, zb], SWATCH.chrome);
    }
  };
  if (fine && S.badge) {
    // The badges: BADGE m tall (a pixel a seventh of that), centered on each half of the tail below the lights,
    // narrower if a name is too long for its half. Seen from behind, the car's left (x < 0) is on the left.
    const BADGE = 0.05, half = 0.8 * W * kR;
    S.badge.forEach((text, i) => {
      const px = Math.min(BADGE / GLYPH_H, (0.8 * half) / Math.max(1, textColumns(text)));
      letters(text, i === 0 ? -half / 2 : half / 2, tailTop - 0.2, yR - 0.006, px);
    });
  }
  // Spelled across the nose's top edge, over the grille: as tall as fits above it.
  if (fine && S.noseLetters) letters(S.noseLetters, 0, noseTop - 0.006, yF + 0.006, Math.min(0.036 / GLYPH_H, (1.2 * W) / textColumns(S.noseLetters)));
  if (S.fenderVents) {
    // A dark slot on each front fender behind the wheel, chrome above it.
    const [y0, y1, z] = [axleF - r - S.archClear - 0.38, axleF - r - S.archClear - 0.1, S.widest];
    for (const side of [1, -1]) {
      const [xa, xb] = [side * 0.995 * W, side * (W + 0.012)];
      b.box(Math.min(xa, xb), Math.max(xa, xb), y0, y1, z - 0.05, z + 0.01, SWATCH.dark);
      b.box(Math.min(xa, xb), Math.max(xa, xb), y0, y1, z + 0.01, z + 0.025, SWATCH.chrome);
    }
  }
  if (S.sillTrim) {
    // Chrome along each side's foot between the arches.
    const [y0, y1, z] = [axleR + r + S.archClear, axleF - r - S.archClear, S.sill + 0.04];
    for (const side of [1, -1]) {
      const [xa, xb] = [side * 0.94 * W, side * 0.975 * W];
      b.box(Math.min(xa, xb), Math.max(xa, xb), y0, y1, z, z + 0.05, SWATCH.chrome);
    }
  }
  if (S.cladding) {
    // Black plastic: a flare FLARE wide around each arch, standing proud of the side; along each sill between them; a
    // band across the foot of each bumper.
    const FLARE = 0.07, R = r + S.archClear, n = fine ? 12 : 6;
    for (const axle of [axleF, axleR]) {
      for (const side of [1, -1]) {
        const x = side * (W + 0.012);
        const pt = (k: number, rr: number): V3 => {
          const a = ((-12 + (204 * k) / n) * Math.PI) / 180;
          return [x, axle + rr * Math.cos(a), r + rr * Math.sin(a)];
        };
        for (let k = 0; k < n; k++) b.quad(pt(k, R), pt(k + 1, R), pt(k + 1, R + FLARE), pt(k, R + FLARE), SWATCH.dark);
      }
    }
    const [y0, y1] = [axleR + R, axleF - R];
    for (const side of [1, -1]) {
      const [xa, xb] = [side * 0.92 * W, side * (W + 0.005)];
      b.box(Math.min(xa, xb), Math.max(xa, xb), y0, y1, S.sill - 0.02, S.sill + 0.11, SWATCH.dark);
    }
    face(yF + 0.004, -0.9 * W * kF, 0.9 * W * kF, S.nose, S.nose + 0.14, SWATCH.dark);
    face(yR - 0.004, -0.9 * W * kR, 0.9 * W * kR, S.tail, S.tail + 0.14, SWATCH.dark);
  }
  if (S.roofRails) {
    // Two dark rails along the roof's flat, standing on it up to the car's height.
    const x = 0.8 * S.roofWidth * W;
    for (const side of [1, -1]) {
      b.box(side * x - 0.025, side * x + 0.025, S.roofBack + 0.05, S.roofFront - 0.05, roof - 0.04, s.height, SWATCH.dark);
    }
  }
  const [gx, g0, g1] = [gw * W * kF, S.grille, noseTop - 0.05];
  if (S.slimGrille) {
    // Drawn above.
  } else if (S.kidneys) {
    // Two upright openings either side of the middle, each dark in a chrome frame standing proud; an intake below.
    const [x0, z0, z1] = [0.025, noseTop - 0.25, noseTop - 0.04];
    for (const side of [1, -1]) {
      const [xa, xb] = [side * x0, side * gx];
      b.box(Math.min(xa, xb) - 0.015, Math.max(xa, xb) + 0.015, yF - 0.02, yF + 0.025, z0 - 0.015, z1 + 0.015, SWATCH.chrome);
      face(yF + 0.03, Math.min(xa, xb), Math.max(xa, xb), z0, z1, SWATCH.dark);
    }
    face(yF + 0.005, -0.6 * W * kF, 0.6 * W * kF, S.grille, S.grille + 0.12, SWATCH.dark);
  } else if (S.chromeGrille === undefined) face(yF + 0.005, -gx, gx, g0, g1, SWATCH.dark);
  else {
    // Standing proud of the nose: a chrome surround, the dark grille inside it, chrome bars across.
    b.box(-gx - 0.03, gx + 0.03, yF - 0.02, yF + 0.025, g0 - 0.03, g1 + 0.03, SWATCH.chrome);
    face(yF + 0.03, -gx, gx, g0, g1, SWATCH.dark);
    const bar = (S.barWidth ?? 0.016) / 2;
    for (let k = 1; k <= S.chromeGrille; k++) {
      const z = g0 + ((g1 - g0) * k) / (S.chromeGrille + 1);
      b.box(-gx - (bar > 0.02 ? 0.03 : 0), gx + (bar > 0.02 ? 0.03 : 0), yF + 0.025, yF + 0.04, z - bar, z + bar, SWATCH.chrome);
    }
  }
  // Mirrors, at the windshield's foot.
  for (const side of [1, -1]) {
    const x0 = side * 0.93 * W, x1 = side * (W + 0.14), zb = S.belt.cowl;
    b.box(Math.min(x0, x1), Math.max(x0, x1), S.cowl - 0.25, S.cowl - 0.15, zb + 0.04, zb + 0.16, paint);
  }
  const rim = S.chromeRims ? SWATCH.chrome : SWATCH.rim;
  for (const y of [axleF, axleR]) for (const side of [1, -1]) wheel(b, side * (s.track / 2), y, r, s.wheelWidth, side, fine ? 24 : 14, rim);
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

/** A profile with its corners cut (Chaikin): each segment's quarter points instead of its ends, the ends kept. */
function chaikin(p: [number, number][]): [number, number][] {
  const out: [number, number][] = [p[0]!];
  for (let i = 0; i + 1 < p.length; i++) {
    const [a, c] = [p[i]!, p[i + 1]!];
    if (a[0] === c[0]) continue;  // a step (a vertical edge): kept as it is
    out.push([0.75 * a[0] + 0.25 * c[0], 0.75 * a[1] + 0.25 * c[1]], [0.25 * a[0] + 0.75 * c[0], 0.25 * a[1] + 0.75 * c[1]]);
  }
  out.push(p.at(-1)!);
  return out;
}

/** A round wheel on an axle along x at (x, y), its radius r, w wide, of n segments: a tire, its outer face (toward `side`) a rim. */
function wheel(b: Builder, x: number, y: number, r: number, w: number, side: number, n: number, rim: number): void {
  const [xi, xo] = [x - (side * w) / 2, x + (side * w) / 2];
  const pt = (xx: number, k: number, rr: number): [number, number, number] => {
    const a = Math.PI / 2 + (2 * Math.PI * k) / n;  // a point straight down, on the ground
    return [xx, y + rr * Math.cos(a), r + rr * Math.sin(a)];
  };
  for (let k = 0; k < n; k++) {
    b.quad(pt(xi, k, r), pt(xi, k + 1, r), pt(xo, k + 1, r), pt(xo, k, r), SWATCH.tire);
    // The sidewall out to the rim, and the rim, a little in from the face.
    b.quad(pt(xo, k, r), pt(xo, k + 1, r), pt(xo, k + 1, 0.62 * r), pt(xo, k, 0.62 * r), SWATCH.tire);
    b.tri([xo - side * 0.02, y, r], pt(xo, k, 0.62 * r), pt(xo, k + 1, 0.62 * r), rim);
  }
}
