import { describe, expect, it } from "vitest";
import { CONTAINER, CONTAINER_COLORS, CRATE_MODEL } from "@game/world";
import type { CarInstances } from "../src/car-layer.ts";
import { cratePose, doorway, YARD, yardContainers, type Pose, type Yard } from "../src/yard.ts";

const yard: Yard = { at: [10, 20, 0], u: [0, 1], seed: 42 };
const collect = (open: boolean) => {
  const out: CarInstances = { data: [], count: [] }, all: { model: number; p: Pose }[] = [];
  yardContainers(yard, open, out, (_o, model, p) => all.push({ model, p }));
  return all;
};

describe("yard", () => {
  it("lays its rows out off the street, stacked, the same each time; the job's alone in front, open once pried", () => {
    const shut = collect(false), open = collect(true);
    expect(shut.length).toBeGreaterThanOrEqual(YARD.rows * YARD.cols);
    expect(shut.length).toBeLessThanOrEqual(YARD.rows * YARD.cols * YARD.high);
    expect(collect(false)).toEqual(shut);
    const atJob = (a: typeof shut) => a.filter(({ p }) => Math.hypot(p.pos[0] - 10, p.pos[1] - 20) < 0.01);
    expect(atJob(shut)).toHaveLength(1);
    expect(atJob(shut)[0]!.model).toBeLessThan(CONTAINER_COLORS.length);       // shut
    expect(atJob(open)[0]!.model).toBeGreaterThanOrEqual(CONTAINER_COLORS.length);  // open
    expect(Math.max(...shut.map(({ p }) => p.pos[2]))).toBeLessThan(YARD.high * CONTAINER.height);
    expect(shut.every(({ p }) => p.pos[1] >= 20 - 0.01)).toBe(true);  // all from the front row back, toward the water
    expect(CRATE_MODEL).toBe(2 * CONTAINER_COLORS.length);
  });

  it("puts the doorway at the job's container's street end, and its crates inside it", () => {
    expect(doorway(yard)[1]).toBeCloseTo(20 - CONTAINER.length / 2 - 0.6);
    for (let k = 0; k < 6; k++) {
      const { pos } = cratePose(yard, k);
      expect(Math.abs(pos[0] - 10)).toBeLessThan(CONTAINER.width / 2);
      expect(Math.abs(pos[1] - 20)).toBeLessThan(CONTAINER.length / 2);
    }
  });
});
