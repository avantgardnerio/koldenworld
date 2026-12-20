import { describe, expect, it } from "vitest";
import { GLYPH_W, textColumns, textRuns } from "../src/index.ts";

describe("textRuns", () => {
  it("lights a glyph's pixels as runs along its rows, glyph after glyph with a blank column between", () => {
    // "-" is one run across its middle row; the second glyph starts GLYPH_W + 1 columns on.
    expect(textRuns("-")).toEqual([[0, 3, 5]]);
    expect(textRuns("--")).toEqual([[0, 3, 5], [GLYPH_W + 1, 3, 5]]);
    // "T": its top row across, then its stem down the middle.
    const t = textRuns("T");
    expect(t[0]).toEqual([0, 0, 5]);
    expect(t.slice(1).every(([c, , n]) => c === 2 && n === 1)).toBe(true);
    expect(t).toHaveLength(7);
  });

  it("draws lower case as capitals, unknown characters as spaces, and measures text", () => {
    expect(textRuns("abc")).toEqual(textRuns("ABC"));
    expect(textRuns("?")).toEqual([]);
    expect(textColumns("400")).toBe(3 * GLYPH_W + 2);
    expect(textColumns("")).toBe(0);
  });
});
