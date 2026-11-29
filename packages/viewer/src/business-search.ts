// Finding businesses near the player (the menu's search): over the loaded
// fine cells' points of interest, nearest first. A business matches when
// every word of the query is in its name or its kind (OSM's, "fast_food" read
// as "fast food"); a word about guns matches every place that sells them in
// the game: gun shops, and (the game's rule) every sporting goods store.

import type { Pois } from "@game/world";

/** Words that mean "somewhere selling guns". */
const GUN_WORDS = new Set(["gun", "guns", "firearm", "firearms", "ammo", "ammunition", "rifle", "rifles", "pistol", "pistols"]);
/** OSM shop kinds that sell guns, in the game: gun shops, hunting shops, and sporting goods (outdoor stores too). */
export const GUN_KINDS = new Set(["weapons", "guns", "hunting", "sports", "outdoor"]);
/** Words that say nothing about what's wanted ("gun store near me"). */
const FILLER = new Set(["store", "stores", "shop", "shops", "near", "me", "a", "the", "nearby", "closest", "nearest"]);

/** A loaded fine cell's businesses, and its frame → the view frame. */
export interface SearchCell {
  pois?: Pois;
  model: Float32Array;
}

export interface Business {
  name: string;
  kind: string;      // as people say it: "fast food"
  distance: number;  // m, level, from where they are
  x: number;         // where it is, view frame
  y: number;
}

/** The businesses matching `query` near `at` (view frame), nearest first, at most `limit`. */
export function searchBusinesses(cells: Iterable<SearchCell>, at: readonly [number, number], query: string, limit = 20): Business[] {
  const words = query.toLowerCase().split(/[^a-z0-9']+/).filter((w) => w && !FILLER.has(w));
  if (words.length === 0) return [];
  const found: Business[] = [];
  for (const { pois: p, model: m } of cells) {
    if (!p) continue;
    for (let i = 0; i < p.count; i++) {
      const name = p.names[p.name[i]!] ?? "", raw = p.kinds[p.kind[i]!] ?? "", kind = raw.replace(/_/g, " ");
      if (!name) continue;
      const text = `${name} ${kind}`.toLowerCase();
      if (!words.every((w) => (GUN_WORDS.has(w) ? GUN_KINDS.has(raw) : text.includes(w)))) continue;
      const [x, y] = [m[0]! * p.x[i]! + m[4]! * p.y[i]! + m[12]!, m[1]! * p.x[i]! + m[5]! * p.y[i]! + m[13]!];
      found.push({ name, kind, distance: Math.hypot(x - at[0], y - at[1]), x, y });
    }
  }
  return found.sort((a, b) => a.distance - b.distance).slice(0, limit);
}

/**
 * A named business between `near` and `far` m (level) from `at` (view frame), drawn by `r` (0..1); none, undefined.
 * Of `kinds` (OSM's), if given: of the first set of them with one there.
 */
export function placeAround(
  cells: Iterable<SearchCell>, at: readonly [number, number], near: number, far: number, r: number, kinds?: readonly ReadonlySet<string>[],
): Business | undefined {
  if (kinds) {
    for (const k of kinds) {
      const b = pickPlace(cells, at, near, far, r, k);
      if (b) return b;
    }
    return undefined;
  }
  return pickPlace(cells, at, near, far, r);
}

function pickPlace(cells: Iterable<SearchCell>, at: readonly [number, number], near: number, far: number, r: number, kinds?: ReadonlySet<string>): Business | undefined {
  const found: Business[] = [];
  for (const { pois: p, model: m } of cells) {
    if (!p) continue;
    for (let i = 0; i < p.count; i++) {
      const name = p.names[p.name[i]!] ?? "";
      if (!name || (kinds && !kinds.has(p.kinds[p.kind[i]!] ?? ""))) continue;
      const [x, y] = [m[0]! * p.x[i]! + m[4]! * p.y[i]! + m[12]!, m[1]! * p.x[i]! + m[5]! * p.y[i]! + m[13]!];
      const distance = Math.hypot(x - at[0], y - at[1]);
      if (distance > near && distance < far) found.push({ name, kind: (p.kinds[p.kind[i]!] ?? "").replace(/_/g, " "), distance, x, y });
    }
  }
  return found[Math.floor(r * found.length)];
}

/** The nearest named business within `far` m (level) of `at` (view frame); none, undefined. */
export function nearestPlace(cells: Iterable<SearchCell>, at: readonly [number, number], far: number): Business | undefined {
  let best: Business | undefined;
  for (const { pois: p, model: m } of cells) {
    if (!p) continue;
    for (let i = 0; i < p.count; i++) {
      const name = p.names[p.name[i]!] ?? "";
      if (!name) continue;
      const [x, y] = [m[0]! * p.x[i]! + m[4]! * p.y[i]! + m[12]!, m[1]! * p.x[i]! + m[5]! * p.y[i]! + m[13]!];
      const distance = Math.hypot(x - at[0], y - at[1]);
      if (distance < far && distance < (best?.distance ?? Infinity)) best = { name, kind: (p.kinds[p.kind[i]!] ?? "").replace(/_/g, " "), distance, x, y };
    }
  }
  return best;
}
