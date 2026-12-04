// Buildings → triangle mesh: extruded walls and flat roofs. Pure and
// deterministic, like every operator.
//
// Walls get their own vertices per ring edge, facing out (rings are CCW outer /
// CW holes, so outside is always to the right of travel). Where two walls meet
// at less than CREASE, the corner gets their average normal, so curved walls
// shade smoothly while a box keeps its corners. The bottom AO_BAND m of a wall
// darken toward the ground (a stand-in for ambient occlusion): the normal's
// fourth byte, 127 at the ground to 0 at the band's top (0 everywhere else).
// Roofs are triangulated with earcut, holes included. Every triangle is
// counterclockwise seen from outside, so back faces can be culled.
//
// Windows are drawn by the shader from where each wall vertex is on its
// façade (facade: m along the wall from its first whole window bay, m above
// the building's floor level, the width of its whole bays, the wall's top above
// the floor level; start: where its windows start, m above the floor level)
// and the building's floor height (floor, dm; 0: none). Floors are level: their
// lines are the floor level (its highest door's sill, else the highest ground
// under it) plus or minus whole floors, so on a slope the windows go on down
// to the ground (start: the lowest whole floor). A shop's ground floor
// (shopfront glass) is stepped instead: from each door's sill (start) up to the
// first floor line a door and its headroom above it (streetTop), the wall
// split halfway between doors. Under a sill above the ground, wall and a step.
// Only whole windows: a wall too
// short for a bay (a curve's facets, a dome) has none, nor do utility
// buildings, small parts on top of others (air conditioners, stair housings),
// and domes. Floors come from building:levels where tagged.
//
// Where two buildings overlap (OSM has some drawn over each other, and
// outlines over others' parts), the one with the lower roof yields: its walls
// pulled in YIELD m, so where their walls coincide the taller's is in front
// instead of the two fighting for the same pixels.
//
// Houses, small untagged buildings (building=yes) and sheds (and buildings tagged roof:shape=gabled|hipped|pyramidal) get pitched
// roofs (roofs.ts): untagged ones gabled or hipped by their OSM id (hipped on a
// square footprint is pyramidal). Their walls rise to meet the roof (gable ends filled in), the
// outline gaining a vertex wherever the roof changes face so every wall's top
// is straight. Residential buildings get a paint color for their walls (and
// pitched roofs) by their OSM id: paint, an index into the viewer's PAINTS
// (0: the material's color).

import earcut from "earcut";
import { BUILDING_GROUPS, buildingGroup, ROOF_SHAPES, signedArea2, type BuildingGroup, type Buildings } from "./buildings.ts";
import { DOOR, doorIndex, doorsAlong, NO_DOORS, type Doors } from "./doors.ts";
import { clipConvex, pitchedRoof, type PitchedRoof, type RoofOptions, type RoofShape } from "./roofs.ts";

type Vec3 = [number, number, number];

export interface BuildingMesh {
  positions: Float32Array;  // x, y, z, m
  normals: Int8Array;       // x, y, z, occlusion per vertex; ×127 (occlusion 0..127: how much darker, toward the ground)
  material: Uint8Array;     // group × 2 + (1 for roof), group from BUILDING_GROUPS
  shade: Uint8Array;        // per-building variation 0..255, stable per OSM id
  facade: Float32Array;     // per vertex: m along the wall from its first bay, m above its bottom, bays' width, wall height
  floor: Uint8Array;        // per vertex: floor height, dm (0: no windows), + SHOPFRONT for a shop's ground floor
  start: Float32Array;      // per vertex: where its façade's windows (or shopfront) start, m above the floor level
  paint: Uint8Array;        // per vertex: index into the viewer's PAINTS; 0: the material's color
  indices: Uint32Array;
}

/** Paints (the viewer's PAINTS, from 1): this many wall colors, then this many roof colors. */
export const WALL_PAINTS = 8;
export const ROOF_PAINTS = 5;
/**
 * Houses by region: their paints (the viewer's PAINTS: walls and roofs, each [first, count]; the default's, then
 * Japan's after them), their roofs (eaves, pitch, how high the ridge may rise, where irimoya hips stop), and the shapes
 * untagged ones get, each [shape, weight]. Japan's (UN M49 392): deeper eaves, steeper roofs with big gables, mostly
 * hip-and-gable (irimoya), then gabled (kirizuma) and hipped (yosemune).
 */
interface HouseStyle { walls: [number, number]; roofs: [number, number]; roof: RoofOptions & { overhang: number }; shapes: [RoofShape, number][] }
const HOUSE_STYLES: Record<"default" | "japan", HouseStyle> = {
  default: {
    walls: [1, WALL_PAINTS], roofs: [1 + WALL_PAINTS, ROOF_PAINTS], roof: { overhang: 0.6 },
    shapes: [["gabled", 3], ["hipped", 2]],
  },
  japan: {
    walls: [1 + WALL_PAINTS + ROOF_PAINTS, 5], roofs: [6 + WALL_PAINTS + ROOF_PAINTS, 4],
    roof: { overhang: 0.9, pitch: 38, maxRise: 6, hipCut: 0.4 },
    shapes: [["hip-and-gable", 5], ["gabled", 3], ["hipped", 2]],
  },
};
const JAPAN = 392;
/** Wall paints whose façades are timber-framed (the viewer draws posts, beams, shōji and lattice for windows): Japan's. */
export const TIMBER_PAINTS = HOUSE_STYLES.japan.walls;

/**
 * Kinds that get a pitched roof when they have no roof:shape: houses, and what small untagged buildings almost always
 * are (building=yes: most imported footprints), sheds and barns.
 */
const HOUSES = new Set([
  "house", "detached", "semidetached_house", "terrace", "bungalow", "duplex", "cabin", "farm", "residential",
  "yes", "hut", "shed", "barn", "farm_auxiliary", "garage", "stable",
]);
/** How thick pitched roofs are at their edge, m. */
const ROOF_THICKNESS = 0.15;

/** Bigger than this (m²) or taller (m), a "house" is something else: its roof stays flat. */
const HOUSE_AREA = 400;
const HOUSE_HEIGHT = 15;

/** A building group's windows, m: bay width, window width, sill height, window height, and floor height where untagged. */
export interface WindowStyle { bay: number; width: number; sill: number; height: number; floor: number }

export const WINDOW_STYLES: Record<BuildingGroup, WindowStyle | null> = {
  residential: { bay: 3.2, width: 1.2, sill: 0.9, height: 1.4, floor: 3.0 },
  commercial: { bay: 3.0, width: 2.2, sill: 0.6, height: 2.3, floor: 3.8 },
  industrial: { bay: 6.0, width: 2.6, sill: 2.4, height: 1.4, floor: 6.0 },
  civic: { bay: 3.6, width: 1.6, sill: 1.0, height: 2.1, floor: 4.2 },
  utility: null,
  other: { bay: 3.2, width: 1.4, sill: 0.9, height: 1.5, floor: 3.2 },
};

/** In a wall vertex's floor byte: its ground floor is a shopfront (big glass). */
export const SHOPFRONT = 128;
/** Floor height (m) of a building with no window style (a garage, a shed). */
const PLAIN_FLOOR = 3.5;

/** A part on top of another smaller than this (m²) is equipment, not rooms: no windows. */
export const EQUIPMENT_AREA = 40;
const NO_WINDOW_ROOFS = new Set(["dome", "onion"]);

export const BUILDING_MATERIALS = BUILDING_GROUPS.length * 2;

/** Walls meeting at less than this share a normal at their corner (smooth); at more, a crease. */
export const CREASE = (30 * Math.PI) / 180;
/** The bottom of a wall this high, m, darkens toward the ground. */
export const AO_BAND = 5;
/** Walls standing on the ground go on this far below its lowest point under them (m; as cellgen's massing does), so
 * no crack shows where the ground between their corners dips lower. */
export const SINK = 1;

/** A building overlapping a taller one has its walls pulled in this far, m. */
export const YIELD = 0.02;
/** Overlap is looked for this far inside a building's edges, m: walls merely shared (terraced houses) don't count. */
const PROBE = 0.1;

/** A stable 0..255 value per OSM id, for color variation. */
export function idShade(osmId: number): number {
  let h = Math.imul((osmId % 2 ** 31) | 0, 0x9e3779b1) ^ Math.floor(osmId / 2 ** 31);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  return (h ^ (h >>> 13)) & 255;
}

/**
 * shopfront: per building row, 1 where it has businesses (its ground floor becomes a shopfront); doors: openings cut
 * into the walls (businesses' and front doors), each lined with a reveal; level: per building row, its floor level
 * (m in the frame; default its walls' bottom); low, high: per building row, the lowest and highest drawn ground around
 * it (a road or water beside it keeps its own height, not its pad's), which its walls reach down and up to.
 */
export function buildingMesh(
  b: Buildings, shopfront?: Uint8Array, doors: Doors = NO_DOORS, level?: Float32Array, low?: Float32Array, high?: Float32Array,
  country?: number | null,  // where they are (UN M49 code): their houses' colors
): BuildingMesh {
  const house = HOUSE_STYLES[country === JAPAN ? "japan" : "default"];
  const byBuilding = doorIndex(doors, b.count);
  const totalPoints = b.points.length / 2;
  // Room for 6 vertices per wall (with its dark band) and one per roof point; grown if pitched roofs need more.
  let vertexCap = 7 * totalPoints + 64, indexCap = 16 * totalPoints + 64;
  let positions = new Float32Array(3 * vertexCap);
  let normals = new Int8Array(4 * vertexCap);
  let material = new Uint8Array(vertexCap);
  let shade = new Uint8Array(vertexCap);
  let facade = new Float32Array(4 * vertexCap);
  let floorDm = new Uint8Array(vertexCap);
  let starts = new Float32Array(vertexCap);
  let paints = new Uint8Array(vertexCap);
  let indices = new Uint32Array(indexCap);
  let v = 0, ix = 0;
  const grow = <T extends Float32Array | Int8Array | Uint8Array | Uint32Array>(a: T, size: number): T => {
    const out = new (a.constructor as new (n: number) => T)(size);
    out.set(a);
    return out;
  };
  /** Room for `nv` more vertices and `ni` more indices. */
  const room = (nv: number, ni: number) => {
    if (v + nv > vertexCap) {
      vertexCap = 2 * (v + nv);
      [positions, normals, facade] = [grow(positions, 3 * vertexCap), grow(normals, 4 * vertexCap), grow(facade, 4 * vertexCap)];
      [material, shade, floorDm, paints] = [grow(material, vertexCap), grow(shade, vertexCap), grow(floorDm, vertexCap), grow(paints, vertexCap)];
      starts = grow(starts, vertexCap);
    }
    if (ix + ni > indexCap) indices = grow(indices, indexCap = 2 * (ix + ni));
  };

  // Where on its façade a wall vertex is (see the top), and its building's floor height; nothing for a roof.
  const at = { u: 0, v: 0, span: 0, wall: 0, floor: 0, start: 0, paint: 0, shop: false };
  const vertex = (x: number, y: number, z: number, nx: number, ny: number, nz: number, mat: number, sh: number, ao = 0) => {
    facade.set([at.u, at.v, at.span, at.wall], 4 * v);
    floorDm[v] = Math.round(at.floor * 10) | (at.shop && at.floor > 0 ? SHOPFRONT : 0);
    starts[v] = at.start;
    paints[v] = at.paint;
    positions[3 * v] = x;
    positions[3 * v + 1] = y;
    positions[3 * v + 2] = z;
    normals[4 * v] = Math.round(nx * 127);
    normals[4 * v + 1] = Math.round(ny * 127);
    normals[4 * v + 2] = Math.round(nz * 127);
    normals[4 * v + 3] = Math.round(ao * 127);
    material[v] = mat;
    shade[v] = sh;
    return v++;
  };

  const groups = b.kinds.map((k) => BUILDING_GROUPS.indexOf(buildingGroup(k)));
  const yields = overlapped(b);

  /**
   * A pitched roof's faces over an outline (with its breaks) grown by the eaves, each clipped to where it's the roof;
   * under each, its underside (the eaves' soffit, seen from below), ROOF_THICKNESS lower; and its gables (a
   * hip-and-gable's), as wall (`wallMat`, `wallPaint`).
   */
  const pitched = (
    roof: PitchedRoof, ring: Float64Array, top: number, mat: number, sh: number, wallMat: number, wallPaint: number,
  ) => {
    const roofPaint = at.paint;
    at.paint = wallPaint;
    for (const g of roof.gables) {
      room(3, 3);
      const [ex, ey, ez] = [g[3]! - g[0]!, g[4]! - g[1]!, g[5]! - g[2]!], [fx, fy, fz] = [g[6]! - g[0]!, g[7]! - g[1]!, g[8]! - g[2]!];
      const [nx, ny] = [ey * fz - ez * fy, ez * fx - ex * fz], len = Math.hypot(nx, ny) || 1;
      const first = v;
      for (let k = 0; k < 9; k += 3) vertex(g[k]!, g[k + 1]!, top + g[k + 2]!, nx / len, ny / len, 0, wallMat, sh);
      indices.set([first, first + 1, first + 2], ix);
      ix += 3;
    }
    at.paint = roofPaint;
    const eaves = widened(ring, house.roof.overhang);
    for (const face of roof.faces) {
      let piece = Array.from(eaves);
      const r = face.region, m = r.length / 2;
      for (let k = 0; k < m && piece.length >= 6; k++) {
        const [px, py, qx, qy] = [r[2 * k]!, r[2 * k + 1]!, r[(2 * k + 2) % r.length]!, r[(2 * k + 3) % r.length]!];
        piece = clipConvex(piece, (x, y) => (qx - px) * (y - py) - (qy - py) * (x - px));
      }
      if (piece.length < 6) continue;
      const tris = earcut(piece, null, 2);
      const len = Math.hypot(face.gx, face.gy, 1);
      const [nx, ny, nz] = [-face.gx / len, -face.gy / len, 1 / len];
      for (const under of [false, true]) {
        room(piece.length / 2, tris.length);
        const first = v, s = under ? -1 : 1, drop = under ? ROOF_THICKNESS : 0;
        for (let k = 0; k < piece.length; k += 2) {
          const x = piece[k]!, y = piece[k + 1]!;
          vertex(x, y, top + face.gx * x + face.gy * y + face.c - drop, s * nx, s * ny, s * nz, mat, sh);
        }
        for (let t = 0; t < tris.length; t += 3) {
          const a = tris[t]!, c = tris[t + 1]!, d = tris[t + 2]!;
          const area = (piece[2 * c]! - piece[2 * a]!) * (piece[2 * d + 1]! - piece[2 * a + 1]!)
            - (piece[2 * d]! - piece[2 * a]!) * (piece[2 * c + 1]! - piece[2 * a + 1]!);
          // Counterclockwise seen from outside: from above for the roof, from below for its underside.
          if ((area >= 0) !== under) indices.set([first + a, first + c, first + d], ix);
          else indices.set([first + a, first + d, first + c], ix);
          ix += 3;
        }
      }
    }
  };

  for (let i = 0; i < b.count; i++) {
    if (!(b.height[i]! > b.minHeight[i]!)) continue;
    // Heights are above the ground; base is the ground's lowest point under the building, so on a
    // slope the uphill walls run into the ground rather than the building floating.
    const top = Math.max(b.base[i]! + b.height[i]!, b.minHeight[i]! > 0 ? -Infinity : high?.[i] ?? -Infinity), bottom = b.base[i]! + b.minHeight[i]!, lvl = level?.[i] ?? bottom;
    const foot = b.minHeight[i]! > 0 ? bottom : Math.min(bottom, low?.[i] ?? bottom) - SINK;  // where the walls start
    const wallMat = groups[b.kind[i]!]! * 2, roofMat = wallMat + 1;
    const sh = idShade(b.osmId[i]!);
    const r0 = b.ringStart[i]!, r1 = b.ringStart[i + 1]!;
    const p0 = b.pointStart[r0]!, p1 = b.pointStart[r1]!;
    const group = BUILDING_GROUPS[groups[b.kind[i]!]!]!;
    const shape = roofShape(b, i, house.shapes);
    const roof = shape ? pitchedRoof(b.points, p0, p1, shape, house.roof) : null;
    const { walls, roofs } = house;
    const wallPaint = group === "residential" || roof ? walls[0] + pick(b.osmId[i]!, 1, walls[1]) : 0;
    const roofPaint = roof ? roofs[0] + pick(b.osmId[i]!, 2, roofs[1]) : 0;
    // The roof's height over the walls' top at a point (0 for a flat roof).
    const rise = (x: number, y: number) => (roof ? roof.rise(x, y) : 0);

    // Walls: each edge's outward normal, then each corner's (smooth or creased), then a quad per edge, split at the
    // top of its dark band.
    const band = Math.min(top, bottom + AO_BAND);
    const style = windows(b, i, groups[b.kind[i]!]!), fh = floorHeight(b, i);
    at.shop = shopfront?.[i] === 1;
    const wall = top - lvl;
    // Where windows start on a wall without a shop's door: a shop's at the floor level, plain wall below; anything
    // else's at its lowest whole floor above the ground.
    const plain = at.shop ? 0 : -Math.floor((lvl - bottom) / fh + 1e-6) * fh;
    at.paint = wallPaint;
    const outlines: Float64Array[] = [];
    for (let r = r0; r < r1; r++) {
      const ring = outline(b.points, b.pointStart[r]!, b.pointStart[r + 1]!, roof);
      if (yields[i]) pullIn(ring, YIELD);
      outlines.push(ring);
      const n = ring.length / 2;
      room(6 * n, 12 * n);
      const pt = (k: number) => ((k % n) + n) % n;
      const edges = wallNormals(ring, 0, n);
      for (let k = 0; k < n; k++) {
        const pi = pt(k), pj = pt(k + 1);
        const xi = ring[2 * pi]!, yi = ring[2 * pi + 1]!;
        const xj = ring[2 * pj]!, yj = ring[2 * pj + 1]!;
        if (xi === xj && yi === yj) continue;
        const [si, ti] = corner(edges, k, n, -1), [sj, tj] = corner(edges, k, n, 1);
        // Whole bays, centered on the wall: u from the first one's start.
        const len = Math.hypot(xj - xi, yj - yi);
        const bays = style ? Math.floor(len / style.bay) : 0;
        const offset = bays > 0 ? (len - bays * style!.bay) / 2 : 0;
        Object.assign(at, { span: bays * (style?.bay ?? 0), wall, floor: bays > 0 ? style!.floor : 0 });
        const [dx, dy] = [(xj - xi) / len, (yj - yi) / len], [ex, ey] = [edges[2 * k]!, edges[2 * k + 1]!];
        const darker = (z: number) => (band > bottom ? Math.min(1, Math.max(0, (band - z) / (band - bottom))) : 0);
        // The wall from u0 to u1 m along it, from height `from` up to `to`: rows of two vertices (u0, u1) at `from`, the
        // band's top, `to`; each pair of rows a quad, counterclockwise from outside. Its ends take the corners' normals.
        const column = (u0: number, u1: number, from: number, to = top) => {
          const [x0, y0, x1, y1] = [xi + dx * u0, yi + dy * u0, xi + dx * u1, yi + dy * u1];
          const [n0x, n0y] = u0 === 0 ? [si, ti] : [ex, ey], [n1x, n1y] = u1 === len ? [sj, tj] : [ex, ey];
          const row = (z0: number, z1: number, ao: number) => {
            at.u = u0 - offset;
            at.v = z0 - lvl;
            const first = vertex(x0, y0, z0, n0x, n0y, 0, wallMat, sh, ao);
            at.u = u1 - offset;
            at.v = z1 - lvl;
            vertex(x1, y1, z1, n1x, n1y, 0, wallMat, sh, ao);
            return first;
          };
          room(6, 12);
          const q = row(from, from, darker(from));
          let rows = 1;
          if (band > from) {
            row(Math.min(band, to), Math.min(band, to), darker(Math.min(band, to)));
            rows++;
          }
          if (band < to) {
            // Up to the roof: the eaves, or a gable's slope.
            const [r0, r1] = to === top ? [rise(x0, y0), rise(x1, y1)] : [0, 0];
            row(to + r0, to + r1, 0);
            rows++;
          }
          for (let r = 0; r + 1 < rows; r++) {
            const a = q + 2 * r;
            indices.set([a, a + 1, a + 3, a, a + 3, a + 2], ix);
            ix += 6;
          }
        };
        // A quad with normal n (no windows), wound counterclockwise seen from where n points.
        const face = (c: Vec3[], n: Vec3) => {
          const [a, p, q] = [c[0]!, c[1]!, c[2]!];
          const cross: Vec3 = [
            (p[1] - a[1]) * (q[2] - a[2]) - (p[2] - a[2]) * (q[1] - a[1]),
            (p[2] - a[2]) * (q[0] - a[0]) - (p[0] - a[0]) * (q[2] - a[2]),
            (p[0] - a[0]) * (q[1] - a[1]) - (p[1] - a[1]) * (q[0] - a[0]),
          ];
          const ccw = cross[0] * n[0] + cross[1] * n[1] + cross[2] * n[2] > 0;
          const save = { span: at.span, floor: at.floor };
          Object.assign(at, { u: 0, v: 0, span: 0, floor: 0 });
          room(4, 6);
          const first = v;
          for (const [x, y, z] of c) vertex(x, y, z, n[0], n[1], n[2], wallMat, sh, darker(z));
          indices.set(ccw ? [first, first + 1, first + 2, first, first + 2, first + 3]
            : [first, first + 2, first + 1, first, first + 3, first + 2], ix);
          ix += 6;
          Object.assign(at, save);
        };
        // A door's opening from its sill, DOOR.reveal deep: its jambs facing into it, the lintel facing down, and over
        // wall under it, a step up to it.
        const reveal = (d0: number, d1: number, sill: number) => {
          const head = sill + DOOR.height, [rx, ry] = [-ex * DOOR.reveal, -ey * DOOR.reveal];
          const p = (u: number, z: number, inner: boolean): Vec3 => [xi + dx * u + (inner ? rx : 0), yi + dy * u + (inner ? ry : 0), z];
          face([p(d0, sill, false), p(d0, sill, true), p(d0, head, true), p(d0, head, false)], [dx, dy, 0]);
          face([p(d1, sill, false), p(d1, sill, true), p(d1, head, true), p(d1, head, false)], [-dx, -dy, 0]);
          face([p(d0, head, false), p(d0, head, true), p(d1, head, true), p(d1, head, false)], [0, 0, -1]);
          if (sill > bottom) face([p(d0, sill, false), p(d1, sill, false), p(d1, sill, true), p(d0, sill, true)], [0, 0, 1]);
        };
        // The wall around its doors: full height between them, above each from its top, under each up to its sill;
        // each opening lined. A shop's stretches start at their doors' sills (split halfway between two doors).
        const openings = doorsAlong(doors, byBuilding, i, xi, yi, dx, dy, len), m = openings.length / 3;
        const stepped = at.shop && m > 0, sill = (o: number) => doors.z[openings[3 * o + 2]!]!;
        let from = 0;
        for (let o = 0; o <= m; o++) {
          const to = o < m ? openings[3 * o]! : len;
          if (stepped) {
            const mid = o === 0 ? from : o === m ? to : (from + to) / 2;
            at.start = sill(Math.max(0, o - 1)) - lvl;
            if (mid > from) column(from, mid, foot);
            at.start = sill(Math.min(m - 1, o)) - lvl;
            if (to > mid) column(mid, to, foot);
          } else {
            at.start = plain;
            if (to > from || o === m) column(from, to, foot);
          }
          if (o === m) break;
          const [d0, d1, s] = [openings[3 * o]!, openings[3 * o + 1]!, sill(o)];
          if (stepped) at.start = s - lvl;
          if (s > foot) column(d0, d1, foot, s);
          column(d0, d1, s + DOOR.height);
          reveal(d0, d1, s);
          from = d1;
        }
      }
    }

    // Roof
    Object.assign(at, { u: 0, v: 0, span: 0, wall: 0, floor: 0, start: 0, paint: roofPaint });
    if (roof) {
      pitched(roof, outlines[0]!, top, roofMat, sh, wallMat, wallPaint);
      continue;
    }
    room(p1 - p0, 3 * (p1 - p0 + 2 * (r1 - r0)));
    const flat = b.points.subarray(2 * p0, 2 * p1);
    const holes: number[] = [];
    for (let r = r0 + 1; r < r1; r++) holes.push(b.pointStart[r]! - p0);
    const tris = earcut(flat, holes.length ? holes : null, 2);
    const base = v;
    for (let k = 0; k < p1 - p0; k++) vertex(flat[2 * k]!, flat[2 * k + 1]!, top, 0, 0, 1, roofMat, sh);
    for (let t = 0; t < tris.length; t += 3) {
      const a = tris[t]!, c = tris[t + 1]!, d = tris[t + 2]!;
      // Make each roof triangle counterclockwise seen from above.
      const area = (flat[2 * c]! - flat[2 * a]!) * (flat[2 * d + 1]! - flat[2 * a + 1]!)
        - (flat[2 * d]! - flat[2 * a]!) * (flat[2 * c + 1]! - flat[2 * a + 1]!);
      if (area >= 0) indices.set([base + a, base + c, base + d], ix);
      else indices.set([base + a, base + d, base + c], ix);
      ix += 3;
    }
  }

  return {
    positions: positions.slice(0, 3 * v),
    normals: normals.slice(0, 4 * v),
    material: material.slice(0, v),
    shade: shade.slice(0, v),
    facade: facade.slice(0, 4 * v),
    floor: floorDm.slice(0, v),
    start: starts.slice(0, v),
    paint: paints.slice(0, v),
    indices: indices.slice(0, ix),
  };
}

/**
 * A building's pitched roof shape, or null for a flat roof: as tagged (roof:shape), else for an untagged house (one
 * ring, not a part, small and low) one of `shapes` by its OSM id, as often as their weights say.
 */
function roofShape(b: Buildings, i: number, shapes: [RoofShape, number][]): RoofShape | null {
  const tagged = ROOF_SHAPES[b.roofShape[i]!]!;
  const r0 = b.ringStart[i]!, r1 = b.ringStart[i + 1]!;
  if (r1 - r0 !== 1) return null;  // courtyards: flat
  if (tagged === "gabled" || tagged === "hipped" || tagged === "pyramidal") return tagged;
  if (tagged === "half-hipped") return "hipped";
  if (tagged !== "" || b.isPart[i] || !HOUSES.has(b.kinds[b.kind[i]!]!) || b.height[i]! > HOUSE_HEIGHT) return null;
  const a = b.pointStart[r0]!, e = b.pointStart[r1]!;
  if (Math.abs(signedArea2(b.points, a, e)) / 2 > HOUSE_AREA) return null;
  let r = pick(b.osmId[i]!, 3, shapes.reduce((n, [, w]) => n + w, 0));
  for (const [shape, w] of shapes) {
    if (r < w) return shape;
    r -= w;
  }
  return null;
}

/** A ring's points (x y interleaved), with a point wherever its pitched roof changes face along an edge. */
function outline(points: ArrayLike<number>, a: number, e: number, roof: PitchedRoof | null): Float64Array {
  const out: number[] = [];
  for (let k = a; k < e; k++) {
    const j = k + 1 < e ? k + 1 : a;
    const [x0, y0, x1, y1] = [points[2 * k]!, points[2 * k + 1]!, points[2 * j]!, points[2 * j + 1]!];
    out.push(x0, y0);
    for (const t of roof ? roof.breaks(x0, y0, x1, y1) : []) out.push(x0 + t * (x1 - x0), y0 + t * (y1 - y0));
  }
  return Float64Array.from(out);
}

/** A stable choice of 0..n−1 per OSM id, different for each `salt`. */
function pick(osmId: number, salt: number, n: number): number {
  let h = Math.imul((osmId % 2 ** 31) | 0, 0x9e3779b1) ^ Math.imul(salt, 0x85ebca6b) ^ Math.floor(osmId / 2 ** 31);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  return ((h ^ (h >>> 15)) >>> 0) % n;
}

/**
 * A building's windows: its group's style with its floor height (from building:levels where tagged), or null where it
 * has none (utility buildings, equipment on top of other parts, domes, walls lower than a floor).
 */
function windows(b: Buildings, i: number, group: number): WindowStyle | null {
  const style = WINDOW_STYLES[BUILDING_GROUPS[group]!];
  const wall = b.height[i]! - b.minHeight[i]!;
  if (!style || wall < 2.5 || NO_WINDOW_ROOFS.has(ROOF_SHAPES[b.roofShape[i]!]!)) return null;
  const r = b.ringStart[i]!, a = b.pointStart[r]!, e = b.pointStart[r + 1]!;
  if (b.isPart[i] && b.minHeight[i]! > 0 && Math.abs(signedArea2(b.points, a, e)) / 2 < EQUIPMENT_AREA) return null;
  return { ...style, floor: floorHeight(b, i) };
}

/**
 * The top of a ground floor whose door's sill is at `sill` (m in the frame): the first of a building's floor lines
 * (its floor level plus or minus whole floors) a door and its headroom above the sill.
 */
export function streetTop(level: number, floor: number, sill: number): number {
  return level + floor * Math.ceil((sill + DOOR.height + DOOR.headroom - level) / floor - 1e-6);
}

/** A building's floor height, m: from building:levels where tagged, else its group's (as its windows use). */
export function floorHeight(b: Buildings, i: number): number {
  const floors = b.levels[i]! - b.minLevel[i]!;
  if (floors >= 1) return Math.min(8, Math.max(2.4, (b.height[i]! - b.minHeight[i]!) / floors));
  return WINDOW_STYLES[buildingGroup(b.kinds[b.kind[i]!]!)]?.floor ?? PLAIN_FLOOR;
}

/** Each edge's outward unit normal (x, y) of a ring of n points from `a`; a zero-length edge takes the next one's. */
function wallNormals(points: Float32Array | Float64Array, a: number, n: number): Float64Array {
  const out = new Float64Array(2 * n);
  for (let k = 0; k < n; k++) {
    const pi = a + k, pj = a + ((k + 1) % n);
    const dx = points[2 * pj]! - points[2 * pi]!, dy = points[2 * pj + 1]! - points[2 * pi + 1]!;
    const len = Math.hypot(dx, dy);
    if (len > 0) [out[2 * k], out[2 * k + 1]] = [dy / len, -dx / len];
  }
  for (let k = n - 1; k >= 0; k--) {
    if (out[2 * k] === 0 && out[2 * k + 1] === 0) {
      const j = (k + 1) % n;
      [out[2 * k], out[2 * k + 1]] = [out[2 * j]!, out[2 * j + 1]!];
    }
  }
  return out;
}

/**
 * Per building row, 1 where it overlaps another (one's point just inside an edge's middle or a corner is inside the
 * other's outer ring, where their heights overlap too) whose roof is higher (on a tie, whose row comes later).
 */
export function overlapped(b: Buildings): Uint8Array {
  const out = new Uint8Array(b.count);
  const box = new Float64Array(4 * b.count), probes: Float64Array[] = [];
  for (let i = 0; i < b.count; i++) {
    const r = b.ringStart[i]!, a = b.pointStart[r]!, n = b.pointStart[r + 1]! - a;
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let k = a; k < a + n; k++) {
      [x0, y0] = [Math.min(x0, b.points[2 * k]!), Math.min(y0, b.points[2 * k + 1]!)];
      [x1, y1] = [Math.max(x1, b.points[2 * k]!), Math.max(y1, b.points[2 * k + 1]!)];
    }
    box.set([x0, y0, x1, y1], 4 * i);
    // Inward is left of each edge (rings counterclockwise): at its middle, and at each corner (both edges' inward).
    const edges = n >= 3 ? wallNormals(b.points, a, n) : new Float64Array(0), p: number[] = [];
    for (let k = 0; k < edges.length / 2; k++) {
      const [px, py, qx, qy] = [b.points[2 * (a + k)]!, b.points[2 * (a + k) + 1]!, b.points[2 * (a + (k + 1) % n)]!, b.points[2 * (a + (k + 1) % n) + 1]!];
      const [nx, ny] = [edges[2 * k]!, edges[2 * k + 1]!], [mx, my] = [edges[2 * ((k + n - 1) % n)]!, edges[2 * ((k + n - 1) % n) + 1]!];
      p.push((px + qx) / 2 - nx * PROBE, (py + qy) / 2 - ny * PROBE, px - (nx + mx) * PROBE, py - (ny + my) * PROBE);
    }
    probes.push(Float64Array.from(p));
  }
  const inside = (j: number, x: number, y: number) => {
    const r = b.ringStart[j]!, a = b.pointStart[r]!, e = b.pointStart[r + 1]!;
    let w = false;
    for (let p = a, q = e - 1; p < e; q = p++) {
      const [xi, yi, xj, yj] = [b.points[2 * p]!, b.points[2 * p + 1]!, b.points[2 * q]!, b.points[2 * q + 1]!];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) w = !w;
    }
    return w;
  };
  const into = (i: number, j: number) => {
    const p = probes[i]!;
    for (let k = 0; k < p.length; k += 2) if (inside(j, p[k]!, p[k + 1]!)) return true;
    return false;
  };
  // By the boxes' left edges, so each pair whose boxes overlap is met once.
  const order = Array.from({ length: b.count }, (_, i) => i).sort((s, t) => box[4 * s]! - box[4 * t]!);
  for (let s = 0; s < order.length; s++) {
    const i = order[s]!;
    for (let t = s + 1; t < order.length && box[4 * order[t]!]! <= box[4 * i + 2]!; t++) {
      const j = order[t]!;
      if (box[4 * j + 1]! > box[4 * i + 3]! || box[4 * j + 3]! < box[4 * i + 1]!) continue;
      const [ti, tj] = [b.base[i]! + b.height[i]!, b.base[j]! + b.height[j]!];
      if (Math.min(ti, tj) <= Math.max(b.base[i]! + b.minHeight[i]!, b.base[j]! + b.minHeight[j]!)) continue;
      if (!into(i, j) && !into(j, i)) continue;
      out[ti < tj || (ti === tj && i < j) ? i : j] = 1;
    }
  }
  return out;
}

/** A ring (x, y pairs, counterclockwise) pulled in `d` m: each corner along its edges' inward normals' mean. */
/** A ring grown outward by d m (mitred: each edge moves out d, corners where the moved edges meet, as sharp as 2d). */
function widened(ring: Float64Array, d: number): Float64Array {
  const n = ring.length / 2, out = new Float64Array(ring.length);
  const edges = wallNormals(ring, 0, n);
  for (let k = 0; k < n; k++) {
    const p = (k + n - 1) % n;
    let [nx, ny] = [edges[2 * k]! + edges[2 * p]!, edges[2 * k + 1]! + edges[2 * p + 1]!];
    const len = Math.hypot(nx, ny) || 1;
    [nx, ny] = [nx / len, ny / len];
    const miter = d / Math.max(0.5, nx * edges[2 * k]! + ny * edges[2 * k + 1]!);
    [out[2 * k], out[2 * k + 1]] = [ring[2 * k]! + nx * miter, ring[2 * k + 1]! + ny * miter];
  }
  return out;
}

function pullIn(ring: Float64Array, d: number): void {
  const n = ring.length / 2;
  if (n < 3) return;
  const edges = wallNormals(ring, 0, n);
  const moved = new Float64Array(ring.length);
  for (let k = 0; k < n; k++) {
    const p = (k + n - 1) % n;
    let [nx, ny] = [edges[2 * k]! + edges[2 * p]!, edges[2 * k + 1]! + edges[2 * p + 1]!];
    const len = Math.hypot(nx, ny) || 1;
    [nx, ny] = [nx / len, ny / len];
    [moved[2 * k], moved[2 * k + 1]] = [ring[2 * k]! - nx * d, ring[2 * k + 1]! - ny * d];
  }
  ring.set(moved);
}

/**
 * The normal at one end of edge k (side −1: its start, 1: its end): the average of it and the neighboring edge's where
 * they meet at less than CREASE, else its own.
 */
function corner(edges: Float64Array, k: number, n: number, side: -1 | 1): [number, number] {
  const j = (k + side + n) % n;
  const [ax, ay] = [edges[2 * k]!, edges[2 * k + 1]!], [bx, by] = [edges[2 * j]!, edges[2 * j + 1]!];
  if (ax * bx + ay * by < Math.cos(CREASE)) return [ax, ay];
  const len = Math.hypot(ax + bx, ay + by);
  return [(ax + bx) / len, (ay + by) / len];
}
