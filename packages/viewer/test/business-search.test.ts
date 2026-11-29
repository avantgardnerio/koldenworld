import { describe, expect, it } from "vitest";
import type { Pois } from "@game/world";
import { searchBusinesses } from "../src/business-search.ts";

const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
// A few businesses along x: name, OSM kind, x.
const places: [string, string, number][] = [
  ["REI", "outdoor", 300], ["Bagel Deli", "cafe", 50], ["Joe's Sporting Goods", "sports", 900], ["High Country Armory", "weapons", 2000],
  ["Burger Barn", "fast_food", 120], ["", "cafe", 10],
];
const pois: Pois = {
  count: places.length, osmId: new Float64Array(places.length), category: new Uint8Array(places.length),
  kind: Uint16Array.from(places.keys()), name: Uint16Array.from(places.keys()),
  x: Float32Array.from(places.map((p) => p[2])), y: new Float32Array(places.length), building: new Int32Array(places.length),
  charity: new Float32Array(places.length), kinds: places.map((p) => p[1]), names: places.map((p) => p[0]),
};
const find = (q: string) => searchBusinesses([{ pois, model: identity }], [0, 0], q).map((b) => b.name);

describe("searchBusinesses", () => {
  it("matches names and kinds, every word, nearest first; skips the nameless", () => {
    expect(find("bagel")).toEqual(["Bagel Deli"]);
    expect(find("cafe")).toEqual(["Bagel Deli"]);
    expect(find("fast food")).toEqual(["Burger Barn"]);
    expect(find("bagel burger")).toEqual([]);
    expect(find("")).toEqual([]);
  });

  it("finds everywhere selling guns, in the game: gun shops and every sporting goods store", () => {
    expect(find("gun store")).toEqual(["REI", "Joe's Sporting Goods", "High Country Armory"]);
    expect(find("guns near me")).toEqual(["REI", "Joe's Sporting Goods", "High Country Armory"]);
    expect(find("ammo")).toHaveLength(3);
  });

  it("gives distances and places in the view frame", () => {
    const [b] = searchBusinesses([{ pois, model: identity }], [100, 0], "burger");
    expect(b).toMatchObject({ name: "Burger Barn", kind: "fast food", distance: 20, x: 120, y: 0 });
  });
});
