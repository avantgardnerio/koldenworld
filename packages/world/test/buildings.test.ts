import { describe, expect, it } from "vitest";
import {
  AO_BAND, buildBuildings, buildingMesh, overlapped, buildingsFromArrow, buildingsToArrow, idShade, signedArea2, SINK, WINDOW_STYLES,
  type BuildingInput, type BuildingMesh,
  enuFrame, enuProjection, enuUnprojection,
} from "../src/index.ts";

const M = 11.1195;  // m per unit
const toLonLat = enuUnprojection(enuFrame({ lat: 0, lon: 0, h: 0 }));
const origin = enuProjection(enuFrame({ lat: 0, lon: 0, h: 0 }));
const square = (x0: number, y0: number, s: number, cw = false): [number, number][] => {
  const r: [number, number][] = [[x0, y0], [x0 + s, y0], [x0 + s, y0 + s], [x0, y0 + s], [x0, y0]];
  return (cw ? r.reverse() : r).map(([x, y]) => toLonLat(x * M, y * M));
};
const building = (osmId: number, polygons: [number, number][][][], extra: Partial<BuildingInput> = {}): BuildingInput => ({
  osmType: "way", osmId, kind: "house", isPart: false, height: 10, minHeight: 0, heightSource: "height", polygons, ...extra,
});

describe("buildBuildings", () => {
  it("projects, opens and orients rings: outer CCW, holes CW", () => {
    // Outer given clockwise, hole given counterclockwise: both get flipped.
    const t = buildBuildings([building(1, [[square(0, 0, 3, true), square(1, 1, 1)]])], origin);
    expect(t.count).toBe(1);
    expect(Array.from(t.ringStart)).toEqual([0, 2]);
    expect(Array.from(t.pointStart)).toEqual([0, 4, 8]);
    expect(signedArea2(t.points, 0, 4)).toBeGreaterThan(0);
    expect(signedArea2(t.points, 4, 8)).toBeLessThan(0);
    expect(signedArea2(t.points, 0, 4) / 2).toBeCloseTo((3 * M) ** 2, 1);
  });

  it("makes one row per polygon and shares kinds", () => {
    const t = buildBuildings([
      building(7, [[square(0, 0, 1)], [square(5, 0, 1)]], { osmType: "relation", kind: "commercial" }),
      building(8, [[square(0, 5, 1)]], { kind: "commercial" }),
      building(9, [[square(5, 5, 1)]]),
    ], origin);
    expect(t.count).toBe(4);
    expect(Array.from(t.osmId)).toEqual([7, 7, 8, 9]);
    expect(Array.from(t.osmType)).toEqual([1, 1, 0, 0]);
    expect(t.kinds).toEqual(["commercial", "house"]);
    expect(Array.from(t.kind)).toEqual([0, 0, 0, 1]);
  });

  it("drops degenerate rings", () => {
    const line: [number, number][] = [[0, 0], toLonLat(M, 0), [0, 0]];
    const t = buildBuildings([building(1, [[line]]), building(2, [[square(0, 0, 1), line]])], origin);
    expect(t.count).toBe(1);
    expect(t.osmId[0]).toBe(2);
    expect(t.ringStart[1]).toBe(1);
  });
});

describe("buildings Arrow files", () => {
  const t = buildBuildings([
    building(1, [[square(0, 0, 3), square(1, 1, 1)]]),
    building(2, [[square(5, 0, 1)], [square(8, 0, 1)]], { osmType: "relation", kind: "church", isPart: true, minHeight: 4, heightSource: "levels" }),
  ], origin);
  const file = buildingsToArrow(t, { area: "test" });

  it("round-trip every column", () => {
    const { buildings: back, metadata } = buildingsFromArrow(file);
    expect(metadata).toEqual({ area: "test" });
    const { kinds, count, ...cols } = t;
    expect(back.count).toBe(count);
    expect(back.kinds).toEqual(kinds);
    for (const [k, v] of Object.entries(cols)) expect(back[k as keyof typeof cols], k).toEqual(v);
  });

  it("read columns as views onto the file bytes", () => {
    const { buildings: back } = buildingsFromArrow(file);
    expect(back.points.buffer).toBe(file.buffer);
    expect(back.pointStart.buffer).toBe(file.buffer);
  });

  it("are byte-for-byte reproducible", () => {
    expect(buildingsToArrow(t, { area: "test" })).toEqual(file);
  });
});

/** Sum of triangle areas projected on a plane, by normal direction. */
function areas(m: BuildingMesh) {
  let roof = 0, wall = 0;
  for (let i = 0; i < m.indices.length; i += 3) {
    const [a, b, c] = [m.indices[i]!, m.indices[i + 1]!, m.indices[i + 2]!].map((k) => [0, 1, 2].map((d) => m.positions[3 * k + d]!));
    const u = [b![0]! - a![0]!, b![1]! - a![1]!, b![2]! - a![2]!], w = [c![0]! - a![0]!, c![1]! - a![1]!, c![2]! - a![2]!];
    const n = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
    const area = Math.hypot(...n) / 2;
    // The geometric normal (from winding) must agree with the stored normal: front faces are CCW from outside.
    const stored = [0, 1, 2].map((d) => m.normals[4 * m.indices[i]! + d]! / 127);
    expect(n[0]! * stored[0]! + n[1]! * stored[1]! + n[2]! * stored[2]!).toBeGreaterThan(0);
    if (stored[2]! > 0.5) roof += area; else wall += area;
  }
  return { roof, wall };
}

describe("buildingMesh", () => {
  it("extrudes walls and covers the roof, minus holes", () => {
    const t = buildBuildings([building(1, [[square(0, 0, 3), square(1, 1, 1)]], { height: 12, minHeight: 2 })], origin);
    const m = buildingMesh(t);
    const { roof, wall } = areas(m);
    const s = 3 * M, h = M;
    expect(roof).toBeCloseTo(s * s - h * h, 0);
    expect(wall).toBeCloseTo((4 * s + 4 * h) * 10, 0);
    const zs = new Set(Array.from({ length: m.positions.length / 3 }, (_, k) => m.positions[3 * k + 2]));
    // The base, the top of the walls' dark band (AO_BAND above the base), the top.
    expect([...zs].sort((a, b) => a! - b!)).toEqual([2, 2 + AO_BAND, 12]);
  });

  it("points wall normals away from the building, including into holes", () => {
    const t = buildBuildings([building(1, [[square(0, 0, 3), square(1, 1, 1)]])], origin);
    const m = buildingMesh(t);
    const cx = 1.5 * M, cy = 1.5 * M;
    let outward = 0, inward = 0;
    for (let v = 0; v < m.material.length; v++) {
      if (m.normals[4 * v + 2] !== 0) continue;
      const dx = m.positions[3 * v]! - cx, dy = m.positions[3 * v + 1]! - cy;
      const dot = dx * m.normals[4 * v]! + dy * m.normals[4 * v + 1]!;
      if (Math.hypot(dx, dy) > M) { if (dot > 0) outward++; } else if (dot < 0) inward++;
    }
    expect(outward).toBe(24);  // outer walls: 4 faces × 6 vertices (base, band, top), facing out
    expect(inward).toBe(24);   // courtyard walls face the courtyard center
  });

  it("shades round walls smoothly and keeps a box's corners", () => {
    // A 24-sided round tower (15° between walls) and a box (90°).
    const round = Array.from({ length: 25 }, (_, k) => {
      const a = (2 * Math.PI * (k % 24)) / 24;
      return toLonLat(20 * Math.cos(a), 20 * Math.sin(a));
    });
    const normalsAt = (m: BuildingMesh, x: number, y: number) => {
      const out = new Set<string>();
      for (let v = 0; v < m.material.length; v++) {
        if (m.normals[4 * v + 2] !== 0 || Math.hypot(m.positions[3 * v]! - x, m.positions[3 * v + 1]! - y) > 0.01) continue;
        out.add(`${m.normals[4 * v]},${m.normals[4 * v + 1]}`);
      }
      return out;
    };
    const tower = buildingMesh(buildBuildings([building(1, [[round]])], origin));
    expect(normalsAt(tower, 20, 0).size).toBe(1);  // both walls at a corner share one normal
    const box = buildingMesh(buildBuildings([building(2, [[square(0, 0, 3)]])], origin));
    expect(normalsAt(box, 0, 0).size).toBe(2);     // each wall keeps its own
  });

  it("darkens the bottom of the walls toward the ground, and nothing else", () => {
    const m = buildingMesh(buildBuildings([building(1, [[square(0, 0, 3)]], { height: 20 })], origin));
    for (let v = 0; v < m.material.length; v++) {
      const z = m.positions[3 * v + 2]!, occluded = m.normals[4 * v + 3]!;
      const roof = m.normals[4 * v + 2] !== 0;
      expect(occluded).toBe(!roof && z === -SINK ? 127 : 0);  // the walls' foot, SINK m into the ground
    }
  });

  it("puts windows only on whole bays of real façades, floors from building:levels", () => {
    // Floor heights (dm) on a building's walls, roofs excluded.
    const floors = (input: BuildingInput) => {
      const m = buildingMesh(buildBuildings([input], origin));
      return new Set(Array.from({ length: m.material.length }, (_, v) => v).filter((v) => m.normals[4 * v + 2] === 0).map((v) => m.floor[v]));
    };
    expect(floors(building(1, [[square(0, 0, 3)]]))).toEqual(new Set([30]));                 // a house: 3 m floors
    expect(floors(building(2, [[square(0, 0, 3)]], { height: 12, levels: 3 }))).toEqual(new Set([40]));  // tagged
    expect(floors(building(3, [[square(0, 0, 0.2)]]))).toEqual(new Set([0]));               // 2.2 m walls: no bay
    expect(floors(building(4, [[square(0, 0, 3)]], { kind: "shed" }))).toEqual(new Set([0]));
    expect(floors(building(5, [[square(0, 0, 0.5)]], { isPart: true, minHeight: 20, height: 23 }))).toEqual(new Set([0]));  // on a roof
    expect(floors(building(6, [[square(0, 0, 3)]], { roofShape: "dome" }))).toEqual(new Set([0]));
  });

  it("measures each wall's façade from its first whole bay, centered", () => {
    const m = buildingMesh(buildBuildings([building(1, [[square(0, 0, 3)]])], origin));
    const len = 3 * M, bay = WINDOW_STYLES.residential!.bay, bays = Math.floor(len / bay);
    const first = 4 * 0;  // the first wall's first vertex: its start, at its foot SINK m into the ground
    expect(m.facade[first]).toBeCloseTo(-(len - bays * bay) / 2, 4);
    expect(m.facade[first + 1]).toBe(-SINK);
    expect(m.facade[first + 2]).toBeCloseTo(bays * bay, 4);
    expect(m.facade[first + 3]).toBe(10);
  });

  it("skips buildings with no height and tags materials by group", () => {
    const t = buildBuildings([
      building(1, [[square(0, 0, 1)]], { height: 0 }),
      building(2, [[square(5, 0, 1)]], { kind: "garage" }),
    ], origin);
    const m = buildingMesh(t);
    expect(new Set(m.material)).toEqual(new Set([8, 9]));  // utility walls, utility roof
    expect(new Set(m.shade)).toEqual(new Set([idShade(2)]));
  });

  it("is deterministic", () => {
    const t = buildBuildings([building(1, [[square(0, 0, 3), square(1, 1, 1)]])], origin);
    expect(buildingMesh(t)).toEqual(buildingMesh(t));
  });

  it("pulls in the walls of a building overlapping a taller one, not of buildings that only share a wall", () => {
    // A tall block, a low one half inside it, and a house sharing the block's east wall.
    const t = buildBuildings([
      building(1, [[square(0, 0, 3)]], { height: 20 }),
      building(2, [[square(-1, 0, 2)]], { height: 6 }),
      building(3, [[square(3, 0, 3)]], { height: 8 }),
    ], origin);
    expect([...overlapped(t)]).toEqual([0, 1, 0]);
  });
});
