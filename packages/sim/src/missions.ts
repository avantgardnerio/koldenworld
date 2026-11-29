// Missions: jobs people offer the player, the first rung of a ladder that
// climbs back up the supply chain (the street, a crew, the region, the ports,
// airstrips and borders, the source countries, the money). Pure.
//
// Tier 1, the street: someone on the sidewalk needs something for a job of
// theirs, and says so (a bark, from a template grammar: BARKS, with slots
// filled from GRAMMAR and the job's numbers). Talked to, they name a place
// near (the caller picks it, from the real businesses around) to meet with
// it. There, with what was asked, it's handed over and they pay:
//   cash:  $amount for a deal; paid back with interest (PAY.cash ×), unless
//          the deal goes bad (BAD odds);
//   boost: a car, not their own (a stolen one), driven there; it's taken;
//   piece: a pistol; it's taken, with its rounds.
// Which kind comes next is drawn from Markov odds on the last (NEXT). Each
// job done is a point of rep; at RANK rep a crew hears of them.
//
// Tier 2 and up, the next job: done well, the one they met passes them on
// (heistJob): "Lou said you were alright." A heist: hold up a place (a bank:
// the caller picks it) at gunpoint for HEIST.seconds s; the take
// (HEIST.take, more each tier) is theirs, less the cut (HEIST.cut) they bring
// back to whoever gave them the job, once the police have lost them.
//
// Tier 3 and up, a pickup (pickupJob): a plane coming into an airfield, or a
// boat into a port (the caller picks one, from the world's: a random way in
// near, as anywhere), with a package to bring back; paid (PICKUP.pay, more
// each tier) on delivery. Losing it (busted, dead) loses the job. Which big
// job comes next is drawn from BIG on the last.
//
// At a port, the pickup is a container's (unloadJob): its doors pried open,
// UNLOAD.crates crates in it carried one at a time to a vehicle big enough
// to hold them (the caller knows how many each holds), and driven back; paid
// a crate (UNLOAD.pay, more each tier).

import type { Rng } from "./rng.ts";

export type JobKind = "cash" | "boost" | "piece" | "heist" | "pickup" | "unload";
/** The street's jobs (tier 1). */
export const JOB_KINDS: readonly JobKind[] = ["cash", "boost", "piece"];

/** $: what a cash job asks (low, high, rounded to 10); what a boost or piece pays (low, high); cash's pay-back, ×. */
export const PAY = { ask: [80, 400], boost: [300, 900], piece: [650, 1200], cash: [1.5, 2.5] } as const;
/** Odds a cash job's deal goes bad: the money's gone. */
export const BAD = 0.2;
/** Rep a crew wants before it hears of them. */
export const RANK = 3;

/** A heist: $ the take (low, high, at tier 2; ×`grow` each tier up), the cut owed, s held up at gunpoint. */
export const HEIST = { take: [8000, 25000], grow: 1.6, cut: 0.4, seconds: 4 } as const;

/** A pickup: $ paid (low, high, at tier 3; ×`grow` each tier up). */
export const PICKUP = { pay: [15000, 40000], grow: 1.6 } as const;
/** An unload: crates in the container (low, high); $ a crate at tier 3 (×PICKUP.grow each tier up). */
export const UNLOAD = { crates: [3, 6], pay: 6000 } as const;

/** The odds of the next big job's kind, by the last done (a pickup: at an airfield or a port, as the place picked). */
export const BIG: Record<JobKind, Record<"heist" | "pickup", number>> = {
  cash: { heist: 1, pickup: 0 }, boost: { heist: 1, pickup: 0 }, piece: { heist: 1, pickup: 0 },
  heist: { heist: 0.2, pickup: 0.8 },
  pickup: { heist: 0.5, pickup: 0.5 },
  unload: { heist: 0.5, pickup: 0.5 },
};

type StreetKind = "cash" | "boost" | "piece";
/** The odds of the next street job's kind, by the last (none yet, or a big one: `start`). */
export const NEXT: Record<StreetKind | "start", Record<StreetKind, number>> = {
  start: { cash: 0.5, boost: 0.3, piece: 0.2 },
  cash: { cash: 0.2, boost: 0.5, piece: 0.3 },   // the deal's on: now they need a ride, or protection
  boost: { cash: 0.3, boost: 0.2, piece: 0.5 },  // a car for the job: now something to do it with
  piece: { cash: 0.5, boost: 0.4, piece: 0.1 },
};

/** The next job, from whoever they did the last for: {who} (who sent them), {target} (where), {cut}. */
export const HEISTS: readonly string[] = [
  "{who} said you were alright. the next one's bigger: {target}. hit it, bring me {cut}",
  "so you're {who}'s friend. I got something real: {target}. in and out, and {cut} comes back to me",
  "{who} vouched for you. {target}, {when}. you keep the rest, I get {cut}",
];

/** Barks, by kind: {slot}s from GRAMMAR, and {amount} (the $ asked). */
export const BARKS: Record<StreetKind, readonly string[]> = {
  cash: [
    "hey, {you}, I need {amount} for the {deal} {when}",
    "{you}, spot me {amount}? the {deal} is {when} and I'm short",
    "I'm {amount} short for the {deal} {when}. {promise}",
  ],
  boost: [
    "hey, you got a boost for the {job} {when}?",
    "{you}, I need a ride for the {job}. {clean}",
    "need wheels for the {job} {when}. {clean}, and {promise}",
  ],
  piece: [
    "{you}, you carrying? I need a piece for the {job} {when}",
    "I need a nine for the {job}. {promise}",
    "got a pistol you don't need? it's for the {job} {when}",
  ],
};

/** A pickup, from whoever they did the last for: {who}, {place} (where), {craft} (a plane or a boat), {when}. */
export const PICKUPS: readonly string[] = [
  "{who} says you can handle yourself. {craft} is coming into {place} {when}. pick up the package, bring it here. don't open it",
  "I got {craft} landing at {place} {when}. there's a package on it. bring it to me, nobody else",
  "you did good. now the real work: {craft} into {place}. collect, come straight back. {promise}",
];

/** An unload, from whoever they did the last for: {who}, {place} (the port), {box} (the container), {n} (crates). */
export const UNLOADS: readonly string[] = [
  "{who} says you can handle yourself. a box came in at {place}: {box}. {n} crates in it. bring them here, all of them. you'll want a truck",
  "container {box}, {place}. {n} crates, heavy ones. get a pickup, get them out, get them here. {promise}",
  "my stuff's sitting at {place} in {box}. {n} crates. don't ask what's in them. bring something with a bed",
];

/** What a job's meet says, by kind: {place}. */
export const MEETS: Record<JobKind, string> = {
  cash: "bring it to {place}. ask for {who}",
  boost: "bring the car to {place}",
  piece: "meet me at {place} with it",
  heist: "then come back here, once it's quiet",
  pickup: "straight back here with it",
  unload: "straight back here with them",
};

export const GRAMMAR: Record<string, readonly string[]> = {
  you: ["man", "friend", "boss", "hey you", "buddy"],
  deal: ["deal", "buy", "re-up", "pickup"],
  job: ["robbery", "job", "thing on the east side", "score", "liquor store"],
  when: ["tonight", "tomorrow", "this weekend", "in an hour", "later"],
  promise: ["I'll make it worth it", "you'll get it back double", "I pay good", "I'm good for it"],
  clean: ["nothing anyone's looking for", "not yours, obviously", "something nobody'll miss"],
  name: ["Lou", "Silva", "Dee", "Marco", "Tash", "Benny", "Rook", "Nico", "Vee", "Jojo", "Sal", "Kit"],
};

/**
 * A job offered: its kind, its tier, who offers it (a name) and who they meet (a name), its bark, what it asks ($: for
 * cash; for a heist, the cut, once the take's known) and pays ($; for cash, the pay-back; a heist, the take's low end).
 */
export interface Job {
  kind: JobKind;
  tier: number;
  who: string;
  contact: string;
  line: string;
  ask: number;
  pay: number;
  box?: string;  // an unload: the container's code
}

/** The next job: its kind by NEXT's odds on the last (`last`), or `kind` if given; its bark and its numbers. */
export function offerJob(rng: Rng, last?: JobKind, kind: StreetKind = pick(rng, NEXT[last === "cash" || last === "boost" || last === "piece" ? last : "start"])): Job {
  const ask = kind === "cash" ? 10 * Math.round(between(rng, PAY.ask) / 10) : 0;
  const pay = kind === "cash" ? 10 * Math.round((ask * between(rng, PAY.cash)) / 10) : 10 * Math.round(between(rng, PAY[kind]) / 10);
  const who = choose(rng, GRAMMAR.name!), contact = otherName(rng, who);
  return { kind, tier: 1, who, contact, ask, pay, line: expand(rng, choose(rng, BARKS[kind]), { amount: `$${ask}` }) };
}

/** A job's meet: where to bring it (and who to ask for). */
export const meetLine = (rng: Rng, job: Job, place: string): string => expand(rng, MEETS[job.kind], { place, who: job.contact });

/** The job after `done`, from its contact, at `target` (a place's name): a heist, a tier up. */
export function heistJob(rng: Rng, done: Job, target: string): Job {
  const tier = Math.max(2, done.tier + 1), grow = HEIST.grow ** (tier - 2);
  const take = 100 * Math.round((between(rng, HEIST.take) * grow) / 100);
  const line = expand(rng, choose(rng, HEISTS), { who: done.who, target, cut: `${Math.round(100 * HEIST.cut)}%` });
  return { kind: "heist", tier, who: done.contact, contact: done.contact, ask: 0, pay: take, line };
}

/** The next big job's kind, after `done`, by BIG's odds. */
export const nextBig = (rng: Rng, done: JobKind): "heist" | "pickup" => (rng.next() < BIG[done].heist ? "heist" : "pickup");

/** The job after `done`, from its contact, at `place` (a way in: by plane, or by boat): a pickup, at tier 3 or up. */
export function pickupJob(rng: Rng, done: Job, place: string, boat: boolean): Job {
  const tier = Math.max(3, done.tier + 1), grow = PICKUP.grow ** (tier - 3);
  const pay = 100 * Math.round((between(rng, PICKUP.pay) * grow) / 100);
  const line = expand(rng, choose(rng, PICKUPS), { who: done.who, place, craft: boat ? "a boat" : "a plane" });
  return { kind: "pickup", tier, who: done.contact, contact: done.contact, ask: 0, pay, line };
}

/**
 * The job after `done`, from its contact, at `place` (a port): an unload, at tier 3 or up, of a container (its owner's
 * code, a serial and a check digit, as ISO 6346 has them), `ask` crates in it.
 */
export function unloadJob(rng: Rng, done: Job, place: string): Job {
  const tier = Math.max(3, done.tier + 1), grow = PICKUP.grow ** (tier - 3), n = UNLOAD.crates[0] + rng.int(UNLOAD.crates[1] - UNLOAD.crates[0] + 1);
  const owner = Array.from({ length: 3 }, () => String.fromCharCode(65 + rng.int(26))).join("");
  const box = `${owner}U ${String(rng.int(1e6)).padStart(6, "0")} ${rng.int(10)}`;
  const line = expand(rng, choose(rng, UNLOADS), { who: done.who, place, box, n: String(n) });
  return { kind: "unload", tier, who: done.contact, contact: done.contact, ask: n, pay: 100 * Math.round((n * UNLOAD.pay * grow) / 100), line, box };
}

/** A heist's take, held up ($): at least the job's, up to twice it. */
export const heistTake = (rng: Rng, job: Job): number => 100 * Math.round((job.pay * (1 + rng.next())) / 100);
/** What's owed of a take. */
export const heistCut = (take: number): number => 100 * Math.round((take * HEIST.cut) / 100);

/** What they have at the meet. */
export interface Have {
  money: number;
  pistol: boolean;
  stolenCar: boolean;  // driving a car that isn't their own
  got?: boolean;       // a heist: held up; a pickup: the package in hand
  crates?: number;     // in the vehicle they drive
}

/** At the meet: whether they've what the job asked. */
export function canDeliver(job: Job, have: Have): boolean {
  if (job.kind === "cash") return have.money >= job.ask;
  if (job.kind === "boost") return have.stolenCar;
  if (job.kind === "heist") return !!have.got && have.money >= job.ask;
  if (job.kind === "pickup") return !!have.got;
  if (job.kind === "unload") return (have.crates ?? 0) >= job.ask;
  return have.pistol;
}

/** A job handed over: what they're paid ($; a cash job's deal gone bad, 0; a heist, nothing more: they kept the rest). */
export function payout(rng: Rng, job: Job): number {
  if (job.kind === "heist") return 0;
  if (job.kind === "cash" && rng.next() < BAD) return 0;
  return job.pay;
}

/** A template's {slot}s filled: from `fill`, else GRAMMAR (a choice of its words); unknown slots kept as they are. */
export function expand(rng: Rng, template: string, fill: Record<string, string> = {}): string {
  return template.replace(/\{(\w+)\}/g, (all, slot: string) => fill[slot] ?? (GRAMMAR[slot] ? choose(rng, GRAMMAR[slot]) : all));
}

/** A name from GRAMMAR's, not `not`. */
function otherName(rng: Rng, not: string): string {
  const names = GRAMMAR.name!.filter((n) => n !== not);
  return choose(rng, names);
}

function pick(rng: Rng, odds: Record<StreetKind, number>): StreetKind {
  let r = rng.next() * (JOB_KINDS as StreetKind[]).reduce((t, k) => t + odds[k], 0);
  for (const k of JOB_KINDS as StreetKind[]) if ((r -= odds[k]) < 0) return k;
  return "piece";
}

const choose = <T>(rng: Rng, list: readonly T[]): T => list[rng.int(list.length)]!;
const between = (rng: Rng, [lo, hi]: readonly [number, number]): number => lo + (hi - lo) * rng.next();
