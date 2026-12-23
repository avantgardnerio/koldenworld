import { describe, expect, it } from "vitest";
import { buy, carry, createInventory, drop, fire, give, GUN_GOODS, has, held, ITEMS, LOOT, lootCar, owned, reload, select, stepInventory, suppressed } from "../src/index.ts";

const pistol = ITEMS.pistol.gun!, rifle = ITEMS.rifle.gun!;
/** A chambered pistol full: its magazine and one in the chamber. */
const FULL = pistol.magazine + 1;

/** Empty hands, then a loaded pistol and a loaded rifle (in their backpack), each with a spare magazine's worth. */
function armed() {
  const inv = { ...createInventory(), pack: true };
  give(inv, "pistol", 2 * pistol.magazine);
  give(inv, "rifle", 2 * rifle.magazine);
  return inv;
}

describe("inventory", () => {
  it("a carry pistol holds a round in the chamber: 12 + 1, a fresh magazine on a chambered round 13, from empty 12", () => {
    const inv = createInventory(), i = give(inv, "p365xl", 13 + 12 + 12);
    expect(inv.rounds[i]).toBe(13);
    expect(inv.ammo["9mm"]).toBe(24);
    select(inv, i);
    for (let k = 0; k < 5; k++) {
      fire(inv);
      stepInventory(inv, 1);
    }
    reload(inv);
    stepInventory(inv, 2);
    expect(inv.rounds[i]).toBe(13);  // a round still chambered
    for (let k = 0; k < 13; k++) {
      fire(inv);
      stepInventory(inv, 1);
    }
    expect(inv.rounds[i]).toBe(0);
    reload(inv);
    stepInventory(inv, 2);
    expect(inv.rounds[i]).toBe(12);  // slide locked back: a magazine's worth
  });

  it("starts with nothing but empty hands, and no money", () => {
    const inv = createInventory();
    expect(inv.items).toEqual(["hands"]);
    expect(held(inv)).toBe("hands");
    expect(inv.money).toBe(0);
    expect(fire(inv)).toBe(false);
  });

  it("carries kit in pockets, and what needs a backpack only with one: a folding rifle too", () => {
    const inv = createInventory();
    expect(carry(inv, "flashlight")).toBe(true);
    expect(carry(inv, "nods")).toBe(false);
    expect(give(inv, "rifle", 30)).toBe(-1);
    expect(inv.items).toEqual(["hands"]);
    inv.pack = true;
    expect(carry(inv, "nods")).toBe(true);
    expect(give(inv, "rifle", 30)).toBe(1);
    expect(has(inv, "nods") && has(inv, "flashlight")).toBe(true);
  });

  it("takes what it's given into new slots, a gun it has already into that one's rounds: the magazine, then spares", () => {
    const inv = { ...createInventory(), pack: true };
    expect(give(inv, "pistol", 5)).toBe(1);
    expect(give(inv, "rifle", 99)).toBe(2);
    expect(inv.rounds).toEqual([0, 5, rifle.magazine]);
    expect(inv.ammo).toEqual({ "9mm": 0, "300blk": 99 - rifle.magazine, "556": 0 });
    expect(give(inv, "pistol", 4)).toBe(1);
    expect(inv.items).toEqual(["hands", "pistol", "rifle"]);
    expect(inv.rounds[1]).toBe(9);
    give(inv, "pistol", 20);
    expect(inv.rounds[1]).toBe(FULL);
    expect(inv.ammo["9mm"]).toBe(29 - FULL);
  });

  it("drops a slot (never empty hands), leaving them empty-handed if it was in hand", () => {
    const inv = armed();
    select(inv, 2);
    drop(inv, 1);
    expect(inv.items).toEqual(["hands", "rifle"]);
    expect(held(inv)).toBe("rifle");
    drop(inv, 1);
    expect(held(inv)).toBe("hands");
    drop(inv, 0);
    expect(inv.items).toEqual(["hands"]);
  });

  it("picks a slot by number; a gun's rounds go with it", () => {
    const inv = armed();
    select(inv, 1);
    expect(held(inv)).toBe("pistol");
    expect(inv.rounds[1]).toBe(FULL);
    select(inv, 2);
    expect(held(inv)).toBe("rifle");
    expect(inv.rounds[2]).toBe(rifle.magazine);
    select(inv, 5);  // no such slot
    expect(held(inv)).toBe("rifle");
  });

  it("keeps each gun's rounds its own", () => {
    const inv = armed();
    select(inv, 2);
    fire(inv);
    select(inv, 1);
    expect(inv.rounds[1]).toBe(FULL);
    expect(inv.rounds[2]).toBe(rifle.magazine - 1);
  });

  it("fires a round a shot, no faster than its interval", () => {
    const inv = armed();
    select(inv, 1);
    expect(fire(inv)).toBe(true);
    expect(fire(inv)).toBe(false);  // too soon
    stepInventory(inv, pistol.interval);
    expect(fire(inv)).toBe(true);
    expect(inv.rounds[1]).toBe(FULL - 2);
  });

  it("runs dry, reloads on the next pull, and can't fire till it's done", () => {
    const inv = armed();
    select(inv, 1);
    for (let k = 0; k < FULL; k++) {
      expect(fire(inv)).toBe(true);
      stepInventory(inv, pistol.interval);
    }
    expect(fire(inv)).toBe(false);  // empty: starts reloading
    expect(inv.reloading).toBe(pistol.reload);
    stepInventory(inv, pistol.reload / 2);
    expect(fire(inv)).toBe(false);
    stepInventory(inv, pistol.reload / 2);
    expect(inv.rounds[1]).toBe(2 * pistol.magazine - FULL);  // all the spares left: from empty, no chamber
    expect(inv.ammo["9mm"]).toBe(0);
    expect(fire(inv)).toBe(true);
  });

  it("out of spares, an empty gun stays empty: no reload, no shot", () => {
    const inv = createInventory();
    give(inv, "pistol", 2);
    select(inv, 1);
    expect(fire(inv)).toBe(true);
    stepInventory(inv, pistol.interval);
    expect(fire(inv)).toBe(true);
    stepInventory(inv, pistol.interval);
    expect(fire(inv)).toBe(false);
    expect(inv.reloading).toBe(0);
    reload(inv);
    expect(inv.reloading).toBe(0);
    stepInventory(inv, 10);
    expect(fire(inv)).toBe(false);
    give(inv, "pistol", 3);  // found some
    expect(fire(inv)).toBe(true);
  });

  it("reloads on demand unless full; switching away stops it", () => {
    const inv = armed();
    select(inv, 1);
    reload(inv);
    expect(inv.reloading).toBe(0);  // full
    fire(inv);
    reload(inv);
    expect(inv.reloading).toBe(pistol.reload);
    select(inv, 0);
    expect(inv.reloading).toBe(0);
    select(inv, 1);
    expect(inv.rounds[1]).toBe(FULL - 1);
  });

  it("loots a car: cash in range into the money, sometimes a pistol with some rounds", () => {
    const inv = createInventory();
    const seq = (...v: number[]) => () => v.shift()!;
    expect(lootCar(inv, seq(0, 0.9))).toEqual({ money: LOOT.money[0], pistol: 0 });
    expect(inv.items).toEqual(["hands"]);
    const big = lootCar(inv, seq(1, 0.1, 0.5));
    expect(big.money).toBe(LOOT.money[1]);
    expect(inv.money).toBe(LOOT.money[0] + LOOT.money[1]);
    expect(big.pistol).toBeGreaterThan(0);
    expect(inv.items).toEqual(["hands", "pistol"]);
    expect(inv.rounds[1]).toBe(big.pistol);
  });

  it("buys what they can afford: a gun empty, a box of rounds into its caliber's spares, loaded on a reload", () => {
    const inv = createInventory(), [pistolGood, , box9] = GUN_GOODS;
    inv.money = 560;
    expect(buy(inv, GUN_GOODS[1]!)).toBe(false);  // $999: not enough
    expect(inv.money).toBe(560);
    expect(buy(inv, pistolGood!)).toBe(true);
    expect(inv.items).toEqual(["hands", "pistol"]);
    expect(inv.rounds[1]).toBe(0);
    expect(inv.money).toBe(11);
    expect(buy(inv, box9!)).toBe(false);  // $22
    inv.money += 100;
    expect(buy(inv, box9!)).toBe(true);
    expect(inv.ammo["9mm"]).toBe(50);
    select(inv, 1);
    expect(fire(inv)).toBe(false);  // empty: reloads from the box
    stepInventory(inv, pistol.reload);
    expect(inv.rounds[1]).toBe(pistol.magazine);
    expect(inv.ammo["9mm"]).toBe(50 - pistol.magazine);
  });

  it("buys a suppressor once, for its caliber's gun; and never a second gun of a kind", () => {
    const inv = createInventory(), can = GUN_GOODS.find((g) => g.suppressor === "9mm")!, pistolGood = GUN_GOODS[0]!;
    inv.money = 5000;
    expect(buy(inv, pistolGood)).toBe(true);
    expect(owned(inv, pistolGood)).toBe(true);
    expect(buy(inv, pistolGood)).toBe(false);
    select(inv, 1);
    expect(suppressed(inv)).toBe(false);
    expect(buy(inv, can)).toBe(true);
    expect(suppressed(inv)).toBe(true);
    expect(buy(inv, can)).toBe(false);
    expect(inv.money).toBe(5000 - pistolGood.price - can.price);
  });

  it("pays from Vonmo, or from the wallet's cash, and not one for the other", () => {
    const inv = createInventory(), rice = { name: "rice", price: 14, food: true };
    [inv.money, inv.cash] = [100, 10];
    expect(buy(inv, rice, true)).toBe(false);
    expect(buy(inv, rice)).toBe(true);
    inv.cash = 20;
    expect(buy(inv, rice, true)).toBe(true);
    expect([inv.money, inv.cash]).toEqual([86, 6]);
  });
});
