// What the player carries, and the one thing in their hand. Pure.
//
// The inventory: what they can take in hand, in slots, each an item (ITEMS):
// empty hands first (always there), then whatever they've found or bought, in
// the order they got it; spare rounds by caliber; suppressors (one a
// caliber: on that gun, quieter shots); and money: their Vonmo balance (the bank on their phone, good wherever a card
// reader works) and cash (in their wallet, good anywhere; with the grid down, all that is).
// Their kit (KIT): what's in their pockets (keys, wallet, phone, a flashlight,
// a knife), and, if they've a backpack, what only fits in one (night vision; a
// folding rifle goes in it too, so without one there's no carrying it). One
// slot is selected: in their hand. A gun has a magazine: each shot uses a
// round from it, at most one every `interval` s; reloading takes `reload` s
// and fills the magazine from the spare rounds of its caliber, and an empty
// gun starts reloading itself on the next pull of the trigger. Out of spares,
// an empty gun stays empty: rounds are found, or bought (GUN_GOODS, buy).

export type ItemKind = "hands" | "pistol" | "p365xl" | "rifle" | "ar15";
export type Caliber = "9mm" | "300blk" | "556";

export interface Gun {
  caliber: Caliber;
  magazine: number;  // rounds
  chamber?: boolean; // one more in the chamber: a fresh magazine into a gun with a round chambered holds magazine + 1
  handgun?: boolean; // held and drawn as a pistol
  light?: boolean;   // a weapon-mounted light: on while it's aimed (its switch held)
  fitted?: string;   // what's on it, as it's named
  interval: number;  // s between shots, at the fastest
  reload: number;    // s
  range: number;     // m a shot carries
  energy: number;    // J a round carries out of the muzzle
}

export const ITEMS: Record<ItemKind, { name: string; gun?: Gun }> = {
  hands: { name: "Hands" },
  // A full-size 9 mm duty pistol (on a belt, its 18-round magazines in pouches); a SIG P365 XL, the concealed-carry
  // 9 mm (12-round flush magazine, one more chambered); an AR-style rifle in .300 Blackout with a folding stock (it
  // fits in the bag), semi-automatic: one shot a pull (a 125 gr bullet at about 2,200 ft/s).
  // The full-size duty pistol: a Walther PDP (18 + 1).
  pistol: { name: "Walther PDP", gun: { caliber: "9mm", magazine: 18, chamber: true, handgun: true, light: true, fitted: "WML", interval: 0.15, reload: 1.2, range: 200, energy: 500 } },
  p365xl: {
    name: "P365 XL",
    gun: { caliber: "9mm", magazine: 12, chamber: true, handgun: true, light: true, fitted: "WML", interval: 0.17, reload: 1.4, range: 150, energy: 470 },
  },
  rifle: { name: "300blk folder", gun: { caliber: "300blk", magazine: 30, interval: 0.1, reload: 2.2, range: 400, energy: 1800 } },
  // A general-purpose AR-15 in 5.56 (a 62 gr round at about 3,000 ft/s from a 16" barrel): a mid-power variable optic
  // with an offset red dot, a MAWL (IR laser and illuminator, for night vision), a weapon light.
  ar15: {
    name: "AR-15",
    gun: { caliber: "556", magazine: 30, chamber: true, light: true, fitted: "MPVO + dot · MAWL · WML", interval: 0.1, reload: 2.0, range: 600, energy: 1750 },
  },
};

/** What's carried but not in hand: where it goes (a pocket; a backpack, so only with one), and its name. */
export type KitKind = "keys" | "wallet" | "phone" | "flashlight" | "knife" | "tourniquet" | "gauze" | "lockpicks" | "nods" | "armor"
  | "dutyBelt" | "plates";
/** Each kind's name, and where it goes: a pocket (default), a backpack (only with one), or worn. */
export const KIT: Record<KitKind, { name: string; pack?: boolean; worn?: boolean }> = {
  keys: { name: "keys" },
  wallet: { name: "wallet" },
  phone: { name: "phone" },
  flashlight: { name: "ProTac HL-X" },
  knife: { name: "pocket knife" },
  tourniquet: { name: "CAT tourniquet" },
  gauze: { name: "hemostatic gauze" },
  lockpicks: { name: "lock pick set" },
  nods: { name: "night vision", pack: true },
  // Concealable soft armor, NIJ Level IIIA: stops handgun rounds (9 mm to .44 Magnum) over the torso, not rifle rounds.
  armor: { name: "soft armor (IIIA)", worn: true },
  // The duty pistol's: a Safariland holster on a drop-leg strap, magazine pouches.
  dutyBelt: { name: "duty belt (Safariland, drop-leg)", worn: true },
  // A plate carrier: NIJ Level IV plates front and back (they stop rifle rounds, as soft armor doesn't), six rifle
  // magazines on its front (a rifleman's 210 rounds, with the one in the rifle).
  plates: { name: "plate carrier (Level IV, 6 mags)", worn: true },
};
/** Hand items that only go in a backpack (the folding rifle). */
const PACKED: readonly ItemKind[] = ["rifle"];

/** How many rounds a gun holds now: its magazine's, and one in the chamber if it has one and a round's already in. */
const holds = (gun: Gun, rounds: number) => gun.magazine + (gun.chamber && rounds > 0 ? 1 : 0);

export interface Inventory {
  items: ItemKind[];
  selected: number;   // index into items: what's in their hand
  rounds: number[];   // per slot, in its magazine (0 for what isn't a gun)
  ammo: Record<Caliber, number>;  // spare rounds, by caliber
  suppressors: Record<Caliber, boolean>;  // a suppressor for the gun of that caliber
  cooldown: number;   // s before the next shot can go
  reloading: number;  // s left reloading (0: not)
  money: number;      // $, their Vonmo balance
  cash: number;       // $, in their wallet
  kit: KitKind[];     // carried, not in hand (KIT), in the order they got it
  pack: boolean;      // whether they've a backpack
}

/** Nothing but empty hands (selected), no money or cash, no kit, no backpack. */
export function createInventory(): Inventory {
  return {
    items: ["hands"], selected: 0, rounds: [0], ammo: { "9mm": 0, "300blk": 0, "556": 0 }, suppressors: { "9mm": false, "300blk": false, "556": false },
    cooldown: 0, reloading: 0, money: 0, cash: 0, kit: [], pack: false,
  };
}

/** Adds kit (once); what needs a backpack only with one. Whether they have it now. */
export function carry(inv: Inventory, kind: KitKind): boolean {
  if (KIT[kind].pack && !inv.pack) return false;
  if (!inv.kit.includes(kind)) inv.kit.push(kind);
  return true;
}

/** Whether they carry `kind`. */
export const has = (inv: Inventory, kind: KitKind): boolean => inv.kit.includes(kind);

/**
 * Adds what they've found: a gun with `rounds` for it, in a slot of its own after the others; for one they've already
 * got, more rounds. The rounds go into its magazine (up to full), the rest are spares of its caliber. Returns its slot;
 * −1 if it only goes in a backpack and they've none (left where it was).
 */
export function give(inv: Inventory, kind: ItemKind, rounds = 0): number {
  const gun = ITEMS[kind].gun;
  let i = inv.items.indexOf(kind);
  if (i < 0 && PACKED.includes(kind) && !inv.pack) return -1;
  if (i < 0) {
    i = inv.items.push(kind) - 1;
    inv.rounds.push(0);
  }
  if (!gun) return i;
  // A gun that chambers: a round chambered first, then a full magazine.
  const loaded = Math.min(gun.magazine + (gun.chamber ? 1 : 0) - inv.rounds[i]!, rounds);
  inv.rounds[i]! += loaded;
  inv.ammo[gun.caliber] += rounds - loaded;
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

/** Whether `kind` is a long gun (shouldered, slung): a gun, not a handgun. */
export const longGun = (kind: ItemKind): boolean => !!ITEMS[kind].gun && !ITEMS[kind].gun!.handgun;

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
      const i = inv.selected, gun = heldGun(inv)!, take = Math.min(holds(gun, inv.rounds[i]!) - inv.rounds[i]!, inv.ammo[gun.caliber]);
      inv.rounds[i]! += take;
      inv.ammo[gun.caliber] -= take;
    }
  }
}

/** Starts reloading the gun in hand, unless it's full, has no spares, or is already reloading. */
export function reload(inv: Inventory): void {
  const gun = heldGun(inv);
  if (!gun || inv.reloading > 0 || inv.rounds[inv.selected]! >= holds(gun, inv.rounds[inv.selected]!) || inv.ammo[gun.caliber] === 0) return;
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

/** Something a store sells: a gun (empty), a box of rounds or a suppressor, or food, at a price ($). */
export interface Good {
  name: string;
  price: number;
  item?: ItemKind;
  ammo?: { caliber: Caliber; rounds: number };
  suppressor?: Caliber;
  food?: boolean;  // groceries: paid for, and what's done with them is the buyer's (the prepper's pantry)
}

/** What every store selling guns sells (the game's: every sporting goods store, and the gun shops). */
export const GUN_GOODS: Good[] = [
  { name: ITEMS.pistol.name, price: 549, item: "pistol" },
  { name: ITEMS.rifle.name, price: 999, item: "rifle" },
  { name: "9mm, box of 50", price: 22, ammo: { caliber: "9mm", rounds: 50 } },
  { name: "300blk, box of 20", price: 20, ammo: { caliber: "300blk", rounds: 20 } },
  { name: "9mm suppressor", price: 649, suppressor: "9mm" },
  { name: "300blk suppressor", price: 899, suppressor: "300blk" },
];

/** Whether it's a good they've one of already, and won't want another (a gun, a suppressor; rounds, they always can). */
export const owned = (inv: Inventory, good: Good): boolean =>
  (!!good.item && inv.items.includes(good.item)) || (!!good.suppressor && inv.suppressors[good.suppressor]);

/**
 * Buys a good, if they've the money (their Vonmo balance; `cash`: from their wallet), haven't one already, and have
 * somewhere to carry it (a folding rifle: a backpack).
 * Whether they could.
 */
export function buy(inv: Inventory, good: Good, cash = false): boolean {
  const purse = cash ? "cash" : "money";
  if (inv[purse] < good.price || owned(inv, good) || (good.item && PACKED.includes(good.item) && !inv.pack)) return false;
  inv[purse] -= good.price;
  if (good.item) give(inv, good.item, 0);
  if (good.ammo) inv.ammo[good.ammo.caliber] += good.ammo.rounds;
  if (good.suppressor) inv.suppressors[good.suppressor] = true;
  return true;
}

/** Whether the gun in hand has a suppressor on. */
export const suppressed = (inv: Inventory): boolean => {
  const gun = heldGun(inv);
  return !!gun && inv.suppressors[gun.caliber];
};
