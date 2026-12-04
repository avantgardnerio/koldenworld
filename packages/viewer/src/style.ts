// Colors and atmosphere are a view concern: they live here, not in the map data.

import { BUILDING_GROUPS, ROAD_CLASSES, WINDOW_STYLES, type BuildingGroup, type RoadClass } from "@game/world";
import type { TerrainStyle } from "./solid-layer.ts";

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const palette = (hexes: string[]) => new Float32Array(hexes.flatMap(rgb));

export const SKY = palette(["#a9c8e6"]);
/**
 * vec3 per ground material from the Rust cell generator: asphalt, yellow, white, grass, sidewalk, lot, water, the
 * airports' runway, taxiway, apron (concrete, the runway lightest), and open ground's land cover: forest, rock, snow.
 */
export const GROUND = palette([
  "#48484c", "#e8be28", "#f0f0ec", "#68964a", "#c4c2ba", "#7eaa5c", "#4078be", "#a4a6aa", "#7d8086", "#8f9196",
  "#3e623a", "#867c6e", "#eef0f4",
]);

/**
 * Natural ground above the plains at a latitude (solid-layer.ts), until real land cover (ESA WorldCover) says what's
 * forest: montane forest, alpine tundra past the treeline, rock, snow. The treeline falls with latitude (TREELINE,
 * through Colorado's 3,450 m at 40°), and the other bands keep Colorado's spacing around it (decision 26: forest from
 * 2,300 m, rock from 3,700 m, snow from 3,950 m). Heights above the ellipsoid.
 */
export function terrainStyle(lat: number): TerrainStyle {
  const a = Math.abs(lat);
  let i = 1;
  while (i < TREELINE.length - 1 && TREELINE[i]![0] < a) i++;
  const [[a0, h0], [a1, h1]] = [TREELINE[i - 1]!, TREELINE[i]!];
  const tree = h0 + (h1 - h0) * Math.min(1, Math.max(0, (a - a0) / (a1 - a0)));
  return {
    colors: palette(["#3d5a2c", "#7d7b56", "#8a857e", "#eef1f5"]),
    bands: new Float32Array([tree - 1150, tree, tree + 250, tree + 500]),
    jitter: new Float32Array([200, 120, 150, 150]),
  };
}
/** The treeline, m, by latitude (degrees either side of the equator): rough, from the tropics to the Arctic. */
const TREELINE: [number, number][] = [[0, 3800], [28, 3800], [40, 3450], [46, 2200], [60, 1000], [70, 300], [90, 0]];

/** vec3 per massing material from the Rust cell generator (a coarse tile's buildings): wall, roof. */
export const MASSING = palette(["#d2c6b2", "#8e7e6e"]);
/** Inside shops (world's INTERIOR): the floor, the walls, the ceiling. */
export const INTERIOR_COLORS = palette(["#8b6b4e", "#e8e1cf", "#f2f0ea"]);
/** The graph overlay's shop units. */
export const UNIT_COLOR = palette(["#ff4fd8"]);


const CLASS_COLORS: Record<RoadClass, string> = {
  motorway: "#e8803a", motorway_link: "#e8803a",
  trunk: "#e8a03a", trunk_link: "#e8a03a",
  primary: "#e8c84a", primary_link: "#e8c84a",
  secondary: "#d8d870", secondary_link: "#d8d870",
  tertiary: "#ffffff", tertiary_link: "#ffffff",
  unclassified: "#ff60c0", residential: "#ff60c0", living_street: "#ff60c0",
  service: "#60d0ff", road: "#60d0ff",
};
/** Graph overlay: vec3 per road class, in ROAD_CLASSES order. Bright, to stand out on asphalt. */
export const CLASS_COLORS_RGB = palette(ROAD_CLASSES.map((c) => CLASS_COLORS[c]));

const BUILDING_COLORS: Record<BuildingGroup, [wall: string, roof: string]> = {
  residential: ["#d9cbb4", "#8c7462"],
  commercial: ["#c8ccd3", "#8e9298"],
  industrial: ["#bdb6a8", "#8a867e"],
  civic: ["#d8bc96", "#9c7e62"],
  utility: ["#b4ada3", "#7b7670"],
  other: ["#cfc8bb", "#918b84"],
};
/** vec3 per building material: group × 2 + (1 for roof), as emitted by buildingMesh. */
export const BUILDING_COLORS_RGB = palette(BUILDING_GROUPS.flatMap((g) => BUILDING_COLORS[g]));

/**
 * vec3 per paint index (building-mesh.ts HOUSE_PAINTS): 0 unused (the material's color), then the default house colors
 * (white, cream, tan, gray, sage, pale blue, brick, butter yellow) and roofs (charcoal, brown, red-brown, slate, moss),
 * then Japan's walls (dark timber, cedar, white plaster, warm plaster, weathered gray wood) and roofs (kawara tile:
 * blue-gray, charcoal, slate blue; Sekishū red-brown).
 */
export const PAINTS = palette([
  "#000000", "#e8e4da", "#e3d4b0", "#c9b28c", "#c2c4c0", "#a8b496", "#a9b9c6", "#9a5a46", "#e0c777",
  "#47474b", "#6a5446", "#7c4a3a", "#56606c", "#505d4a",
  "#4a3a2e", "#7a5c43", "#ebe7dc", "#d8d0bf", "#8b7d6b",
  "#424a56", "#2f3338", "#51607a", "#8a4a32",
]);

/**
 * Trees (tree-layer.ts): trunks, conifers' needles, and broadleaf trees by world's BROADLEAF_COLORS index, in autumn
 * (it always is): gold, orange, red, still turning (as the ground shader's canopy).
 */
export const TRUNK = palette(["#4d3a2a"]);

/**
 * Fields on cropland by country (UN M49 code; 0 the default), for the ground shader: a field's length and width (m),
 * the bank, hedge or track between fields (m wide), and how they're laid out: 0 farm blocks each turned its own way,
 * 1 the US's survey grid (quarter sections, half a mile square, north–south) with a center pivot's circle in most.
 * Japan and Korea: small paddies with grass banks; the US: pivots on the grid; elsewhere, medium fields with hedges.
 */
export const FIELD_STYLES: Record<number, [length: number, width: number, bank: number, layout: number]> = {
  0: [220, 110, 1.5, 0], 392: [80, 30, 1.2, 0], 410: [80, 30, 1.2, 0], 840: [804.67, 804.67, 4, 1],
};
export const CONIFER = palette(["#2f4a2e"]);
export const TREE_PALETTE = palette(["#dba424", "#db661a", "#ad2917", "#9e9933"]);

/** vec4 per building material (as BUILDING_COLORS_RGB): its window style (bay, width, sill, height, m); roofs none. */
export const BUILDING_WINDOWS = new Float32Array(BUILDING_GROUPS.flatMap((g) => {
  const w = WINDOW_STYLES[g];
  return [...(w ? [w.bay, w.width, w.sill, w.height] : [0, 0, 0, 0]), 0, 0, 0, 0];
}));

/** Unit vector toward the sun: high in the south-southeast, so north and west walls fall in shade. */
export const SUN: [number, number, number] = (() => {
  const v = [0.3, -0.55, 0.78];
  const n = Math.hypot(...v);
  return [v[0]! / n, v[1]! / n, v[2]! / n];
})();

/** Fog closes in at the edge of what is loaded, so the world fades out instead of ending. */
export function fogRange(loadRadius: number): [start: number, end: number] {
  return [0.75 * loadRadius, loadRadius];
}

/** Business sign colors: food and drink by kind, the rest by category; white names on them. */
const FOOD = new Set(["cafe", "restaurant", "fast_food", "bar", "pub", "ice_cream", "food_court", "biergarten"]);
const CATEGORY_COLORS: Record<string, string> = {
  shop: "#a8322e", amenity: "#2c5d8a", office: "#2e3b55", tourism: "#6b3577", craft: "#7a5524",
  leisure: "#2c6a48", healthcare: "#1f7a80",
};
export const businessColor = (category: string, kind: string) => FOOD.has(kind) ? "#5b3a22" : CATEGORY_COLORS[category] ?? "#444444";
