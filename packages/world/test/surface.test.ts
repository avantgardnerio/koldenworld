import { describe, expect, it } from "vitest";
import { surface, surfaceHeight } from "../src/index.ts";

describe("surface", () => {
  // Two triangles over a 10 × 10 m square, rising 1 m per 10 m east; a hole beside it (no triangles at x > 10).
  const s = surface(Float32Array.from([0, 0, 0, 10, 0, 1, 10, 10, 1, 0, 10, 0]), [0, 1, 2, 0, 2, 3]);

  it("gives the drawn ground's height inside a triangle, and on an edge two share", () => {
    expect(surfaceHeight(s, 5, 2)).toBeCloseTo(0.5, 6);
    expect(surfaceHeight(s, 2, 7)).toBeCloseTo(0.2, 6);
    expect(surfaceHeight(s, 5, 5)).toBeCloseTo(0.5, 6);  // on the diagonal
    expect(surfaceHeight(s, 10, 5)).toBeCloseTo(1, 6);   // on the outer edge
  });

  it("has none where nothing is drawn", () => {
    expect(surfaceHeight(s, 12, 5)).toBeNaN();
    expect(surfaceHeight(s, -50, 5)).toBeNaN();
  });
});
