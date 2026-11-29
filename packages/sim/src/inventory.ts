// What the player carries, and the one thing in their hand. Pure.
//
// The inventory is slots, each an item (ITEMS): empty hands first (always
// there), then whatever they've found, in the order they found it; and money,
// a count. One slot is selected: in their hand. A gun has a magazine and
// spare rounds: each shot uses a round from the magazine, at most one every
// `interval` s; reloading takes `reload` s and fills the magazine from the
// spares, and an empty gun starts reloading itself on the next pull of the
// trigger. Out of spares, an empty gun stays empty: rounds are only found.

export type ItemKind = "hands" | "pistol" | "rifle";

export interface Gun {
  magazine: number;  // rounds
  interval: number;  // s between shots, at the fastest
  reload: number;    // s
  range: number;     // m a shot carries
  energy: number;    // J a round carries out of the muzzle
}

export const ITEMS: Record<ItemKind, { name: string; gun?: Gun }> = {
  hands: { name: "Hands" },
  // A 9 mm pistol; an AR-15-style rifle (5.56 mm), semi-automatic: one shot a pull.
  pistol: { name: "Pistol", gun: { magazine: 18, interval: 0.15, reload: 1.2, range: 200, energy: 500 } },
  rifle: { name: "Rifle", gun: { magazine: 30, interval: 0.1, reload: 2.2, range: 400, energy: 1700 } },
};

export interface Inventory {
  items: ItemKind[];
  selected: number;   // index into items: what's in their hand
  rounds: number[];   // per slot, in its magazine (0 for what isn't a gun)
  spare: number[];    // per slot, rounds for it besides
  cooldown: number;   // s before the next shot can go
  reloading: number;  // s left reloading (0: not)
  money: number;      // $
}

/** Nothing but empty hands (selected), and no money. */
export function createInventory(): Inventory {
  return { items: ["hands"], selected: 0, rounds: [0], spare: [0], cooldown: 0, reloading: 0, money: 0 };
}

/**
 * Adds what they've found: a gun with `rounds` for it, in a slot of its own after the others; for one they've already
 * got, more rounds. The rounds go into its magazine (up to full), the rest are spares. Returns its slot.
 */
export function give(inv: Inventory, kind: ItemKind, rounds = 0): number {
  const full = ITEMS[kind].gun?.magazine ?? 0;
  let i = inv.items.indexOf(kind);
  if (i < 0) {
    i = inv.items.push(kind) - 1;
    inv.rounds.push(0);
    inv.spare.push(0);
  }
  const loaded = Math.min(full - inv.rounds[i]!, rounds);
  inv.rounds[i]! += loaded;
  inv.spare[i]! += rounds - loaded;
  return i;
}

/** Takes slot i away (not empty hands); its rounds go with it. In hand, it leaves them empty-handed. */
export function drop(inv: Inventory, i: number): void {
  if (i <= 0 || i >= inv.items.length) return;
  inv.items.splice(i, 1);
  inv.rounds.splice(i, 1);
  inv.spare.splice(i, 1);
  if (inv.selected === i) {
    inv.selected = 0;
    inv.reloading = 0;
  } else if (inv.selected > i) inv.selected--;
}

/** What's in their hand. */
export const held = (inv: Inventory): ItemKind => inv.items[inv.selected]!;

/** The gun in their hand, if it's a gun. */
export const heldGun = (inv: Inventory): Gun | undefined => ITEMS[held(inv)].gun;

/** Takes slot i in hand (if there is one); switching stops a reload. */
export function select(inv: Inventory, i: number): void {
  if (i < 0 || i >= inv.items.length || i === inv.selected) return;
  inv.selected = i;
  inv.reloading = 0;
}

export function stepInventory(inv: Inventory, dt: number): void {
  inv.cooldown = Math.max(0, inv.cooldown - dt);
  if (inv.reloading > 0) {
    inv.reloading -= dt;
    if (inv.reloading <= 0) {
      inv.reloading = 0;
      const i = inv.selected, take = Math.min(heldGun(inv)!.magazine - inv.rounds[i]!, inv.spare[i]!);
      inv.rounds[i]! += take;
      inv.spare[i]! -= take;
    }
  }
}

/** Starts reloading the gun in hand, unless it's full, has no spares, or is already reloading. */
export function reload(inv: Inventory): void {
  const gun = heldGun(inv);
  if (!gun || inv.reloading > 0 || inv.rounds[inv.selected] === gun.magazine || inv.spare[inv.selected] === 0) return;
  inv.reloading = gun.reload;
}

/** Pulls the trigger: whether a shot goes (a round used); an empty gun starts reloading instead (if it can). */
export function fire(inv: Inventory): boolean {
  const gun = heldGun(inv);
  if (!gun || inv.reloading > 0 || inv.cooldown > 0) return false;
  if (inv.rounds[inv.selected] === 0) {
    reload(inv);
    return false;
  }
  inv.rounds[inv.selected]!--;
  inv.cooldown = gun.interval;
  return true;
}

/**
 * What's in a car's glovebox and cupholders, a share (rand, 0..1) at a time: some cash (LOOT.money, most of it a few
 * dollars, now and then a lot), and by chance a pistol with some rounds left in it. Into the inventory; returns
 * what was found (the cash; the pistol's rounds, 0 if none).
 */
export function lootCar(inv: Inventory, rand: () => number = Math.random): { money: number; pistol: number } {
  const money = Math.round(LOOT.money[0] + (LOOT.money[1] - LOOT.money[0]) * rand() ** 3);
  inv.money += money;
  let pistol = 0;
  if (rand() < LOOT.pistol) {
    pistol = 1 + Math.floor(rand() * ITEMS.pistol.gun!.magazine);
    give(inv, "pistol", pistol);
  }
  return { money, pistol };
}

/** A car's loot: cash, $ (cubed toward the low end), and the chance of a pistol. */
export const LOOT = { money: [2, 400] as const, pistol: 0.25 };
