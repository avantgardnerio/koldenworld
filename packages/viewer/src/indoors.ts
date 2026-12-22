// Whether someone's inside a building: their point (view frame) within any loaded fine cell's building footprint (its
// outer ring, even-odd). Each footprint table's boxes are found once and kept, so a frame's look is a box test per
// building and a ring test for the few whose box holds the point.

import type { Buildings } from "@game/world";

/** What it needs of a fine cell: its buildings, and its cell → view transform. */
export interface IndoorsCell {
  footprints?: Buildings;
  model: Float32Array;
}

const boxes = new WeakMap<Buildings, Float32Array>();

/** Whether (x, y) (view frame) is inside a building of `cells`. */
export function indoors(cells: readonly IndoorsCell[], x: number, y: number): boolean {
  for (const { footprints: b, model: m } of cells) {
    if (!b) continue;
    // The point in the cell's frame (its model is a rotation and a shift: its inverse is the transpose's).
    const dx = x - m[12]!, dy = y - m[13]!, dz = -m[14]!;
    const px = m[0]! * dx + m[1]! * dy + m[2]! * dz, py = m[4]! * dx + m[5]! * dy + m[6]! * dz;
    const box = boxOf(b);
    for (let i = 0; i < b.count; i++) {
      if (px < box[4 * i]! || px > box[4 * i + 2]! || py < box[4 * i + 1]! || py > box[4 * i + 3]!) continue;
      if (inRing(b, i, px, py)) return true;
    }
  }
  return false;
}

/** Each building's outer ring's box: min x, min y, max x, max y (cell frame), kept. */
function boxOf(b: Buildings): Float32Array {
  let box = boxes.get(b);
  if (box) return box;
  box = new Float32Array(4 * b.count);
  for (let i = 0; i < b.count; i++) {
    const r = b.ringStart[i]!;
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let q = b.pointStart[r]!; q < b.pointStart[r + 1]!; q++) {
      const x = b.points[2 * q]!, y = b.points[2 * q + 1]!;
      [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
    }
    box.set([x0, y0, x1, y1], 4 * i);
  }
  boxes.set(b, box);
  return box;
}

/** Whether (x, y) is inside building i's outer ring (even-odd). */
function inRing(b: Buildings, i: number, x: number, y: number): boolean {
  const r = b.ringStart[i]!, p = b.points, q0 = b.pointStart[r]!, q1 = b.pointStart[r + 1]!;
  let odd = false;
  for (let q = q0, j = q1 - 1; q < q1; j = q++) {
    const [xi, yi, xj, yj] = [p[2 * q]!, p[2 * q + 1]!, p[2 * j]!, p[2 * j + 1]!];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) odd = !odd;
  }
  return odd;
}
