import { describe, expect, it } from "vitest";
import { beamOf, click, createFlashlight, drain } from "../src/flashlight.ts";

describe("flashlight (ProTac HL-X)", () => {
  it("clicks off → high → low → off, only if they have one", () => {
    const f = createFlashlight();
    click(f);
    expect(f.mode).toBe(-1);
    f.has = true;
    click(f);
    expect(beamOf(f)).toBe(1);
    click(f);
    expect(beamOf(f)).toBeLessThan(1);
    click(f);
    expect(beamOf(f)).toBe(0);
  });

  it("runs 1.25 h on high and 20 on low, then goes out and stays out", () => {
    const f = { ...createFlashlight(), has: true };
    click(f);
    expect(drain(f, 1.2)).toBe(false);
    expect(drain(f, 0.1)).toBe(true);
    expect(f.mode).toBe(-1);
    click(f);
    expect(f.mode).toBe(-1);
    const low = { has: true, mode: 1, battery: 1 };
    expect(drain(low, 19)).toBe(false);
    expect(drain(low, 1.5)).toBe(true);
  });
});
