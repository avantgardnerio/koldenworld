import { describe, expect, it } from "vitest";
import { buildingBeacons, massingBeacons, TALL, type Buildings } from "../src/index.ts";

/** Two square buildings, `side` m across: one `tall` m, one 20 m. */
function buildings(side: number, tall: number): Buildings {
  const sq = (x0: number) => [x0, 0, x0 + side, 0, x0 + side, side, x0, side];
  return {
    count: 2, height: new Float32Array([tall, 20]), base: new Float32Array(2), ringStart: new Int32Array([0, 1, 2]),
    pointStart: new Int32Array([0, 4, 8]), points: new Float32Array([...sq(0), ...sq(500)]),
  } as unknown as Buildings;
}

describe("aviation lights", () => {
  it("go on a tall building's corners, up on its top; none on a low one, nor crowding a slim tower", () => {
    const l = buildingBeacons(buildings(40, 120), new Float32Array([5, 5]));
    expect(l.length / 3).toBe(4);
    for (let k = 0; k < l.length; k += 3) {
      expect(l[k]).toBeLessThan(100);  // the tall one's
      expect(l[k + 2]).toBe(127);
    }
    expect(buildingBeacons(buildings(40, TALL - 1), new Float32Array(2)).length).toBe(0);
    expect(buildingBeacons(buildings(10, 120), new Float32Array(2)).length / 3).toBe(1);
  });

  it("skip what stands on a roof (an air conditioner, a stair tower), but light a spire", () => {
    // A 40 m tower 120 m tall, and a 4 m part on its roof: 123 m tall (plant), or 150 m (a spire).
    const withPart = (part: number) => ({
      count: 2, height: new Float32Array([120, part]), base: new Float32Array(2), ringStart: new Int32Array([0, 1, 2]),
      pointStart: new Int32Array([0, 4, 8]), points: new Float32Array([0, 0, 40, 0, 40, 40, 0, 40, 18, 18, 22, 18, 22, 22, 18, 22]),
    } as unknown as Buildings);
    expect(buildingBeacons(withPart(123), new Float32Array(2)).length / 3).toBe(4);
    const spire = buildingBeacons(withPart(150), new Float32Array(2));
    expect(spire.length / 3).toBe(5);
    expect(spire[2]).toBe(152);  // highest first: the spire's top
  });

  it("go on massing roofs that high over their walls' feet, one per cluster, knowing their fine cell", () => {
    // Child 7: a roof triangle 100 m over its walls' feet (at 1,600 m), one 30 m over them, and a wall triangle 100 m up.
    const roof = (x: number, z: number) => [x, 0, z, x + 5, 0, z, x, 5, z];
    const positions = new Float32Array([
      ...roof(0, 1700), ...roof(300, 1630), 600, 0, 1700, 605, 0, 1700, 600, 5, 1700, ...roof(0, 1600), ...roof(300, 1600),
    ]);
    const material = new Uint8Array([1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const { lights, child } = massingBeacons(
      { positions, material, indices: Uint32Array.from({ length: 15 }, (_, i) => i), ranges: [[7, 0, 3]] });
    expect(lights.length / 3).toBe(1);
    expect(lights[2]).toBe(1702);
    expect([...child]).toEqual([7]);
  });
});
