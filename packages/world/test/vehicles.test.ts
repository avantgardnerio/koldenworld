import { describe, expect, it } from "vitest";
import {
  BODIES, BODY, bodyModel, bodyOf, bodyPaints, CAR_PAINTS, CAR_PALETTE_SIZE, buildRoadGraph, enuFrame, enuProjection, enuUnprojection, BROKEN, brokenModel, CAR_MODEL_COUNT, carFineMeshes, carMeshes, isPickup, isPolice, pickupModel, LIGHTS, policeModel, POLICE_MODEL, withLights, laneGeometry, lanePoint, placeVehicles, VEHICLE_MODELS,
  type RoadWayInput,
} from "../src/index.ts";

const SHAPE = { length: 4.8, width: 1.83, height: 1.45, wheelbase: 2.8, track: 1.58, wheelRadius: 0.33, wheelWidth: 0.22 };
const PICKUP_SHAPE = { length: 5.6, width: 2.0, height: 1.9, wheelbase: 3.6, track: 1.72, wheelRadius: 0.4, wheelWidth: 0.27 };
/** The other bodies (BODIES from the hatchback on): sim's specs' sizes. */
const OTHER_SHAPES = [
  { length: 4.2, width: 1.78, height: 1.45, wheelbase: 2.6, track: 1.54, wheelRadius: 0.31, wheelWidth: 0.2 },
  { length: 4.6, width: 1.85, height: 1.68, wheelbase: 2.68, track: 1.6, wheelRadius: 0.35, wheelWidth: 0.23 },
  { length: 5.1, width: 2.0, height: 1.88, wheelbase: 2.95, track: 1.7, wheelRadius: 0.39, wheelWidth: 0.26 },
  { length: 5.15, width: 1.98, height: 1.76, wheelbase: 3.03, track: 1.7, wheelRadius: 0.35, wheelWidth: 0.23 },
  { length: 4.5, width: 1.9, height: 1.25, wheelbase: 2.55, track: 1.6, wheelRadius: 0.34, wheelWidth: 0.26 },
  { length: 5.04, width: 1.9, height: 1.48, wheelbase: 3.05, track: 1.62, wheelRadius: 0.36, wheelWidth: 0.24 },
  { length: 5.04, width: 1.9, height: 1.46, wheelbase: 3.05, track: 1.62, wheelRadius: 0.36, wheelWidth: 0.25 },
  { length: 5.0, width: 1.98, height: 1.84, wheelbase: 2.92, track: 1.69, wheelRadius: 0.4, wheelWidth: 0.27 },
  { length: 4.48, width: 1.8, height: 1.62, wheelbase: 2.67, track: 1.55, wheelRadius: 0.35, wheelWidth: 0.23 },
  { length: 4.92, width: 1.94, height: 1.76, wheelbase: 2.93, track: 1.64, wheelRadius: 0.38, wheelWidth: 0.27 },
  { length: 4.48, width: 1.75, height: 1.49, wheelbase: 2.7, track: 1.53, wheelRadius: 0.31, wheelWidth: 0.2 },
  { length: 5.18, width: 2.04, height: 1.89, wheelbase: 2.95, track: 1.74, wheelRadius: 0.4, wheelWidth: 0.28 },
  { length: 5.7, width: 2.04, height: 1.89, wheelbase: 3.3, track: 1.74, wheelRadius: 0.4, wheelWidth: 0.28 },
];

describe("sedanMesh", () => {
  const meshes = carMeshes([SHAPE, PICKUP_SHAPE, ...OTHER_SHAPES]);
  const bounds = (m: { positions: Float32Array }) => {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < m.positions.length; i++) {
      lo[i % 3] = Math.min(lo[i % 3]!, m.positions[i]!);
      hi[i % 3] = Math.max(hi[i % 3]!, m.positions[i]!);
    }
    return { lo, hi };
  };

  it("makes one per model (each paint, intact and with either front window broken), its shape's size, tires on z = 0", () => {
    expect(meshes).toHaveLength(CAR_MODEL_COUNT);
    expect(CAR_MODEL_COUNT).toBe(3 * VEHICLE_MODELS.length * BODIES.length + 9);  // every body; the police car's 3 windows × 3 lights
    for (const m of meshes.slice(0, 3 * VEHICLE_MODELS.length)) {
      const { lo, hi } = bounds(m);
      expect(hi[1]! - lo[1]!).toBeCloseTo(SHAPE.length, 1);  // lights stand 5 mm proud
      expect(hi[0]! - lo[0]!).toBeLessThan(SHAPE.width + 0.35);  // mirrors stick out
      expect(hi[0]! - lo[0]!).toBeGreaterThan(SHAPE.width - 0.01);
      expect(lo[2]!).toBeCloseTo(0, 3);
      expect(hi[2]!).toBeCloseTo(SHAPE.height, 3);
    }
  });

  it("has a pickup, its shape's size, its bed open: a floor down in it, below its rails", () => {
    for (let paint = 0; paint < VEHICLE_MODELS.length; paint++) {
      const m = meshes[pickupModel(paint)]!, { lo, hi } = bounds(m);
      expect(hi[1]! - lo[1]!).toBeCloseTo(PICKUP_SHAPE.length, 1);
      expect(hi[2]!).toBeCloseTo(PICKUP_SHAPE.height, 3);
      expect(lo[2]!).toBeCloseTo(0, 3);
    }
    // Nothing level over the bed's middle above its rails' height (it's open), and a floor below them.
    const m = meshes[pickupModel(0)]!, ys: number[] = [];
    for (let i = 0; i < m.positions.length; i += 9) {
      const [z0, z1, z2] = [m.positions[i + 2]!, m.positions[i + 5]!, m.positions[i + 8]!];
      const [x, y] = [0, 1].map((k) => (m.positions[i + k]! + m.positions[i + 3 + k]! + m.positions[i + 6 + k]!) / 3);
      if (Math.abs(x!) < 0.5 && y! < -1 && y! > -2.5 && z0 === z1 && z1 === z2) ys.push(z0);
    }
    expect(ys.some((z) => z > 1.1)).toBe(false);
    expect(ys.some((z) => z > 0.7 && z < 0.9)).toBe(true);
    expect(isPickup(pickupModel(3))).toBe(true);
    expect(isPolice(pickupModel(3))).toBe(false);
    expect(brokenModel(pickupModel(3), BROKEN.left)).toBe(pickupModel(3, BROKEN.left));
  });

  it("has every other body, its shape's size, tires on z = 0, its own broken windows", () => {
    OTHER_SHAPES.forEach((shape, i) => {
      const body = i + 2;
      for (let paint = 0; paint < VEHICLE_MODELS.length; paint++) {
        const model = bodyModel(body, paint), { lo, hi } = bounds(meshes[model]!);
        expect(bodyOf(model)).toBe(body);
        expect(hi[1]! - lo[1]!).toBeCloseTo(shape.length, 1);
        expect(hi[2]!).toBeCloseTo(shape.height, 3);
        expect(lo[2]!).toBeCloseTo(0, 3);
        expect(isPickup(model) || isPolice(model)).toBe(false);
        expect(brokenModel(model, BROKEN.right)).toBe(bodyModel(body, paint, BROKEN.right));
      }
    });
    expect(bodyOf(policeModel(BROKEN.none, LIGHTS.off))).toBe(BODY.sedan);
    expect(bodyOf(pickupModel(5))).toBe(BODY.pickup);
    expect(meshes).toHaveLength(bodyModel(BODIES.length - 1, VEHICLE_MODELS.length - 1, BROKEN.right) + 1);
  });

  it("has every model finer for up close: the same size, tires on z = 0, more triangles", () => {
    const fine = carFineMeshes([SHAPE, PICKUP_SHAPE, ...OTHER_SHAPES]);
    expect(fine).toHaveLength(CAR_MODEL_COUNT);
    for (const [i, shape] of [SHAPE, PICKUP_SHAPE, ...OTHER_SHAPES].entries()) {
      const model = bodyModel(i, 0), { lo, hi } = bounds(fine[model]!);
      expect(hi[1]! - lo[1]!).toBeCloseTo(shape.length, 1);
      expect(hi[2]!).toBeCloseTo(shape.height, 1);  // the roof's corners cut take a centimeter off it
      expect(lo[2]!).toBeCloseTo(0, 3);
      expect(fine[model]!.indices.length).toBeGreaterThan(1.5 * meshes[model]!.indices.length);
    }
  });

  it("badges a signature model's tail up close: chrome letters on either side, behind it; none from afar", () => {
    const shapes = [SHAPE, PICKUP_SHAPE, ...OTHER_SHAPES], model = bodyModel(BODY.chrysler300, 0);
    const behind = (m: { positions: Float32Array; uvs: Float32Array }) => {
      const tail = -OTHER_SHAPES[BODY.chrysler300 - 2]!.length / 2, xs: number[] = [];
      for (let i = 0; i < m.positions.length / 3; i++) {
        const chrome = Math.round(m.uvs[2 * i]! * CAR_PALETTE_SIZE - 0.5) === 21;
        if (chrome && m.positions[3 * i + 1]! < tail - 0.004) xs.push(m.positions[3 * i]!);
      }
      return xs;
    };
    const xs = behind(carFineMeshes(shapes)[model]!);
    expect(xs.some((x) => x < -0.2)).toBe(true);  // the brand, on the left seen from behind
    expect(xs.some((x) => x > 0.2)).toBe(true);   // the model, on the right
    expect(behind(meshes[model]!)).toHaveLength(0);
  });

  it("paints a signature model in its own colors, each slot its own, the common ones where it shares them", () => {
    const swatches = (m: { uvs: Float32Array }) =>
      new Set(Array.from({ length: m.uvs.length / 2 }, (_, i) => Math.round(m.uvs[2 * i]! * CAR_PALETTE_SIZE - 0.5)));
    const paints = bodyPaints(BODY.crosstrek);
    expect(paints).toHaveLength(VEHICLE_MODELS.length);
    expect(paints.map(([p]) => p)).toContain("sunshineOrange");
    const orange = swatches(meshes[bodyModel(BODY.crosstrek, paints.findIndex(([p]) => p === "sunshineOrange"))]!);
    const white = swatches(meshes[bodyModel(BODY.crosstrek, paints.findIndex(([p]) => p === "white"))]!);
    expect([...orange].some((s) => s >= 22)).toBe(true);  // a model color, past the common swatches
    expect(white.has(0)).toBe(true);                       // the common white
    expect(bodyPaints(BODY.sedan).map(([p]) => p)).toEqual([...CAR_PAINTS]);
  });

  it("has a police car: black and white, a light bar dark or flashing, its own broken windows", () => {
    const sw = (m: { uvs: Float32Array }) => new Set(Array.from({ length: m.uvs.length / 2 }, (_, i) => Math.round(m.uvs[2 * i]! * CAR_PALETTE_SIZE - 0.5)));
    const [off, red, blue] = [LIGHTS.off, LIGHTS.red, LIGHTS.blue].map((l) => sw(meshes[policeModel(BROKEN.none, l)]!));
    expect(isPolice(POLICE_MODEL)).toBe(true);
    expect(isPolice(0)).toBe(false);
    expect(off.has(16) || off.has(18)).toBe(false);  // nothing lit
    expect(red.has(16) && !red.has(18)).toBe(true);
    expect(blue.has(18) && !blue.has(16)).toBe(true);
    expect(off.has(19) && off.has(20)).toBe(true);  // white and black
    expect(brokenModel(policeModel(BROKEN.none, LIGHTS.red), BROKEN.left)).toBe(policeModel(BROKEN.left, LIGHTS.red));
    expect(withLights(policeModel(BROKEN.right, LIGHTS.off), LIGHTS.blue)).toBe(policeModel(BROKEN.right, LIGHTS.blue));
    expect(withLights(3, LIGHTS.blue)).toBe(3);
  });

  it("stays under the old Kenney sedan's 2,032 triangles", () => {
    expect(meshes[0]!.indices.length / 3).toBeLessThan(2032);
  });

  it("breaks a front window out, on the side asked, the rest of the glass intact", () => {
    const swatches = (m: { uvs: Float32Array }) => Array.from({ length: m.uvs.length / 2 }, (_, i) => Math.round(m.uvs[2 * i]! * CAR_PALETTE_SIZE - 0.5));
    // Glass corners (swatch 8) on one side (x < 0: the left; x > 0: the right).
    const glass = (m: { uvs: Float32Array; positions: Float32Array }, side: number) =>
      swatches(m).filter((s, i) => s === 8 && Math.sign(m.positions[3 * i]!) === side).length;
    const [intact, left, right] = [meshes[0]!, meshes[brokenModel(0, BROKEN.left)]!, meshes[brokenModel(0, BROKEN.right)]!];
    expect(glass(left, -1)).toBeLessThan(glass(intact, -1));
    expect(glass(left, 1)).toBe(glass(intact, 1));
    expect(glass(right, 1)).toBeLessThan(glass(intact, 1));
    expect(glass(right, -1)).toBe(glass(intact, -1));
    expect(glass(intact, -1) - glass(left, -1)).toBe(glass(intact, 1) - glass(right, 1));
    expect(swatches(left).includes(14)).toBe(false);  // nothing crazed left behind
  });

  it("differs only in paint, and has glass", () => {
    const uv = (m: { uvs: Float32Array }) => new Set(Array.from({ length: m.uvs.length / 2 }, (_, i) => m.uvs[2 * i]!));
    expect(meshes[1]!.positions).toEqual(meshes[0]!.positions);
    expect(uv(meshes[0]!)).not.toEqual(uv(meshes[1]!));
    expect(uv(meshes[0]!).has(Math.fround((8 + 0.5) / CAR_PALETTE_SIZE))).toBe(true);  // the glass swatch
  });
});

describe("placeVehicles", () => {
  const frame = enuFrame({ lat: 0, lon: 0, h: 0 });
  const ll = enuUnprojection(frame);
  const road = (id: number, nodes: number[], pts: [number, number][], extra: Partial<RoadWayInput> = {}): RoadWayInput => ({
    osmWayId: id, nodeIds: nodes, points: pts.map(([x, y]) => ll(x, y)), class: "primary", name: null,
    lanesFwd: 1, lanesBack: 1, speedLimitMps: 15, ...extra,
  });
  const g = buildRoadGraph([road(1, [1, 2], [[0, 0], [2000, 0]]), road(2, [3, 4], [[0, 100], [0, 1100]], { lanesBack: 0, lanesFwd: 2 })],
    enuProjection(frame));

  it("draws about a quarter of a neighborhood's cars from its signature models, none where it hasn't any", () => {
    // Edge 0's mix has signatures (the 300 most), edge 1's doesn't.
    const withMix = {
      ...g, edges: { ...g.edges, mix: Uint16Array.from([0, 1]) },
      people: { groups: [], mixes: [{ counts: [1], cars: [["chrysler300", 0.7], ["charger", 0.3]] as [string, number][] }, [1]] },
    };
    let sig = 0, all = 0, other = 0;
    for (let seed = 0; seed < 40; seed++) {
      const v = placeVehicles(withMix, seed);
      for (let i = 0; i < v.count; i++) {
        const body = bodyOf(v.model[i]!), signature = body === BODY.chrysler300 || body === BODY.charger;
        if (v.edge[i] === 0) [all, sig] = [all + 1, sig + (signature ? 1 : 0)];
        else other += signature ? 1 : 0;
      }
    }
    expect(sig / all).toBeGreaterThan(0.18);
    expect(sig / all).toBeLessThan(0.32);
    expect(other).toBe(0);
  });

  it("is deterministic per seed, and different across seeds", () => {
    expect(placeVehicles(g, 7)).toEqual(placeVehicles(g, 7));
    expect(placeVehicles(g, 7).count).not.toBe(0);
    expect([...placeVehicles(g, 8).s]).not.toEqual([...placeVehicles(g, 7).s]);
  });

  it("puts cars in their lanes, facing their direction (right-hand traffic)", () => {
    const v = placeVehicles(g, 1), lg = laneGeometry(g), pose = new Float32Array(6);
    for (let i = 0; i < v.count; i++) {
      lanePoint(lg, v.edge[i]!, v.dir[i]!, v.lane[i]!, v.s[i]!, pose);
      const [x, y, , fx, fy] = pose;
      if (Math.abs(y!) < 10) {
        // East-west two-way road along y = 0: eastbound south of the center line, westbound north.
        expect(Math.abs(Math.abs(y!) - 1.7)).toBeLessThan(0.05);
        expect(Math.sign(fx!)).toBe(y! < 0 ? 1 : -1);
      } else {
        // One-way northbound, two 3.4 m lanes centered on the centerline (x = 0); lane 0 is the left one.
        expect(fy).toBeGreaterThan(0.99);
        expect(x).toBeCloseTo(v.lane[i] === 0 ? -1.7 : 1.7, 1);
      }
    }
  });

  it("measures s from the entry node in the direction of travel", () => {
    const lg = laneGeometry(g), pose = new Float32Array(6);
    const e = 0;  // 0 → 2000 m east
    lanePoint(lg, e, 1, 0, 100, pose);
    expect(pose[0]).toBeCloseTo(100, 0);
    lanePoint(lg, e, -1, 0, 100, pose);  // westbound: entered at the east end
    expect(pose[0]).toBeCloseTo(1900, 0);
  });
});
