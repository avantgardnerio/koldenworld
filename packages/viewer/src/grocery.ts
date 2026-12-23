// Groceries, day 0's second errand (memory day0-prepper-slice): a supermarket's or convenience store's counter, stocked
// for a prepper's pantry (inspired by budget six-month stockpile lists): a base of rice, beans and lentils; oats, flour
// and pasta for variety; sugar, oil, powdered milk, peanut butter, honey, salt and seasoning; what fills the gaps those
// leave (vitamin C above all: months of rice and beans means scurvy); buckets and oxygen absorbers to store it; and
// the tempting mistakes. Each its nutrients (per 100 g, approximately USDA FoodData Central's, to verify; vitamin C
// as eaten: what dry beans have, cooking destroys), and what's said of it bought (our own words). Bought, the pantry's bars fill toward six months for one person at the FDA's Daily Values, and the
// weakest says what to buy next.
//
// With the grid down, a store's open only if it has a generator (a third of supermarkets, a sixth of convenience
// stores, by its OSM id, the same every time), cash only; and as people catch on its shelves empty, each thing at its
// own hour after day 0 (gone: off the counter).

import type { Good } from "@game/sim";

/** What the pantry's measured in, and a day's worth of each (the FDA's Daily Values; iodine: whether there's salt). */
export const NUTRIENTS = [
  { key: "kcal", name: "calories", day: 2000 },
  { key: "protein", name: "protein", day: 50 },
  { key: "carbs", name: "carbs", day: 275 },
  { key: "fat", name: "fat", day: 78 },
  { key: "fiber", name: "fiber", day: 28 },
  { key: "vitC", name: "vitamin C", day: 90 },
  { key: "vitA", name: "vitamin A", day: 900 },
  { key: "vitD", name: "vitamin D", day: 20 },
  { key: "calcium", name: "calcium", day: 1300 },
  { key: "iron", name: "iron", day: 18 },
] as const;
export type Nutrient = (typeof NUTRIENTS)[number]["key"];
/** Days the pantry's for. */
export const DAYS = 180;

/** Per 100 g: kcal, protein g, carbs g, fat g, fiber g, vitamin C mg, A µg, D µg, calcium mg, iron mg. */
type Per100 = [number, number, number, number, number, number, number, number, number, number];

/** A grocery: its pack (g), nutrients, the hour after day 0 it's sold out by, what's said of it, its place in a pantry. */
export interface Grocery extends Good {
  grams: number;
  per100: Per100;
  gone: number;
  says: string;
  staple?: boolean;  // on a prepper's list
  big?: boolean;     // only a supermarket has it
  iodine?: boolean;
}

const g = (name: string, price: number, grams: number, per100: Per100, gone: number, says: string, more: Partial<Grocery> = {}): Grocery =>
  ({ name, price, grams, per100, gone, says, food: true, staple: true, ...more });
const LB = 453.6, OZ = 28.35;
const NONE: Per100 = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

export const GROCERIES: readonly Grocery[] = [
  g("long-grain white rice, 25 lb", 14, 25 * LB, [365, 7.1, 80, 0.7, 1.3, 0, 0, 0, 28, 4.2], 14,
    "Sealed up tight, this outlasts the truck. Not brown, though: its oils turn.", { big: true }),
  g("dry pinto beans, 15 lb", 13, 15 * LB, [347, 21, 63, 1.2, 15.5, 0, 0, 0, 113, 5.1], 16, "With the rice, that's every amino acid you need.", { big: true }),
  g("dry lentils, 5 lb", 7, 5 * LB, [352, 25, 63, 1.1, 10.7, 0, 2, 0, 35, 6.5], 18, "Twenty minutes in the pot, no soak. Saves stove fuel."),
  g("rolled oats, 3 lb", 5, 3 * LB, [379, 13, 68, 6.5, 10, 0, 0, 0, 52, 4.3], 12, "Porridge in the morning. Ground up, it thickens a stew."),
  g("all-purpose flour, 10 lb", 6, 10 * LB, [364, 10, 76, 1, 2.7, 0, 0, 0, 15, 4.6], 10, "Water, salt, a hot pan: flatbread.", { big: true }),
  g("spaghetti, 2 lb", 2, 2 * LB, [371, 13, 75, 1.5, 3.2, 0, 0, 0, 21, 3.3], 8, "Ten minutes boiling, and it's not rice again."),
  g("granulated sugar, 8 lb", 6, 8 * LB, [387, 0, 100, 0, 0, 0, 0, 0, 1, 0], 20, "Kept dry, it's good till the bag rots.", { big: true }),
  g("vegetable oil, 1 gal", 9, 128 * OZ * 0.92, [884, 0, 0, 100, 0, 0, 0, 0, 0, 0], 12, "A spoonful a meal adds up. Nothing packs more energy."),
  g("nonfat dry milk, 4 lb", 11, 4 * LB, [362, 36, 52, 0.8, 0, 6.8, 653, 11, 1257, 0.3], 18, "Bones need the calcium. Mix it with the oats.", { big: true }),
  g("peanut butter, 3 lb", 6, 3 * LB, [588, 25, 20, 50, 6, 0, 0, 0, 43, 1.9], 10, "A spoonful when you're hauling water all day."),
  g("honey, 2 lb", 9, 2 * LB, [304, 0.3, 82, 0, 0.2, 0.5, 0, 0, 6, 0.4], 24, "It won't go off. Fair wound dressing in a pinch, too."),
  g("iodized salt, 4 lb", 2, 4 * LB, NONE, 30, "Go without and you cramp up. And you can't cure meat.", { iodine: true }),
  g("bouillon, big jar", 3, 0.35 * LB, [250, 15, 30, 8, 0, 0, 0, 0, 100, 1], 20, "A cube in the pot and plain beans taste like somebody cooked."),
  g("spice kit: garlic, cumin, chili, pepper", 10, 0.5 * LB, [330, 13, 60, 8, 25, 10, 100, 0, 600, 20], 30,
    "Cumin one night, chili the next. Monotony's its own kind of hunger."),
  // What fills the gaps (no vitamin C in grains and beans).
  g("multivitamins, 250", 12, 250, NONE, 18, "One a day plugs the holes in a pantry like this."),
  g("vitamin C, 500 mg × 100", 8, 100, NONE, 10, "Skip this and in three months your gums bleed. Scurvy."),
  g("canned tomatoes, 28 oz", 2, 28 * OZ, [32, 1.6, 7, 0.3, 1.9, 12, 34, 0, 33, 1.3], 8, "Tomatoes: a little vitamin C, a lot of flavor."),
  g("canned mixed vegetables, 6", 6, 6 * 15 * OZ, [49, 2.6, 9.3, 0.3, 3.1, 3, 290, 0, 25, 0.8], 8, "Carrots in there: vitamin A, for seeing in the dark."),
  g("canned peaches, 4", 8, 4 * 29 * OZ, [54, 0.5, 15, 0, 1.3, 3, 13, 0, 3, 0.3], 8, "Peaches: something sweet that isn't candy."),
  g("canned tuna, 8", 10, 8 * 5 * OZ, [116, 26, 0, 0.8, 0, 0, 17, 1.7, 11, 1.5], 6, "Tuna: protein, no cooking."),
  // To keep it: Mylar-lined buckets, oxygen absorbers sealed in.
  g("5 gal buckets with gamma lids, 4", 30, 0, NONE, 30, "Food-grade, screw-on lids. Mice can't chew in.", { big: true }),
  g("oxygen absorbers, 50", 10, 0, NONE, 30, "Seal these in and the weevils suffocate.", { big: true }),
  g("Mylar bags, 10", 18, 0, NONE, 30, "A foil liner for the buckets. Light and air stay out.", { big: true }),
  // The mistakes.
  g("bottled water, case", 5, 0, NONE, 2, "Fine, but the tub's cheaper.", { staple: false }),
  g("bread", 3, 1.5 * LB, [266, 8.9, 49, 3.3, 2.7, 0, 0, 0, 151, 3.6], 2, "That'll be moldy in a week.", { staple: false }),
  g("ribeye steaks, 2", 26, 2 * 0.75 * LB, [291, 24, 0, 21, 0, 0, 0, 0, 18, 2.5], 6, "That steak won't keep without a fridge.",
    { staple: false, big: true }),
  g("candy bars, 6", 8, 6 * 52, [480, 5, 64, 23, 1.5, 0, 0, 0, 100, 1], 12, "Empty calories. You'll be hungry in an hour.", { staple: false }),
  g("chips, family size", 5, 13 * OZ, [536, 7, 53, 35, 4.4, 0, 0, 0, 24, 1.6], 9, "Salt and fat, not much else.", { staple: false }),
];

/** Pills: their nutrients a pack (not by weight): multivitamins (each a day's C, A, D, iron, some calcium), vitamin C. */
const PILLS: Record<string, Partial<Record<Nutrient, number>>> = {
  "multivitamins, 250": { vitC: 250 * 90, vitA: 250 * 900, vitD: 250 * 20, calcium: 250 * 200, iron: 250 * 18 },
  "vitamin C, 500 mg × 100": { vitC: 100 * 500 },
};

/** Kinds of store that sell groceries, and the share of each with a generator. */
export const GROCERY_KINDS: Record<string, number> = { supermarket: 1 / 3, convenience: 1 / 6 };
/** Stores with a generator, a share of each kind: the grocers, and pharmacies (a guess, as the grocers' are). */
const GENERATOR_SHARE: Record<string, number> = { ...GROCERY_KINDS, pharmacy: 1 / 3 };

/** A pantry's totals: each nutrient, and whether there's iodized salt. */
export type Pantry = Record<Nutrient, number> & { iodine: boolean };

export const emptyPantry = (): Pantry => ({ ...Object.fromEntries(NUTRIENTS.map((n) => [n.key, 0])) as Record<Nutrient, number>, iodine: false });

/** Adds a grocery bought to the pantry. */
export function stock(p: Pantry, item: Grocery): void {
  NUTRIENTS.forEach((n, k) => { p[n.key] += amount(item, n.key, k); });
  if (item.iodine) p.iodine = true;
}

/** How full each bar is: its share of DAYS' worth (0..1, past 1 for more). */
export function shares(p: Pantry): Record<Nutrient, number> {
  return Object.fromEntries(NUTRIENTS.map((n) => [n.key, p[n.key] / (n.day * DAYS)])) as Record<Nutrient, number>;
}

/**
 * What to buy next, of `here` (what this counter still has): the emptiest bar, and the two things here that fill it
 * most; salt if there's none; or that it's a good pantry. `elsewhere`: what's short can't be had here, nor all of it
 * (what's left here of what holds it, all bought, wouldn't fill its bar): better find a better store.
 */
export function nudge(p: Pantry, here: readonly Grocery[]): { line: string; elsewhere: boolean } {
  const s = shares(p);
  const low = NUTRIENTS.reduce((a, b) => (s[b.key] < s[a.key] ? b : a));
  if (s[low.key] >= 1) return { line: p.iodine ? "Six months, covered. Store it right." : "Get iodized salt.", elsewhere: false };
  const k = NUTRIENTS.indexOf(low), has = here.map((g) => ({ g, n: amount(g, low.key, k) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n);
  const lead = low.key === "vitC" && s.vitC < 0.05 ? "No vitamin C yet: months of rice and beans gets you scurvy." : `More ${low.name}.`;
  // Enough here: what holds it, bought by the many (as much as a cart takes: CART of each).
  const could = has.reduce((t, x) => t + CART * x.n, p[low.key]) / (low.day * DAYS);
  if (could < 1) return { line: `${lead} Not enough of it here. Better find a better store.`, elsewhere: true };
  return { line: `${lead} Here: ${has.slice(0, 2).map((x) => x.g.name.split(",")[0]).join(", ")}.`, elsewhere: false };
}
/** As many of a thing as he'd buy, at most (a cart's worth). */
const CART = 10;

/** How much of a nutrient (its key; its place in NUTRIENTS) a grocery holds. */
function amount(g: Grocery, key: Nutrient, k: number): number {
  const pills = PILLS[g.name];
  return pills ? pills[key] ?? 0 : (g.per100[k]! * g.grams) / 100;
}

/** 0..1, stable per OSM id. */
function hash(id: number): number {
  return ((Math.imul((id % 2 ** 31) ^ 0x2545f491, 0x9e3779b1) >>> 0) % 10_000) / 10_000;
}

/** Whether a store's open: always with the grid up; down, if it has a generator. */
export function storeOpen(osmId: number, kind: string, gridUp: boolean): boolean {
  return gridUp || hash(osmId) < (GENERATOR_SHARE[kind] ?? 0);
}

/** What's on a store's counter `hours` after day 0 (undefined: no collapse, everything): what it carries, not gone. */
export function shelves(kind: string, hours?: number): Grocery[] {
  return GROCERIES.filter((x) => (kind === "supermarket" || !x.big) && (hours === undefined || hours < x.gone));
}
