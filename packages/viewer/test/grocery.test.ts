import { describe, expect, it } from "vitest";
import { emptyPantry, GROCERIES, nudge, shares, shelves, stock, storeOpen } from "../src/grocery.ts";

const item = (part: string) => GROCERIES.find((g) => g.name.includes(part))!;

describe("groceries", () => {
  it("are open with the grid up; down, about a third of supermarkets and a sixth of convenience stores", () => {
    expect(storeOpen(7, "convenience", true)).toBe(true);
    const share = (kind: string) => [...Array(3000).keys()].filter((id) => storeOpen(id + 1, kind, false)).length / 3000;
    expect(share("supermarket")).toBeGreaterThan(0.28);
    expect(share("supermarket")).toBeLessThan(0.39);
    expect(share("convenience")).toBeGreaterThan(0.12);
    expect(share("convenience")).toBeLessThan(0.21);
  });

  it("empty their shelves hour by hour: water and bread first, rice and beans last; a convenience store has no rice", () => {
    expect(shelves("supermarket")).toHaveLength(GROCERIES.length);
    const at3 = shelves("supermarket", 3).map((g) => g.name);
    expect(at3.some((n) => n.includes("water"))).toBe(false);
    expect(at3.some((n) => n.includes("rice"))).toBe(true);
    expect(shelves("supermarket", 15).some((g) => g.name.includes("rice"))).toBe(false);
    expect(shelves("supermarket", 15).some((g) => g.name.includes("beans"))).toBe(true);
    expect(shelves("convenience").some((g) => g.name.includes("rice"))).toBe(false);
    expect(shelves("convenience").some((g) => g.name.includes("candy"))).toBe(true);
  });

  it("fill a pantry's bars: rice and beans for calories and protein, but no vitamin C till something has it", () => {
    const p = emptyPantry();
    expect(nudge(p, GROCERIES).line).toMatch(/calories|protein|carbs|fat|fiber|vitamin|calcium|iron/i);
    for (let k = 0; k < 4; k++) stock(p, item("rice"));
    for (let k = 0; k < 3; k++) stock(p, item("pinto"));
    const s = shares(p);
    expect(s.kcal).toBeGreaterThan(0.5);
    expect(s.protein).toBeGreaterThan(0.5);
    expect(s.vitC).toBeLessThan(0.05);
    stock(p, item("vitamin C"));
    expect(shares(p).vitC).toBeGreaterThan(s.vitC);
  });

  it("has a word for every grocery, the steak's that it won't keep", () => {
    expect(GROCERIES.every((g) => g.says.length > 0)).toBe(true);
    expect(item("steak").says).toMatch(/won't keep/);
  });

  it("nudges toward what's here, or to a better store when what's short can't be had here", () => {
    const p = emptyPantry();
    for (let k = 0; k < 4; k++) stock(p, item("rice"));
    for (let k = 0; k < 3; k++) stock(p, item("pinto"));
    stock(p, item("oil"));
    stock(p, item("multivitamins"));
    const big = nudge(p, shelves("supermarket"));
    expect(big.elsewhere).toBe(false);
    expect(big.line).toMatch(/Here: /);
    // A gas station's shelves, late: nothing much left.
    expect(nudge(p, shelves("convenience", 20)).elsewhere).toBe(true);
  });
});

