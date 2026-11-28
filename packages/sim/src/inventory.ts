// What the player carries, and the one thing in their hand. Pure.
//
// The inventory is slots, each an item (ITEMS): empty hands first (always
// there), then whatever they've found, in the order they found it; and money,
// a count. One slot is selected: in their hand. A gun has a magazine: each
// shot uses a round, at most one every `interval` s; reloading takes
// `reload` s, and an empty gun starts reloading itself on the next pull of
// the trigger.

export type ItemKind = "hands" | "pistol" | "rifle";

export interface Gun {
  magazine: number;  // rounds
  interval: number;  // s between shots, at the fastest
  reload: number;    // s
  range: number;     // m a shot carries
}

export const ITEMS: Record<ItemKind, { name: string; gun?: Gun }> = {
  hands: { name: "Hands" },
  pistol: { name: "Pistol", gun: { magazine: 18, interval: 0.15, reload: 1.2, range: 200 } },
  // An AR-15-style rifle, semi-automatic: one shot a pull.
  rifle: { name: "Rifle", gun: { magazine: 30, interval: 0.1, reload: 2.2, range: 400 } },
};

export interface Inventory {
  items: ItemKind[];
  selected: number;   // index into items: what's in their hand
  rounds: number[];   // per slot, in its magazine (0 for what isn't a gun)
  cooldown: number;   // s before the next shot can go
  reloading: number;  // s left reloading (0: not)
  money: number;      // $
}

/** Nothing but empty hands (selected), and no money. */
export function createInventory(): Inventory {
  return { items: ["hands"], selected: 0, rounds: [0], cooldown: 0, reloading: 0, money: 0 };
}

/**
 * Adds what they've found: a gun with `rounds` in it (at most its magazine), in a slot of its own after the others;
 * one they've already got, its rounds go into that one's (up to full). Returns its slot.
 */
export function give(inv: Inventory, kind: ItemKind, rounds = 0): number {
  const full = ITEMS[kind].gun?.magazine ?? 0;
  let i = inv.items.indexOf(kind);
  if (i < 0) {
    i = inv.items.push(kind) - 1;
    inv.rounds.push(0);
  }
  inv.rounds[i] = Math.min(full, inv.rounds[i]! + rounds);
  return i;
}

/** Takes slot i away (not empty hands); its rounds go with it. In hand, it leaves them empty-handed. */
export function drop(inv: Inventory, i: number): void {
  if (i <= 0 || i >= inv.items.length) return;
  inv.items.splice(i, 1);
  inv.rounds.splice(i, 1);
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
      inv.rounds[inv.selected] = heldGun(inv)!.magazine;
    }
  }
}

/** Starts reloading the gun in hand, unless it's full or already reloading. */
export function reload(inv: Inventory): void {
  const gun = heldGun(inv);
  if (!gun || inv.reloading > 0 || inv.rounds[inv.selected] === gun.magazine) return;
  inv.reloading = gun.reload;
}

/** Pulls the trigger: whether a shot goes (a round used); an empty gun starts reloading instead. */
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
