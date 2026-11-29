import { describe, expect, it } from "vitest";
import {
  buildRoadGraph, enuFrame, enuProjection, enuUnprojection, BROKEN, brokenModel, CAR_MODEL_COUNT, carMeshes, isPickup, isPolice, pickupModel, LIGHTS, policeModel, POLICE_MODEL, withLights, laneGeometry, lanePoint, placeVehicles, VEHICLE_MODELS,
  type RoadWayInput,
} from "../src/index.ts";

const SHAPE = { length: 4.8, width: 1.83, height: 1.45, wheelbase: 2.8, track: 1.58, wheelRadius: 0.33, wheelWidth: 0.22 };
const PICKUP_SHAPE = { length: 5.6, width: 2.0, height: 1.9, wheelbase: 3.6, track: 1.72, wheelRadius: 0.4, wheelWidth: 0.27 };

describe("sedanMesh", () => {
  const meshes = carMeshes(SHAPE, PICKUP_SHAPE);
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
    expect(CAR_MODEL_COUNT).toBe(3 * VEHICLE_MODELS.length + 9 + 3 * VEHICLE_MODELS.length);  // the police car's 3 windows × 3 lights; the pickups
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

  it("has a police car: black and white, a light bar dark or flashing, its own broken windows", () => {
    const sw = (m: { uvs: Float32Array }) => new Set(Array.from({ length: m.uvs.length / 2 }, (_, i) => Math.round(m.uvs[2 * i]! * 32 - 0.5)));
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

  it("breaks a front window to the inside's dark, on the side asked, the rest of the glass intact", () => {
    const swatches = (m: { uvs: Float32Array }) => Array.from({ length: m.uvs.length / 2 }, (_, i) => Math.round(m.uvs[2 * i]! * 32 - 0.5));
    const count = (m: { uvs: Float32Array }, sw: number) => swatches(m).filter((s) => s === sw).length;
    const [intact, left, right] = [meshes[0]!, meshes[brokenModel(0, BROKEN.left)]!, meshes[brokenModel(0, BROKEN.right)]!];
    expect(count(intact, 14)).toBe(0);
    expect(count(left, 14)).toBeGreaterThan(0);
    expect(count(left, 14)).toBe(count(right, 14));
    expect(count(left, 8) + count(left, 14)).toBe(count(intact, 8));
    // Left: the broken faces are on the left (x < 0).
    const xs = (m: { positions: Float32Array }, sw: number) => swatches(m).flatMap((s, i) => (s === sw ? [m.positions[3 * i]!] : []));
    expect(Math.max(...xs(left, 14))).toBeLessThan(0);
    expect(Math.min(...xs(right, 14))).toBeGreaterThan(0);
  });

  it("differs only in paint, and has glass", () => {
    const uv = (m: { uvs: Float32Array }) => new Set(Array.from({ length: m.uvs.length / 2 }, (_, i) => m.uvs[2 * i]!));
    expect(meshes[1]!.positions).toEqual(meshes[0]!.positions);
    expect(uv(meshes[0]!)).not.toEqual(uv(meshes[1]!));
    expect(uv(meshes[0]!).has((8 + 0.5) / 32)).toBe(true);  // the glass swatch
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
