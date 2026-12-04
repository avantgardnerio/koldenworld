// landcover.arrow (cellgen landcover_arrow.rs): what grows on a cell's open ground, from ESA WorldCover, on a square
// grid in the cell's frame, for the ground shader to read per pixel.
//   class uint8, n² rows (y outer, from the south; x inner, from the west): 0 none (OSM's kinds decide), 1 tree cover,
//   2 grassland, 3 cropland; leaf uint8, the same pixels: the forest's type (0 not known, 1 evergreen needleleaf,
//   2 evergreen broadleaf, 3 deciduous needleleaf, 4 deciduous broadleaf, 5 mixed); metadata: n, x0, y0, size (m):
//   pixel (i, j) is centered at x0 + (i + ½) size / n, ...; country: the UN M49 code at its center, or null.

import { column, readTable, values } from "./arrow-util.ts";

export interface LandCover {
  n: number;
  x0: number;
  y0: number;
  size: number;
  classes: Uint8Array;  // n², rows from the south
  leaves: Uint8Array;   // n², the same pixels
  country: number | null;  // at the cell's center (UN M49): its fields' style
}

export function landCoverFromArrow(bytes: Uint8Array): LandCover {
  const { table, metadata } = readTable(bytes, "landcover");
  const { n, x0, y0, size } = metadata;
  if (typeof n !== "number" || typeof x0 !== "number" || typeof y0 !== "number" || typeof size !== "number" ||
    table.numRows !== n * n) throw new Error("landcover: bad grid");
  return {
    n, x0, y0, size, country: typeof metadata.country === "number" ? metadata.country : null,
    classes: values(column(table, "class", "landcover"), table.numRows, Uint8Array, "landcover.class"),
    leaves: values(column(table, "leaf", "landcover"), table.numRows, Uint8Array, "landcover.leaf"),
  };
}
