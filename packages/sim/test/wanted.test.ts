import { describe, expect, it } from "vitest";
import { calling, COOL, createWanted, report, stepWanted } from "../src/index.ts";

describe("wanted", () => {
  it("counts a crime once its report gets through, not before", () => {
    const w = createWanted();
    report(w, "carjack", 8);
    expect(calling(w)).toBe(true);
    stepWanted(w, 5, false);
    expect(w.stars).toBe(0);
    stepWanted(w, 3, false);
    expect([w.stars, calling(w)]).toEqual([2, false]);
  });

  it("only climbs: a lesser crime after a worse one adds nothing", () => {
    const w = createWanted();
    report(w, "shooting", 0);
    stepWanted(w, 0.1, true);
    report(w, "vandalism", 0);
    stepWanted(w, 0.1, true);
    expect(w.stars).toBe(4);
  });

  it("makes a run of victims worse: two in a minute four stars, four five", () => {
    const w = createWanted();
    report(w, "assault", 0, true);
    stepWanted(w, 10, true);
    expect(w.stars).toBe(3);
    report(w, "assault", 0, true);
    stepWanted(w, 10, true);
    expect(w.stars).toBe(4);
    report(w, "hitAndRun", 0, true);
    report(w, "hitAndRun", 0, true);
    stepWanted(w, 1, true);
    expect(w.stars).toBe(5);
    // A minute on, one more victim is just their crime's.
    const later = createWanted();
    report(later, "assault", 0, true);
    stepWanted(later, 61, true);
    report(later, "assault", 0, true);
    stepWanted(later, 0.1, true);
    expect(later.stars).toBe(3);
  });

  it("cools off out of sight a star at a time; seen, the clock starts over", () => {
    const w = createWanted();
    report(w, "armedCarjack", 0);
    stepWanted(w, 0, false);
    expect(w.stars).toBe(3);
    stepWanted(w, COOL[3]! - 1, false);
    stepWanted(w, 0.5, true);  // spotted
    stepWanted(w, COOL[3]! - 1, false);
    expect(w.stars).toBe(3);
    stepWanted(w, 1, false);
    expect(w.stars).toBe(2);
    stepWanted(w, COOL[2]!, false);
    stepWanted(w, COOL[1]!, false);
    expect(w.stars).toBe(0);
  });
});
