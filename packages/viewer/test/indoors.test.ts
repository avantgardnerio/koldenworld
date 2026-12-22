import { describe, expect, it } from "vitest";
import type { Buildings } from "@game/world";
import { indoors } from "../src/indoors.ts";

// An L-shaped building (its notch out at the top right), in a cell shifted 100 m east in the view frame.
const L = {
  count: 1, ringStart: new Int32Array([0, 1]), pointStart: new Int32Array([0, 6]),
  points: new Float32Array([0, 0, 20, 0, 20, 10, 10, 10, 10, 20, 0, 20]),
} as unknown as Buildings;
const SHIFTED = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 100, 0, 0, 1]);

describe("indoors", () => {
  it("is inside a footprint, not in its notch nor outside it, wherever its cell is", () => {
    const cells = [{ footprints: L, model: SHIFTED }];
    expect(indoors(cells, 105, 5)).toBe(true);
    expect(indoors(cells, 105, 15)).toBe(true);
    expect(indoors(cells, 115, 15)).toBe(false);  // the notch
    expect(indoors(cells, 5, 5)).toBe(false);      // where it'd be, unshifted
    expect(indoors([], 105, 5)).toBe(false);
  });
});
