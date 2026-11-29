import { describe, expect, it } from "vitest";
import { PART, SCATTER, scatterPart } from "../src/index.ts";

const mid = [0.1, 0, 1.2], out = new Float64Array(12);
const at = (part: number, seed: number, energy: number, t: number) => {
  scatterPart(part, mid, seed, energy, 0, 1, t, out);
  return [...out];
};

describe("scatterPart", () => {
  it("starts where the part stood, unturned", () => {
    const [x, y, z, ...m] = at(PART.leftArm, 7, 1000, 0);
    expect([x, y, z]).toEqual(mid);
    m.forEach((v, k) => expect(v).toBeCloseTo([1, 0, 0, 0, 1, 0, 0, 0, 1][k]!, 9));
  });

  it("is the same every time for the same seed, and different for another", () => {
    expect(at(PART.body, 3, 1000, 0.4)).toEqual(at(PART.body, 3, 1000, 0.4));
    expect(at(PART.body, 3, 1000, 0.4)).not.toEqual(at(PART.body, 4, 1000, 0.4));
  });

  it("comes to rest lying flat on the ground, and stays there", () => {
    for (let part = 0; part < 9; part++) {
      const rest = at(part, 11, 2000, 10);
      expect(rest[2]).toBeCloseTo(SCATTER.rest, 9);
      expect(Math.abs(rest[3 + 8]!)).toBeLessThan(1e-9);  // its up turned level: lying
      expect(at(part, 11, 2000, 30)).toEqual(rest);
    }
  });

  it("goes along the blow, farther the harder it was", () => {
    const reach = (energy: number) => {
      let sum = 0;
      for (let seed = 0; seed < 50; seed++) for (let part = 0; part < 9; part++) sum += at(part, seed, energy, 10)[1]! - mid[1]!;
      return sum / 450;
    };
    const [soft, hard] = [reach(100), reach(5000)];
    expect(soft).toBeGreaterThan(0);
    expect(hard).toBeGreaterThan(3 * soft);
  });

  it("never sinks under its resting height on the way", () => {
    for (let seed = 0; seed < 20; seed++) for (let t = 0; t < 4; t += 0.05) expect(at(PART.body, seed, 3000, t)[2]).toBeGreaterThan(SCATTER.rest - 1e-9);
  });
});
