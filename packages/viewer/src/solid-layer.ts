// A lit 3D mesh: buildings, and the ground. Depth-tested against everything drawn before it
// and back-face culled (the operator emits front faces counterclockwise). A draw can be limited
// to runs of the index buffer (a coarse tile's buildings, less the fine cells that have their own).
// Buildings get windows, drawn here from where each fragment is on its façade (building-mesh.ts)
// and its material's window style: whole bays on full floors, the pattern's average color once a
// window is smaller than a pixel or so.
// Positions and normals are in a cell's frame, placed by its model matrix
// (rigid, so it rotates normals too). Holds GPU handles only.

import { TIMBER_PAINTS, type BuildingMesh, type Frame as CellFrame, type LandCover } from "@game/world";
import { MAX_MATERIALS, type Frame } from "./flat-layer.ts";
import { CLOUD_GLSL, NO_CLOUDS, setCloudUniforms } from "./weather.ts";
import { FIELD_STYLES } from "./style.ts";
import { LIGHT_GLSL, setLightUniforms } from "./light.ts";
import { depthProgram, SHADOW_GLSL } from "./shadow.ts";
import { LAMP_GLSL, SKY_FADE, SKYGLOW } from "./lamplight.ts";

/** Natural ground's colors above the plains (forest, tundra, rock, snow) and its bands (style.ts terrainStyle). */
export interface TerrainStyle {
  colors: Float32Array;
  bands: Float32Array;   // where forest, tundra, rock and snow begin, m above the ellipsoid
  jitter: Float32Array;  // how far noise moves each edge, m
}

/** Ground materials (style.ts GROUND) that are natural ground: grass, lot, and the land cover's forest, rock, snow. */
const ASPHALT = 0, GRASS = 3, LOT = 5, WATER = 6;
/** A glowing road (a_glow): its light at full glow, and the distances (m) it fades in over (where the lamps' maps end). */
const STREET_GLOW = "vec3(0.3, 0.23, 0.15)", [GLOW_FROM, GLOW_FULL] = SKY_FADE;
/** All the ground's light from a city's skyglow, at full glow (as lamplight.ts's near: on its colour). */
const SKY_GLOW = `vec3(${SKYGLOW.map((c) => c.toFixed(3)).join(", ")})`;
/** a_glow's attribute location (after the buildings' own; without a buffer it reads 0). */
const GLOW_ATTRIBUTE = 8;
/** Room for this many paints (style.ts PAINTS: the houses' colors, by region). */
const MAX_PAINTS = 32;
const NATURAL = [GRASS, LOT, 10, 11, 12];
/** The texture unit land cover is read from (weather.ts's noise is on 3). */
const COVER_UNIT = 4;
/** WorldCover's classes (landcover.arrow): none of ours, tree cover, grassland, cropland. */
const TREES = 1, GRASSLAND = 2, CROPLAND = 3;

/**
 * The strokes and fields repeat every this many metres in ECEF, so each cell can place them from its origin less a
 * multiple of it (a float still holds millimetres at this size).
 */
const WRAP = 32768;

// The watercolour look's meadow (paint.ts), from The Wind Rises: grass a fuller green, yellower in the sun and bluer in
// shade, in big soft patches; short dabs leaning one way, dark ones under light ones; a scatter of flowers up close.
// The dabs sit in a jittered 3D grid in ECEF (WRAP-periodic), cut by the ground: they match across cells with no
// seams and stay put in the world. Each size fades out once it's a few pixels across, so they don't sparkle far off.
const MEADOW_GLSL = `
uvec3 pcg3d(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
// The strongest of the dabs around p (m) on a grid of g m: ellipsoids len long along dir, wide across it, deep up
// and down (so most of them meet the ground), of the cells whose first random value is under keep. pick: that
// dab's last random value.
float dabs(vec3 p, float g, uint seed, vec3 dir, vec3 up, vec3 size, float keep, out float pick) {
  vec3 q = p / g, base = floor(q - 0.5);
  float period = ${WRAP}.0 / g, best = 0.0;
  pick = 0.0;
  for (int i = 0; i < 8; i++) {
    vec3 cell = base + vec3(i & 1, (i >> 1) & 1, (i >> 2) & 1);
    vec3 r = vec3(pcg3d(uvec3(mod(cell, period)) + uvec3(seed, seed * 7u, seed * 13u))) / 4294967295.0;
    if (r.x > keep) continue;
    vec3 v = q - cell - r;
    float along = dot(v, dir), vert = dot(v, up);
    vec3 across = v - along * dir - vert * up;
    vec3 e = vec3(along, length(across), vert) / size;
    float k = dot(e, e);
    float a = 1.0 - smoothstep(0.3, 1.0, k);
    if (a > best) { best = a; pick = r.z; }
  }
  return best;
}
vec3 meadow(vec3 grass, float light) {
  vec3 up = u_axes[2];
  vec3 dir = normalize(u_axes * vec3(0.94, 0.34, 0.0));  // the way the grass leans
  float px = length(fwidth(v_wrapped));  // m per pixel
  vec3 c = mix(grass, vec3(0.42, 0.68, 0.22), 0.55);
  // Patches tens of metres across: lighter and yellower, or darker and bluer.
  float n = noise(v_ecef / 45.0) * 0.65 + noise(v_ecef / 11.0) * 0.35;
  c = mix(c * vec3(0.78, 0.86, 0.98), c * vec3(1.12, 1.1, 0.88), smoothstep(0.3, 0.7, n));
  float sun = smoothstep(0.6, 1.0, light);
  vec3 dark = c * vec3(0.55, 0.7, 0.8), bright = c * vec3(1.3, 1.25, 0.8);
  float pick;
  // Big strokes, then small ones over them (sizes dividing WRAP); each size gone well before a dab's width is down to a
  // few pixels (any finer, and they shimmer like static as the view moves).
  for (int s = 0; s < 2; s++) {
    float g = s == 0 ? 4.0 : 1.0, fade = 1.0 - smoothstep(0.03 * g, 0.1 * g, px);
    if (fade <= 0.0) continue;
    uint seed = uint(s) * 2u;
    float under = dabs(v_wrapped, g, seed, dir, up, vec3(0.75, 0.16, 0.45), 0.8, pick);
    c = mix(c, dark * (0.92 + 0.16 * pick), under * 0.7 * fade);
    float over = dabs(v_wrapped + 0.37 * g, g, seed + 1u, dir, up, vec3(0.6, 0.12, 0.45), 0.55, pick);
    c = mix(c, bright * (0.92 + 0.16 * pick), over * (0.35 + 0.6 * sun) * fade);
  }
  // Flowers: a few in a hundred cells of 1.5 m, a dot of yellow, white or pink.
  float bloomFade = 1.0 - smoothstep(0.015, 0.04, px);
  if (bloomFade > 0.0) {
    float bloom = dabs(v_wrapped, 1.5, 9u, dir, up, vec3(0.05, 0.05, 0.4), 0.04, pick);
    vec3 petal = pick < 0.5 ? vec3(1.0, 0.86, 0.3) : pick < 0.8 ? vec3(0.98, 0.97, 0.92) : vec3(0.98, 0.6, 0.72);
    c = mix(c, petal / max(light, 0.6), bloom * bloomFade);
  }
  return c;
}
// Forest from afar: rounded clumps of foliage on a jittered grid, at two sizes, each lit on its sun side (the clump
// again, shifted toward the sun) over dark blue-green gaps. Gone into the plain forest color once a clump is a few
// pixels.
// Each clump is a conifer's dark green or, as often as the forest's leaf type says (it's always autumn), a deciduous
// tree's gold, orange or red; conifers in stands (where slow noise is below their share, as world trees.ts); far off,
// their average.
vec3 canopy(vec3 forest) {
  vec3 up = u_axes[2];
  vec3 sun = u_sunEcef - dot(u_sunEcef, up) * up;
  sun = length(sun) > 1e-3 ? normalize(sun) : u_axes[1];
  float px = length(fwidth(v_wrapped));
  float share = turned();
  float stand = clamp(0.5 + (0.65 * noise(v_ecef / 150.0) + 0.35 * noise(v_ecef / 71.0 + 17.3) - 0.5) * 2.2, 0.0, 1.0);
  vec3 conifer = u_cover[0] * vec3(0.8, 0.95, 0.9);
  vec3 c = forest;
  float pick, topPick;
  for (int s = 0; s < 2; s++) {
    float g = s == 0 ? 40.0 : 12.0, fade = 1.0 - smoothstep(0.1 * g, 0.3 * g, px);
    if (fade <= 0.0) continue;
    uint seed = 40u + uint(s) * 2u;
    vec3 size = vec3(0.55, 0.55, 0.6);
    float clump = dabs(v_wrapped, g, seed, sun, up, size, 0.95, pick);
    float top = dabs(v_wrapped - 0.22 * g * sun, g, seed, sun, up, size * 0.8, 0.95, topPick);
    bool broad = stand + 0.12 * (fract(pick * 11.3) - 0.5) >= 1.0 - share;
    vec3 body = broad ? autumn(fract(pick * 7.31)) : conifer * (0.9 + 0.2 * fract(pick * 3.7));
    vec3 gap = mix(conifer, body, 0.35) * vec3(0.45, 0.55, 0.65), lit = body * vec3(1.3, 1.25, 1.05);
    vec3 here = mix(gap, body, clump);
    here = mix(here, lit, top * clump * 0.6);
    c = mix(c, here, fade * (s == 0 ? 1.0 : 0.7));
  }
  return c;
}
// Water: a deep teal, paler toward the sky's color at a grazing angle; long thin ripples lying across the wind and
// drifting with it (a few % of the clouds' drift: the cloud layer's wind, slowed to the water's), pale ones catching
// the sky over darker ones, and where they turn the sun toward the eye, glints. n: the surface's normal (view frame).
vec3 water(vec3 base, float light, vec3 n) {
  vec3 up = u_axes[2];
  vec3 wind = u_cloudOffset - dot(u_cloudOffset, up) * up;
  wind = length(wind) > 20.0 ? normalize(wind) : u_axes[0];
  vec3 crest = cross(up, wind);  // ripples lie across the wind
  vec3 p = v_wrapped - mod(u_cloudOffset * 0.03, ${WRAP}.0);
  float px = length(fwidth(v_wrapped));
  vec3 v = normalize(u_eye - v_world);
  float grazing = pow(1.0 - max(dot(n, v), 0.0), 3.0);
  vec3 c = mix(mix(base, vec3(0.1, 0.36, 0.52), 0.6), u_sky * 1.05, grazing * 0.7);
  float wash = noise(v_ecef / 70.0) * 0.6 + noise(v_ecef / 17.0) * 0.4;
  c *= mix(0.88, 1.1, smoothstep(0.3, 0.7, wash));
  // Toward the sun's reflection the ripples glint.
  float sunLen = length(u_sun);
  float glint = sunLen > 0.01 ? smoothstep(0.9, 0.99, dot(reflect(-v, n), u_sun / sunLen)) : 0.0;
  vec3 pale = mix(u_sky * 1.15, vec3(1.0, 0.98, 0.9), 0.5), deep = c * vec3(0.62, 0.72, 0.82);
  float pick;
  for (int s = 0; s < 2; s++) {
    float g = s == 0 ? 8.0 : 2.0, fade = 1.0 - smoothstep(0.03 * g, 0.1 * g, px);
    if (fade <= 0.0) continue;
    uint seed = 20u + uint(s) * 2u;
    float under = dabs(p, g, seed, crest, up, vec3(0.8, 0.07, 0.45), 0.7, pick);
    c = mix(c, deep, under * 0.55 * fade);
    float over = dabs(p + 0.41 * g, g, seed + 1u, crest, up, vec3(0.6, 0.05, 0.45), 0.5, pick);
    c = mix(c, mix(pale, vec3(1.3, 1.25, 1.1), glint) / max(light, 0.6), over * (0.45 + 0.5 * glint) * fade);
  }
  return c;
}`;

const VERTEX = `#version 300 es
uniform mat4 u_view;
uniform mat4 u_model;
uniform vec3 u_colors[${MAX_MATERIALS}];
in vec3 a_pos;
in vec4 a_normal;     // x, y, z, and how occluded (0..1: walls darken toward the ground)
in uint a_mat;
in float a_shade;
in vec4 a_facade;     // m along the wall from its first bay, m above the floor level, the bays' width, the wall's top above it
in float a_floor;     // floor height, dm (0: no windows), + 128 for a shop's ground floor
in uint a_paint;      // index into u_paints; 0: the material's color
in float a_start;     // where its windows (a shop's: its shopfront) start, m above the floor level
in float a_glow;      // 0..1: how much its roads glow at night, lamps unseen (a coarse tile's streets: by how built up)
uniform vec3 u_paints[${MAX_PAINTS}];
uniform vec4 u_windows[${MAX_MATERIALS}];  // per material: bay width, window width, sill, window height (m); 0: none
uniform bool u_terrain;    // ground: natural kinds colored per pixel by height and slope
uniform vec3 u_origin;     // the cell frame's origin, ECEF (m; a float's half metre is plenty for noise)
uniform mat3 u_axes;       // its east, north, up
uniform vec3 u_wrap;       // its origin less the nearest multiple of WRAP m in each axis (ECEF, exact in a float)
out vec3 v_world;
out float v_height;        // above the ellipsoid, m: the frame sits on it, and the Earth curves away below its plane
out vec3 v_ecef;
out vec3 v_cellNormal;     // in the cell's frame: its z is up
out vec2 v_cell;           // in the cell's frame: where it is on the land cover's grid
flat out float v_natural;
flat out float v_timber;   // a timber-framed façade (Japan's walls): posts, beams, shōji and lattice for windows
flat out float v_meadow;   // painted as a meadow (u_paint): 2 mapped grass, 1 a lot, 0 neither
flat out float v_water;    // water: painted with ripples (u_paint)
out vec3 v_wrapped;        // ECEF less a multiple of WRAP m: precise to a millimetre, for the strokes
out vec4 v_facade;
out float v_floor;
out float v_shop;
out float v_start;
out vec4 v_window;
out vec3 v_normal;
out vec3 v_color;
out float v_occluded;
out float v_glow;
out float v_sky;
void main() {
  vec4 world = u_model * vec4(a_pos, 1.0);
  v_sky = a_glow;
  v_glow = a_mat == ${ASPHALT}u ? 1.0 : 0.0;
  gl_Position = u_view * world;
  v_world = world.xyz;
  v_normal = mat3(u_model) * a_normal.xyz;
  v_occluded = a_normal.w;
  v_color = (a_paint > 0u ? u_paints[a_paint] : u_colors[a_mat]) * (0.9 + 0.2 * a_shade);
  v_facade = a_facade;
  v_start = a_start;
  v_shop = a_floor >= 128.0 ? 1.0 : 0.0;
  v_timber = a_paint >= ${TIMBER_PAINTS[0]}u && a_paint < ${TIMBER_PAINTS[0] + TIMBER_PAINTS[1]}u ? 1.0 : 0.0;
  v_floor = mod(a_floor, 128.0) * 0.1;
  v_window = u_windows[a_mat];
  v_height = a_pos.z + dot(a_pos.xy, a_pos.xy) / (2.0 * 6371000.0);
  v_ecef = u_origin + u_axes * a_pos;
  v_cellNormal = a_normal.xyz;
  v_cell = a_pos.xy;
  v_meadow = !u_terrain ? 0.0 : a_mat == ${GRASS}u ? 2.0 : a_mat == ${LOT}u ? 1.0 : 0.0;
  v_water = u_terrain && a_mat == ${WATER}u ? 1.0 : 0.0;
  v_wrapped = u_wrap + u_axes * a_pos;
  v_natural = u_terrain && (a_mat == ${NATURAL.join("u || a_mat == ")}u) ? 1.0 : 0.0;
  // The land cover's guessed forest, rock and snow start as open ground; the bands below decide (grass keeps its own).
  if (v_natural > 0.5 && a_mat != ${GRASS}u) v_color = u_colors[${LOT}] * (0.9 + 0.2 * a_shade);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;  // ints default to mediump: 16-bit on ANGLE/Vulkan, which breaks the meadow's hash
uniform vec3 u_eye;
uniform vec3 u_sky;
uniform vec2 u_fog;
uniform vec3 u_sun;   // unit vector toward the sun
uniform vec3 u_cover[4];  // natural ground above the plains: forest, tundra, rock, snow
uniform vec3 u_colors[${MAX_MATERIALS}];  // per material (the vertex stage's): grass for observed grassland
uniform bool u_trees;     // trees stand on this cell's forest (tree-layer.ts): its ground there is the grass under them
uniform bool u_hasCover;  // observed land cover (WorldCover) under the cell: it decides trees, grass and crops
uniform highp usampler2D u_landCover;
uniform vec4 u_coverGrid; // its grid in the cell's frame: x0, y0, size (m), pixels across
uniform vec4 u_fields;    // fields on its cropland: length, width, the bank between them (m), layout; by its country
uniform vec4 u_bands;     // where forest, tundra, rock and snow begin, m above the ellipsoid
uniform vec4 u_jitter;    // how far noise moves each band's edge, m
uniform bool u_terrain;
uniform mat3 u_axes;      // the cell frame's east, north, up (ECEF)
uniform bool u_paint;     // the watercolour look (paint.ts): grass painted as a meadow
uniform float u_golden;   // how golden the hour is, or how far into night (light.ts): the lamps come on with it
uniform vec2 u_glowFrom;  // the distances (m) a_glow fades in over
uniform vec2 u_skyFrom;   // the distances (m) a_glow's skyglow on all the ground fades in over
${CLOUD_GLSL}
${LIGHT_GLSL}
${SHADOW_GLSL}
${LAMP_GLSL}
in vec3 v_world;
in float v_height;
in vec3 v_ecef;
in vec3 v_cellNormal;
in vec2 v_cell;
flat in float v_natural;
flat in float v_timber;
flat in float v_meadow;
flat in float v_water;
in vec3 v_wrapped;
in vec3 v_normal;
in vec3 v_color;
in float v_occluded;
in float v_glow;
in float v_sky;
in vec4 v_facade;
in float v_floor;
in float v_shop;
in float v_start;
in vec4 v_window;
out vec4 color;
// The land cover here (its class, and the forest's leaf type): its grid's pixel, the place nudged by noise (a few
// metres, or most of a pixel on coarse grids) so edges come out brushed, not in squares.
uvec2 landCover() {
  float texel = u_coverGrid.z / u_coverGrid.w;
  vec2 nudge = vec2(noise(v_ecef / 23.0), noise(v_ecef / 23.0 + 7.3)) - 0.5;
  nudge += 0.35 * (vec2(noise(v_ecef / 6.0), noise(v_ecef / 6.0 + 3.1)) - 0.5);
  vec2 at = (v_cell - u_coverGrid.xy) / texel + nudge * max(24.0, 1.2 * texel) / texel;
  ivec2 px = clamp(ivec2(floor(at)), ivec2(0), ivec2(int(u_coverGrid.w) - 1));
  return texelFetch(u_landCover, px, 0).rg;
}
// It's always autumn: how much of a forest of this leaf type (landcover.arrow's leaf) turns, and the colors it turns.
float deciduous(uint leaf) {
  return leaf == 1u ? 0.08 : leaf == 2u ? 0.15 : leaf == 3u ? 0.95 : leaf == 4u ? 0.9 : leaf == 5u ? 0.55 : 0.5;
}
vec3 autumn(float pick) {
  return pick < 0.3 ? vec3(0.86, 0.64, 0.14) : pick < 0.6 ? vec3(0.86, 0.4, 0.1) : pick < 0.85 ? vec3(0.68, 0.16, 0.09)
    : vec3(0.62, 0.6, 0.2);  // gold, orange, red, and some still turning
}
// The forest's own share of autumn here (unknown without land cover: then as mixed).
float turned() {
  return u_hasCover ? deciduous(landCover().y) : 0.5;
}
${MEADOW_GLSL}
const vec3 GLASS = vec3(0.13, 0.17, 0.22);
// A lit window's lamplight, and the share of windows lit at golden hour (shops always are: they're open).
const vec3 LAMP = vec3(1.0, 0.76, 0.44);
const float LIT = 0.6;
// How much dimmer a cast shadow is than the sky's light alone (beyond losing the sun's).
const float SHADE = 0.25;
// Autumn fields (it always is): ripe gold, straw stubble, ploughed earth, and a few still green.
const vec3 RIPE = vec3(0.84, 0.7, 0.32), STUBBLE = vec3(0.79, 0.71, 0.5), PLOUGHED = vec3(0.47, 0.36, 0.25);
const vec3 DRY = vec3(0.74, 0.66, 0.46), IRRIGATED = vec3(0.4, 0.58, 0.24);
// The US's cropland: the survey grid's quarter sections (u_fields.x across), most holding a center pivot's circle
// (irrigated green, ripe gold or stubble, faint rings where its wheels run), the corners dry grass; the rest strips
// east to west. The grid is measured from the 6th Principal Meridian and the 40th parallel (Kansas, Nebraska and
// beyond), east along parallels and north along meridians, so its lines fall near the section-line roads there
// (other states' surveys start elsewhere: off by up to a quarter section).
vec3 pivots(vec3 grass) {
  // Geodetic latitude and longitude from ECEF (Bowring's one step, plenty near the ground).
  float pr = length(v_ecef.xy), lon = atan(v_ecef.y, v_ecef.x);
  float lat = atan(v_ecef.z, pr * (1.0 - 0.00669438));
  const float R = 6378137.0, D = 0.0174532925;
  vec2 q = vec2((lon - (-97.368889 * D)) * R * cos(lat), (lat - 40.0 * D) * R);
  float size = u_fields.x;
  vec2 cell = floor(q / size), at = q - cell * size;
  vec3 h = vec3(pcg3d(uvec3(ivec3(ivec2(cell), 7) & 0xffff) + uvec3(19u, 23u, 29u))) / 4294967295.0;
  vec2 px = max(fwidth(q), vec2(1e-3));
  vec3 c;
  if (h.x < 0.78) {
    float d = distance(at, vec2(0.5 * size)), r = 0.49 * size;
    vec3 crop = h.y < 0.45 ? IRRIGATED : h.y < 0.75 ? RIPE : STUBBLE;
    crop *= 0.92 + 0.16 * h.z;
    // The pivot's wheel tracks: rings every 55 m, faint, gone before they'd shimmer.
    float ring = 1.0 - smoothstep(0.0, 1.2 + px.x, abs(mod(d, 55.0) - 27.5) - 26.0);
    crop *= 1.0 - 0.1 * ring * (1.0 - smoothstep(1.0, 4.0, px.x));
    c = mix(crop, DRY * (0.95 + 0.1 * h.z), smoothstep(r - px.x, r + px.x, d));
  } else {
    // Strips east to west, 100 m wide, alternating crop and fallow.
    float strip = floor(at.y / 100.0);
    c = mod(strip + floor(h.y * 2.0), 2.0) < 1.0 ? RIPE * (0.95 + 0.1 * h.z) : PLOUGHED;
  }
  // The section line: a track around each quarter section.
  vec2 edge = min(at, size - at);
  float track = 1.0 - smoothstep(0.5 * u_fields.z - px.x, 0.5 * u_fields.z + px.x, min(edge.x, edge.y));
  return mix(c, DRY * 0.85, track);
}
// Cropland as fields: farm blocks of 256 m (3D cells in ECEF, cut by the ground), each turned its own way and cut
// into fields of u_fields' size (a little varied), each a color by a hash of where it is; banks of grass between them;
// rows up close, along each field, fading before they'd shimmer.
vec3 fields(vec3 grass) {
  if (u_fields.w > 0.5) return pivots(grass);
  vec3 block = floor(v_wrapped / 256.0);
  vec3 r = vec3(pcg3d(uvec3(mod(block, ${WRAP / 256}.0)) + uvec3(77u, 91u, 13u))) / 4294967295.0;
  float a = r.x * 3.14159;
  vec3 e1 = cos(a) * u_axes[0] + sin(a) * u_axes[1], e2 = cross(u_axes[2], e1);
  vec2 size = u_fields.xy * (0.8 + 0.4 * r.yz);
  vec2 q = vec2(dot(v_wrapped, e1), dot(v_wrapped, e2));
  vec2 cell = floor(q / size), at = q - cell * size;
  vec3 h = vec3(pcg3d(uvec3(ivec3(ivec2(cell), int(block.x + block.y + block.z)) & 0xffff) + uvec3(5u, 3u, 11u))) / 4294967295.0;
  vec3 c = h.x < 0.45 ? RIPE : h.x < 0.75 ? STUBBLE : h.x < 0.9 ? PLOUGHED : grass * vec3(1.05, 1.08, 0.8);
  c *= 0.92 + 0.16 * h.y;
  vec2 px = max(fwidth(q), vec2(1e-3));
  // Rows along the field's length, 0.75 m apart.
  float row = abs(fract(at.y / 0.75) - 0.5) * 2.0;
  c *= 1.0 - 0.08 * (1.0 - smoothstep(0.3, 0.7, row)) * (1.0 - smoothstep(0.08, 0.25, px.y));
  // The bank around each field: grass, a bank's width, antialiased (and its average far off).
  vec2 edge = min(at, size - at);
  float bank = 1.0 - smoothstep(0.5 * u_fields.z - px.x, 0.5 * u_fields.z + px.x, min(edge.x, edge.y));
  bank = mix(bank, u_fields.z * (size.x + size.y) / (size.x * size.y), smoothstep(0.5, 2.0, max(px.x, px.y) / u_fields.z));
  return mix(c, grass * 0.95, clamp(bank, 0.0, 1.0));
}
const vec3 TIMBER = vec3(0.2, 0.15, 0.11), PAPER = vec3(0.9, 0.87, 0.78), CEDAR = vec3(0.5, 0.36, 0.24);
// A Japanese façade over the wall (its plaster or boards), in place of a Western house's windows: dark posts at every
// bay's edge, a sill beam at each floor line, a head beam over the openings and one under the eaves; between the posts
// sliding panels nearly bay to bay, shōji (paper in a thin grid) or, in about a quarter of the bays, wooden lattice
// (koshi: slats). u, v: m along and up the wall; cell.x: from the bay's middle; top: the wall's height; far: how much
// to draw averages instead of lines (fw: m per pixel). glow: how much of the pixel lamplight shows through (paper, or
// the gaps between slats a little).
vec3 timber(vec3 wall, float u, float v, float cx, float fh, float bay, float top, float inside, float far, vec2 fw, out float glow) {
  float y = mod(v, fh), level = floor(v / fh);
  float edge = 0.5 * bay;
  float post = smoothstep(edge - 0.16 - fw.x, edge - 0.16 + fw.x, abs(cx));
  float beam = max(1.0 - smoothstep(0.15 - fw.y, 0.15 + fw.y, y), smoothstep(top - 0.22 - fw.y, top - 0.22 + fw.y, v));
  float sill = level < 0.5 ? 0.15 : 0.8, head = fh - 0.45;
  beam = max(beam, step(head, y) * (1.0 - smoothstep(head + 0.14 - fw.y, head + 0.14 + fw.y, y)));
  float panel = step(abs(cx), edge - 0.16) * step(sill, y) * step(y, head);
  float frame = inside * max(post, beam);
  // Far off, the average: about a third of the wall timber, half of it panel.
  vec3 c = mix(wall, TIMBER, mix(frame, 0.3, far));
  float h = fract(sin(dot(vec2(floor(u / bay), level), vec2(12.9898, 78.233))) * 43758.5453);
  vec3 fill;
  if (h < 0.25) {
    // Koshi: cedar slats 5 cm wide every 9 cm, over a dark inside.
    float slat = 1.0 - smoothstep(0.55 - fw.x / 0.09, 0.55 + fw.x / 0.09, abs(fract(cx / 0.09) - 0.5) * 2.0);
    float s = mix(slat, 0.55, smoothstep(0.02, 0.05, fw.x));
    fill = mix(TIMBER * 0.55, CEDAR, s);
    glow = 0.35 * (1.0 - s);
  } else {
    // Shōji: paper in a grid of thin bars, 30 cm across, 40 cm up.
    vec2 g = abs(fract(vec2(cx / 0.3, (y - sill) / 0.4)) - 0.5) * vec2(0.3, 0.4);
    float bar = max(1.0 - smoothstep(0.012, 0.012 + fw.x, g.x), 1.0 - smoothstep(0.012, 0.012 + fw.y, g.y));
    float b = mix(bar, 0.12, smoothstep(0.01, 0.03, max(fw.x, fw.y)));
    fill = mix(PAPER, TIMBER, b);
    glow = 0.8 * (1.0 - b);
  }
  glow *= inside * mix(panel, 0.5, far);
  return mix(c, fill, inside * mix(panel, 0.5, far));
}
// Natural ground by height and slope (decision 26, back from the Rust land cover's flat triangles): the plains keep
// their kind's color, then montane forest, alpine tundra past the treeline, rock, and snow, each band's edge moved by
// noise (from ECEF, so it matches across cells) so bands don't read as contour lines. Steep ground is rock at any
// height; snow doesn't hold on the steepest.
// With observed land cover, it decides instead of the forest band: trees are forest, grassland and cropland their own
// greens, the rest the kind's color; the bands above the treeline still apply.
vec3 natural(vec3 plains, float up, out float open, out float forest, out float crop) {
  float wobble = noise(v_ecef / 2000.0);
  vec4 edge = u_bands + (wobble - 0.5) * 2.0 * u_jitter;
  vec3 c = plains;
  float wild;
  crop = 0.0;
  if (u_hasCover) {
    uint kind = landCover().x;
    if (kind == ${GRASSLAND}u) c = u_colors[${GRASS}];
    crop = kind == ${CROPLAND}u ? 1.0 : 0.0;
    if (crop > 0.5) c = fields(u_colors[${GRASS}]);
    wild = kind == ${TREES}u ? 1.0 : 0.0;
    if (wild > 0.5 && u_trees) {
      c = u_colors[${GRASS}] * vec3(0.78, 0.88, 0.78);  // the forest floor: shaded grass
      wild = 0.0;
    }
  } else {
    wild = smoothstep(edge.x - 150.0, edge.x + 150.0, v_height);
  }
  // Forest: its conifers' green, in patches its deciduous trees' autumn colors (as much as its leaf type says).
  float fall = turned() * smoothstep(0.3, 0.7, noise(v_ecef / 45.0) * 0.7 + noise(v_ecef / 12.0) * 0.3);
  c = mix(c, mix(u_cover[0], autumn(noise(v_ecef / 70.0)), fall), wild);
  float tundra = smoothstep(edge.y - 60.0, edge.y + 60.0, v_height);
  c = mix(c, u_cover[1], tundra);
  float rock = max(smoothstep(edge.z - 80.0, edge.z + 80.0, v_height), 1.0 - smoothstep(0.70, 0.82, up));
  c = mix(c, u_cover[2], rock);
  c = mix(c, u_cover[3], smoothstep(edge.w - 60.0, edge.w + 60.0, v_height) * smoothstep(0.55, 0.7, up));
  open = (1.0 - wild) * (1.0 - rock);
  forest = wild * (1.0 - tundra) * (1.0 - rock);
  // A little mottling in the mountains, so they aren't one flat color up close; the plains keep their exact colors.
  return c * (1.0 + max(wild, rock) * 0.12 * (noise(v_ecef / 90.0) - 0.5));
}
void main() {
  vec3 n = normalize(v_normal);
  // In something's shadow (shadow.ts): no direct sun, and the sky's light a little dimmer there too.
  float facing = max(dot(n, u_sun), 0.0);
  float sunlight = facing > 0.0 ? sunlit(v_world, n) : 1.0;
  float direct = facing * sunlight;
  float light = (0.55 + 0.45 * direct + 0.08 * n.z) * (1.0 - 0.45 * v_occluded) * (1.0 - SHADE * (1.0 - sunlight));
  float open = 1.0, forest = 0.0, crop = 0.0;
  vec3 surface = v_natural > 0.5 ? natural(v_color, normalize(v_cellNormal).z, open, forest, crop) : v_color;
  if (u_paint && (v_meadow > 0.5 || v_natural > 0.5)) {
    // Forest is canopy, near and far (until trees stand on it). Mapped grass (lawns, parks) stays meadow, though the
    // height bands guess forest there.
    if (v_meadow > 1.5 && !u_hasCover) { open += forest; forest = 0.0; }
    if (forest > 0.0) surface = mix(surface, canopy(surface), forest);
    if (open > 0.0) surface = mix(surface, meadow(surface, light), open * (1.0 - crop));  // fields keep their colors
  }
  if (u_paint && v_water > 0.5) surface = water(surface, light, n);
  // Cloud shadows on the ground: the cloud layer where the ray toward the sun crosses it.
  float sunUp = dot(u_sunEcef, u_axes[2]);
  if (u_terrain && u_cloudCover > 0.0 && sunUp > 0.05 && v_height < u_cloudBase) {
    float shadow = cloudDensity(v_ecef + u_sunEcef * ((u_cloudBase - v_height) / sunUp), 2);
    light *= 1.0 - 0.3 * shadow * min(1.0, length(u_sunEcef));
    direct *= 1.0 - shadow;
  }
  vec2 fw = max(fwidth(v_facade.xy), vec2(1e-4));  // m per pixel along and up the wall (outside the branch)
  float fh = v_floor, bay = v_window.x;
  float lamp = 0.0;  // how much of the pixel is a lit window
  if (fh > 0.0 && bay > 0.0) {
    float ww = v_window.y, sill = v_window.z, wh = min(v_window.w, fh - sill - 0.3);
    float u = v_facade.x, v = v_facade.y, span = v_facade.z, top = v_facade.w, start = v_start;
    float cy = mod(v, fh) - sill;
    // A shop's ground floor: a shopfront, glass nearly bay to bay, from just off its sill to under its sign, at the
    // first floor line a door and its headroom (2.5 m: DOOR) above the sill (streetTop).
    float street = fh * ceil((start + 2.5) / fh - 1e-4);
    if (v_shop > 0.5 && v < street) {
      ww = 0.86 * bay;
      sill = 0.35;
      wh = street - start - 0.8 - sill;
      cy = v - start - sill;
    }
    float floors = floor(top / fh + 0.01);
    float inside = step(0.0, u) * step(u, span) * step(start, v) * step(v, floors * fh);
    vec2 cell = vec2(mod(u, bay) - 0.5 * bay, cy);
    // How much of the pixel is glass, with a pixel's antialiasing at the window's edges.
    float glass = clamp((0.5 * ww - abs(cell.x)) / fw.x + 0.5, 0.0, 1.0) * clamp(min(cell.y, wh - cell.y) / fw.y + 0.5, 0.0, 1.0);
    float far = smoothstep(0.25, 0.6, max(fw.x / bay, fw.y / fh));
    glass = inside * mix(glass, (ww / bay) * (wh / fh), far);
    // Which windows are lit: an integer hash of the bay, the floor and the wall (its span, rounded: interpolated, it
    // wobbles per pixel), so it holds still; far off, the share.
    ivec3 key = ivec3(floor(u / bay), floor(v / fh), round(span * 4.0)) & 0xffff;
    float h = float(pcg3d(uvec3(key) + uvec3(31u, 17u, 7u)).x) / 4294967295.0;
    float lit = v_shop > 0.5 && v < street ? 1.0 : mix(step(h, LIT), LIT, far);
    if (v_timber > 0.5) {
      float glow;
      surface = timber(surface, u, v, cell.x, fh, bay, top, inside, far, fw, glow);
      lamp = glow * lit;
    } else {
      surface = mix(surface, GLASS, 0.85 * glass);
      lamp = glass * lit;
    }
  }
  float d = distance(v_world, u_eye);
  // Lamplight is its own light: over the lit surface, not lit by the sun. The street lamps' (lamplight.ts) adds.
  vec3 shaded = mix(surface * (light * tint(direct) + lamplight(v_world)), LAMP, 0.9 * clamp(lamp * u_golden, 0.0, 1.0));
  // Far streets, past the lamps' maps: lit as far as they're built up.
  // And all its ground, faintly: the city's skyglow.
  if (v_sky > 0.0) {
    shaded += (${STREET_GLOW} * v_glow * smoothstep(u_glowFrom.x, u_glowFrom.y, d)
      + ${SKY_GLOW} * surface * smoothstep(u_skyFrom.x, u_skyFrom.y, d)) * v_sky * u_lampOn * u_mains;
  }
  color = vec4(mix(shaded, u_sky, smoothstep(u_fog.x, u_fog.y, d)), 1.0);
}`;

export interface SolidLayer {
  /** Whether trees stand on its forest this frame (the ground's: then grass there, not canopy). */
  trees: boolean;
  /** runs: only these (first index, index count) pairs, the first `runCount` of them; triangles drawn. */
  draw(f: Frame, model: Float32Array, sun: readonly [number, number, number], runs?: Uint32Array, runCount?: number): number;
  /** Into the sun's shadow map (shadow.ts): light, the view frame → its clip space. */
  drawDepth(light: Float32Array, model: Float32Array): void;
  dispose(): void;
}

const DEPTH_VERTEX = `#version 300 es
uniform mat4 u_light;
uniform mat4 u_model;
in vec3 a_pos;
void main() { gl_Position = u_light * u_model * vec4(a_pos, 1.0); }`;
const depthPrograms = new WeakMap<WebGL2RenderingContext, { p: WebGLProgram; light: WebGLUniformLocation | null; model: WebGLUniformLocation | null }>();

function compile(gl: WebGL2RenderingContext, type: GLenum, source: string): WebGLShader {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, source);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`shader: ${gl.getShaderInfoLog(s)}`);
  return s;
}

const programs = new WeakMap<WebGL2RenderingContext, WebGLProgram>();
const emptyCovers = new WeakMap<WebGL2RenderingContext, WebGLTexture>();

function program(gl: WebGL2RenderingContext): WebGLProgram {
  let p = programs.get(gl);
  if (p) return p;
  p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
  ["a_pos", "a_normal", "a_mat", "a_shade", "a_facade", "a_floor", "a_paint", "a_start", "a_glow"].forEach((name, i) => gl.bindAttribLocation(p!, i, name));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`program: ${gl.getProgramInfoLog(p)}`);
  programs.set(gl, p);
  return p;
}

export function createSolidLayer(
  gl: WebGL2RenderingContext,
  mesh: Omit<BuildingMesh, "indices" | "facade" | "floor" | "start" | "paint"> & {
    indices: Uint16Array | Uint32Array; facade?: Float32Array; floor?: Uint8Array; start?: Float32Array; paint?: Uint8Array;
    glow?: Uint8Array;  // per vertex, 0..255: its roads' glow at night, lamps unseen (ground)
    glowFrom?: [number, number];  // the distances (m) that glow fades in over: default where the lamps' maps end
    skyFrom?: [number, number];  // the distances (m) the skyglow on all its ground fades in over: default glowFrom's
  },
  colors: Float32Array,
  windows?: Float32Array,  // vec4 per material (window style), for buildings
  paints?: Float32Array,   // vec3 per paint index, for buildings
  terrain?: { frame: CellFrame; style: TerrainStyle; cover?: LandCover },  // ground: the cell's frame, how natural ground is colored, what grows on it
): SolidLayer {
  if (colors.length > 3 * MAX_MATERIALS) throw new Error("too many materials");
  const p = program(gl);
  const u = (name: string) => gl.getUniformLocation(p, name);
  const uWindows = u("u_windows"), noWindows = new Float32Array(4 * MAX_MATERIALS);
  if ((paints?.length ?? 0) > 3 * MAX_PAINTS) throw new Error("too many paints");
  const uPaints = u("u_paints"), noPaints = new Float32Array(3 * MAX_PAINTS);
  const uView = u("u_view"), uModel = u("u_model"), uColors = u("u_colors"), uEye = u("u_eye"), uSky = u("u_sky"), uFog = u("u_fog"), uSun = u("u_sun");
  const uGlowFrom = u("u_glowFrom"), glowFrom = mesh.glowFrom ?? [GLOW_FROM, GLOW_FULL];
  const uSkyFrom = u("u_skyFrom"), skyFrom = mesh.skyFrom ?? glowFrom;
  const uGolden = u("u_golden"), uTerrain = u("u_terrain"), uOrigin = u("u_origin"), uAxes = u("u_axes"), uWrap = u("u_wrap"), uPaint = u("u_paint");
  const uCover = u("u_cover"), uBands = u("u_bands"), uJitter = u("u_jitter");
  const axes = terrain && new Float32Array([...terrain.frame.east, ...terrain.frame.north, ...terrain.frame.up]);
  const uFields = u("u_fields"), uTrees = u("u_trees"), uHasCover = u("u_hasCover"), uLandCover = u("u_landCover"), uCoverGrid = u("u_coverGrid");
  const cover = terrain?.cover, coverTexture = cover ? coverTextureOf(gl, cover) : noCover(gl);
  const wrap = terrain && new Float32Array(terrain.frame.origin.map((o) => o - Math.round(o / WRAP) * WRAP));

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const buffers = [
    { data: mesh.positions, size: 3, type: gl.FLOAT, normalized: false, stride: 0 },
    { data: mesh.normals, size: 4, type: gl.BYTE, normalized: true, stride: 4 },
    { data: mesh.material, size: 1, type: gl.UNSIGNED_BYTE, normalized: false, stride: 0, integer: true },
    { data: mesh.shade, size: 1, type: gl.UNSIGNED_BYTE, normalized: true, stride: 0 },
    ...(mesh.facade && mesh.floor && mesh.paint && mesh.start ? [
      { data: mesh.facade, size: 4, type: gl.FLOAT, normalized: false, stride: 0 },
      { data: mesh.floor, size: 1, type: gl.UNSIGNED_BYTE, normalized: false, stride: 0 },
      { data: mesh.paint!, size: 1, type: gl.UNSIGNED_BYTE, normalized: false, stride: 0, integer: true },
      { data: mesh.start!, size: 1, type: gl.FLOAT, normalized: false, stride: 0 },
    ] : []),
  ].map((a, i) => {
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, a.data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(i);
    if (a.integer) gl.vertexAttribIPointer(i, a.size, a.type, a.stride, 0);
    else gl.vertexAttribPointer(i, a.size, a.type, a.normalized, a.stride, 0);
    return buf;
  });
  if (mesh.glow) {
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.glow, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(GLOW_ATTRIBUTE);
    gl.vertexAttribPointer(GLOW_ATTRIBUTE, 1, gl.UNSIGNED_BYTE, true, 0, 0);
    buffers.push(buf);
  }
  const idx = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idx);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  const count = mesh.indices.length;
  const indexType = mesh.indices instanceof Uint16Array ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT;
  const indexBytes = mesh.indices.BYTES_PER_ELEMENT;

  return {
    trees: false,
    draw(f, model, sun, runs, runCount = 0) {
      if (count === 0 || (runs && runCount === 0)) return 0;
      gl.useProgram(p);
      // Without façades, their attributes are constants (context state, not the vertex array's): no windows.
      if (!mesh.facade) {
        gl.vertexAttrib4f(4, 0, 0, 0, 0);
        gl.vertexAttrib1f(5, 0);
        gl.vertexAttribI4ui(6, 0, 0, 0, 0);
        gl.vertexAttrib1f(7, 0);
      }
      gl.uniform4fv(uWindows, windows ?? noWindows);
      gl.uniform3fv(uPaints, paints ?? noPaints);
      gl.uniformMatrix4fv(uView, false, f.view);
      gl.uniformMatrix4fv(uModel, false, model);
      gl.uniform3fv(uColors, colors);
      gl.uniform3f(uEye, f.eye[0], f.eye[1], f.eye[2]);
      gl.uniform3fv(uSky, f.sky);
      setLightUniforms(gl, p, f.light);
      f.shadows?.bind(p);
      f.lamps?.bind(p);
      gl.uniform1f(uGolden, Math.max(f.light.golden, f.light.night) * f.light.mains);
      gl.uniform2f(uGlowFrom, glowFrom[0], glowFrom[1]);
      gl.uniform2f(uSkyFrom, skyFrom[0], skyFrom[1]);
      gl.uniform2f(uFog, f.fog[0], f.fog[1]);
      gl.uniform3f(uSun, sun[0], sun[1], sun[2]);
      gl.uniform1i(uTerrain, terrain ? 1 : 0);
      // An integer sampler needs an integer texture bound whether it's read or not: an empty one without cover.
      gl.activeTexture(gl.TEXTURE0 + COVER_UNIT);
      gl.bindTexture(gl.TEXTURE_2D, coverTexture);
      gl.activeTexture(gl.TEXTURE0);
      gl.uniform1i(uLandCover, COVER_UNIT);
      gl.uniform1i(uHasCover, cover ? 1 : 0);
      gl.uniform1i(uTrees, this.trees ? 1 : 0);
      if (cover) gl.uniform4f(uCoverGrid, cover.x0, cover.y0, cover.size, cover.n);
      if (cover) gl.uniform4fv(uFields, FIELD_STYLES[cover.country ?? 0] ?? FIELD_STYLES[0]!);
      if (terrain) {
        const { frame, style } = terrain;
        gl.uniform3f(uOrigin, frame.origin[0], frame.origin[1], frame.origin[2]);
        gl.uniformMatrix3fv(uAxes, false, axes!);
        gl.uniform3fv(uWrap, wrap!);
        gl.uniform1i(uPaint, f.paint ? 1 : 0);
        gl.uniform3fv(uCover, style.colors);
        gl.uniform4fv(uBands, style.bands);
        gl.uniform4fv(uJitter, style.jitter);
        setCloudUniforms(gl, p, f.clouds ?? NO_CLOUDS);
      }
      gl.depthFunc(gl.LEQUAL);
      gl.enable(gl.CULL_FACE);
      gl.bindVertexArray(vao);
      let drawn = count;
      if (runs) {
        drawn = 0;
        for (let r = 0; r < runCount; r++) {
          gl.drawElements(gl.TRIANGLES, runs[2 * r + 1]!, indexType, runs[2 * r]! * indexBytes);
          drawn += runs[2 * r + 1]!;
        }
      } else {
        gl.drawElements(gl.TRIANGLES, count, indexType, 0);
      }
      gl.bindVertexArray(null);
      gl.disable(gl.CULL_FACE);
      return drawn / 3;
    },
    drawDepth(light, model) {
      if (count === 0) return;
      let d = depthPrograms.get(gl);
      if (!d) {
        const dp = depthProgram(gl, DEPTH_VERTEX, ["a_pos"]);
        depthPrograms.set(gl, d = { p: dp, light: gl.getUniformLocation(dp, "u_light"), model: gl.getUniformLocation(dp, "u_model") });
      }
      gl.useProgram(d.p);
      gl.uniformMatrix4fv(d.light, false, light);
      gl.uniformMatrix4fv(d.model, false, model);
      gl.bindVertexArray(vao);
      gl.drawElements(gl.TRIANGLES, count, indexType, 0);
      gl.bindVertexArray(null);
    },
    dispose() {
      if (cover) gl.deleteTexture(coverTexture);
      for (const b of buffers) gl.deleteBuffer(b);
      gl.deleteBuffer(idx);
      gl.deleteVertexArray(vao);
    },
  };
}

/** A land cover grid as an integer texture (a pixel's class and leaf type, a byte each, read exactly). */
function coverTextureOf(gl: WebGL2RenderingContext, cover: LandCover): WebGLTexture {
  const both = new Uint8Array(2 * cover.classes.length);
  for (let i = 0; i < cover.classes.length; i++) [both[2 * i], both[2 * i + 1]] = [cover.classes[i]!, cover.leaves[i]!];
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8UI, cover.n, cover.n, 0, gl.RG_INTEGER, gl.UNSIGNED_BYTE, both);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return t;
}

/** A 1×1 land cover of nothing, shared by every layer without one. */
function noCover(gl: WebGL2RenderingContext): WebGLTexture {
  let t = emptyCovers.get(gl);
  if (!t) {
    t = coverTextureOf(gl, { n: 1, x0: 0, y0: 0, size: 1, classes: new Uint8Array(1), leaves: new Uint8Array(1), country: null });
    emptyCovers.set(gl, t);
  }
  return t;
}
