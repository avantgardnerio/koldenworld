import { describe, expect, it } from "vitest";
import { collapseFrom, dayOf, gridOn, sinceMs } from "../src/collapse.ts";

const H = 3_600_000;

describe("collapse", () => {
  it("reads how long ago day 0 was: minutes, hours, days, weeks; plain hours", () => {
    expect(sinceMs("90m")).toBe(1.5 * H);
    expect(sinceMs("6h")).toBe(6 * H);
    expect(sinceMs("2d")).toBe(48 * H);
    expect(sinceMs("3w")).toBe(21 * 24 * H);
    expect(sinceMs("4")).toBe(4 * H);
    expect(sinceMs("soon")).toBe(0);
  });

  it("puts day 0 that long before now; the grid's down from then, the days counted from it", () => {
    const now = 1000 * H, c = collapseFrom(new URLSearchParams("collapse=grid&since=30h"), now)!;
    expect(c.start).toBe(970 * H);
    expect(gridOn(c, now)).toBe(false);
    expect(gridOn(c, 969 * H)).toBe(true);
    expect(dayOf(c, now)).toBe(1);
    expect(dayOf(c, 971 * H)).toBe(0);
    expect(collapseFrom(new URLSearchParams(""), now)).toBeUndefined();
    // Or it's still ahead: the grid up until then.
    const ahead = collapseFrom(new URLSearchParams("collapse=grid&in=90m"), now)!;
    expect(ahead.start).toBe(now + 1.5 * H);
    expect(gridOn(ahead, now)).toBe(true);
    expect(gridOn(ahead, now + 2 * H)).toBe(false);
    expect(gridOn(undefined, now)).toBe(true);
  });
});
