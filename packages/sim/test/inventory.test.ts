import { describe, expect, it } from "vitest";
import { createInventory, drop, fire, give, held, ITEMS, reload, select, stepInventory } from "../src/index.ts";

const pistol = ITEMS.pistol.gun!, rifle = ITEMS.rifle.gun!;

/** Empty hands, then a loaded pistol and a loaded rifle. */
function armed() {
  const inv = createInventory();
  give(inv, "pistol", pistol.magazine);
  give(inv, "rifle", rifle.magazine);
  return inv;
}

describe("inventory", () => {
  it("starts with nothing but empty hands, and no money", () => {
    const inv = createInventory();
    expect(inv.items).toEqual(["hands"]);
    expect(held(inv)).toBe("hands");
    expect(inv.money).toBe(0);
    expect(fire(inv)).toBe(false);
  });

  it("takes what it's given into new slots, a gun it has already into that one's rounds, up to full", () => {
    const inv = createInventory();
    expect(give(inv, "pistol", 5)).toBe(1);
    expect(give(inv, "rifle", 99)).toBe(2);
    expect(inv.rounds).toEqual([0, 5, rifle.magazine]);
    expect(give(inv, "pistol", 4)).toBe(1);
    expect(inv.items).toEqual(["hands", "pistol", "rifle"]);
    expect(inv.rounds[1]).toBe(9);
    give(inv, "pistol", 99);
    expect(inv.rounds[1]).toBe(pistol.magazine);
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
    expect(inv.rounds[1]).toBe(pistol.magazine);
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
    expect(inv.rounds[1]).toBe(pistol.magazine);
    expect(inv.rounds[2]).toBe(rifle.magazine - 1);
  });

  it("fires a round a shot, no faster than its interval", () => {
    const inv = armed();
    select(inv, 1);
    expect(fire(inv)).toBe(true);
    expect(fire(inv)).toBe(false);  // too soon
    stepInventory(inv, pistol.interval);
    expect(fire(inv)).toBe(true);
    expect(inv.rounds[1]).toBe(pistol.magazine - 2);
  });

  it("runs dry, reloads on the next pull, and can't fire till it's done", () => {
    const inv = armed();
    select(inv, 1);
    for (let k = 0; k < pistol.magazine; k++) {
      expect(fire(inv)).toBe(true);
      stepInventory(inv, pistol.interval);
    }
    expect(fire(inv)).toBe(false);  // empty: starts reloading
    expect(inv.reloading).toBe(pistol.reload);
    stepInventory(inv, pistol.reload / 2);
    expect(fire(inv)).toBe(false);
    stepInventory(inv, pistol.reload / 2);
    expect(inv.rounds[1]).toBe(pistol.magazine);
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
    expect(inv.rounds[1]).toBe(pistol.magazine - 1);
  });
});
