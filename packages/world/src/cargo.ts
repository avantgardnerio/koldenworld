// Cargo, generated: a 20 ft shipping container (ISO 668: 6.06 × 2.44 ×
// 2.59 m) in each of CONTAINER_COLORS, its doors shut or swung open (an
// open one is hollow: its walls, floor and roof have insides), and a wooden
// crate (a long rifle crate: 1.1 × 0.55 × 0.45 m). Facing +y (a container's
// doors at its back, −y; a crate's long side along y), z up, x to its right,
// its middle at x = y = 0, its foot on z = 0, m; colors are swatches in
// CARGO_PALETTE, a 16 × 1 texture the uvs point at.

import { Builder } from "./aircraft.ts";
import type { ModelMesh } from "./model-mesh.ts";

export const CONTAINER_COLORS = ["red", "blue", "green", "orange", "gray", "white"] as const;
const COLORS = ["#8e2b22", "#1f4e86", "#2f6a3c", "#c8651e", "#7d8288", "#d9dcdc"];
const SWATCH = { inside: 6, dark: 7, crate: 8, crateEdge: 9, stencil: 10 } as const;
const PALETTE = [...COLORS, "#3b3a36", "#202224", "#a27c4c", "#7a5a33", "#e8e4d8"];
const PALETTE_SIZE = 16;

/** RGBA, 16 × 1: the texture cargo's uvs point at. */
export const CARGO_PALETTE: Uint8Array = (() => {
  const out = new Uint8Array(4 * PALETTE_SIZE);
  PALETTE.forEach((hex, i) => {
    for (let c = 0; c < 3; c++) out[4 * i + c] = parseInt(hex.slice(1 + 2 * c, 3 + 2 * c), 16);
    out[4 * i + 3] = 255;
  });
  return out;
})();

/** A container's size, m; a crate's. */
export const CONTAINER = { length: 6.06, width: 2.44, height: 2.59 } as const;
export const CRATE = { length: 1.1, width: 0.55, height: 0.45 } as const;

/** The cargo models, by index: each color's container shut, then each open, then the crate. */
export const containerModel = (color: number, open: boolean) => color + (open ? CONTAINER_COLORS.length : 0);
export const CRATE_MODEL = 2 * CONTAINER_COLORS.length;

/** Every cargo model, in their order (containerModel, CRATE_MODEL). */
export const cargoMeshes = (): ModelMesh[] => [
  ...CONTAINER_COLORS.map((_, c) => containerMesh(c, false)),
  ...CONTAINER_COLORS.map((_, c) => containerMesh(c, true)),
  crateMesh(),
];

/** A container in color `color`, its doors shut or open (swung out square, in line with its sides). */
export function containerMesh(color: number, open: boolean): ModelMesh {
  const b = new Builder(PALETTE_SIZE), { length, width, height } = CONTAINER, [x, y, z] = [width / 2, length / 2, height];
  const t = 0.04;  // the walls' thickness, for an open one's insides
  if (!open) {
    b.box(-x, x, -y, y, 0, z, color);
  } else {
    // Walls, roof and floor, each a slab (insides shown); the front end shut.
    b.box(-x, -x + t, -y, y, 0, z, color);
    b.box(x - t, x, -y, y, 0, z, color);
    b.box(-x, x, -y, y, z - t, z, color);
    b.box(-x, x, -y, y, 0, 0.12, SWATCH.inside);
    b.box(-x, x, y - t, y, 0, z, color);
  }
  // Corrugation: ribs down each side; the corner posts and rails, dark.
  for (let k = 1; k < 12; k++) {
    const yy = -y + (k * length) / 12;
    for (const side of [-1, 1]) b.box(side > 0 ? x : -x - 0.03, side > 0 ? x + 0.03 : -x, yy - 0.06, yy + 0.06, 0.12, z - 0.12, color);
  }
  for (const [xx, yy] of [[-x, -y], [x, -y], [-x, y], [x, y]] as const) {
    b.box(xx - 0.06, xx + 0.06, yy - 0.06, yy + 0.06, 0, z, SWATCH.dark);
  }
  // The doors at the back: shut, two leaves with their locking bars; open, each swung out square, in line with its side.
  if (!open) {
    for (const bar of [-0.75, -0.3, 0.3, 0.75]) b.box(bar - 0.025, bar + 0.025, -y - 0.05, -y, 0.2, z - 0.2, SWATCH.dark);
    b.box(-0.01, 0.01, -y - 0.03, -y, 0.1, z - 0.1, SWATCH.dark);
  } else {
    for (const side of [-1, 1]) {
      const [x0, x1] = side > 0 ? [x + 0.03, x + 0.08] : [-x - 0.08, -x - 0.03];
      b.box(x0, x1, -y - x, -y, 0.05, z - 0.05, color);
    }
  }
  return b.mesh();
}

/** A wooden crate: planks, its edges and ends battened, a stencil on its side. */
export function crateMesh(): ModelMesh {
  const b = new Builder(PALETTE_SIZE), [x, y, z] = [CRATE.width / 2, CRATE.length / 2, CRATE.height];
  b.box(-x, x, -y, y, 0, z, SWATCH.crate);
  for (const yy of [-y, y - 0.06, -0.03]) b.box(-x - 0.01, x + 0.01, yy, yy + 0.06, -0.005, z + 0.01, SWATCH.crateEdge);
  b.box(x + 0.005, x + 0.012, -0.35, -0.1, 0.15, 0.3, SWATCH.stencil);
  return b.mesh();
}
