// Ancestry: who a person is descended from, and so how they look (their
// skin's tone and their hair's color). Pure.
//
// A person has an origin (where their ancestors are from), a second one if
// they're of two (the same, if not), and whether they're Hispanic or Latino:
// an ethnicity, not a race, so a Hispanic person has origins too (most of
// them European and Indigenous American, some African). The origins are
// finer than any one census's races, so each maps onto the groups that
// governments and datasets count: the US's (OMB SPD 15, 2024: White, Black or
// African American, Asian, American Indian or Alaska Native, Native Hawaiian
// or Pacific Islander, Middle Eastern or North African; Hispanic or Latino on
// its own; two or more races), the UK's (White, Mixed, Asian, Black, Other),
// and others.
//
// A mix is how many of each group live somewhere, as such a dataset gives
// them (its rows: a group, Hispanic or not, its share, and the origins it
// stands for). In the US, a person is drawn from their block group's
// (usCountsMix, from the counts cellgen gives each sidewalk); elsewhere, for
// now, from US_2020 (later a country's own, and finer where there's data).
//
// Skin tones run light to dark (SKIN: indices into the viewer's strip of
// them); each origin has its span of them, and someone of two origins falls
// between theirs. Hair (HAIR) is mostly black or dark brown; lighter brown,
// blond and red only with European origins, blond and red only for the
// non-Hispanic of European origins alone. Some of anyone's is gray or white
// (they're older).

import { Rng } from "./rng.ts";

/** Where someone's ancestors are from. */
export const ORIGIN = {
  european: 0, african: 1, eastAsian: 2, southAsian: 3, southeastAsian: 4, mena: 5, indigenousAmerican: 6, pacificIslander: 7,
} as const;
/** The hair colors, as the viewer's strip has them (HAIR_COLORS). */
export const HAIR = {
  black: 0, darkBrown: 1, brown: 2, lightBrown: 3, darkBlond: 4, blond: 5, platinum: 6, auburn: 7, red: 8, gray: 9, white: 10,
} as const;
/** How many skin tones (the viewer's strip: SKIN_TONES), light to dark. */
export const SKIN_TONES = 16;

/** RGB hex of each skin tone, light to dark; each hair color (HAIR's order). */
export const SKIN_COLORS = [
  "#f6dcc6", "#f0cfb2", "#e8bf9c", "#e0b08b", "#d5a07a", "#c89069", "#bb825c", "#ad7350",
  "#9e6546", "#8e573c", "#7d4a33", "#6c3f2b", "#5c3424", "#4d2b1e", "#3f2318", "#331c13",
] as const;
export const HAIR_COLORS = [
  "#1b1612", "#2e2118", "#5a3a22", "#8a6240", "#a8834f", "#d9b97a", "#ece0b8", "#7a3a1e", "#b4532a", "#8d8a86", "#d8d6d2",
] as const;

/** Each origin's span of skin tones (lightest, darkest), by ORIGIN. */
const SKIN: readonly (readonly [number, number])[] = [
  [0, 5], [8, 15], [1, 6], [5, 12], [4, 9], [3, 8], [5, 10], [6, 11],
];
/** Hair, as shares of HAIR: European origins alone (not Hispanic); some European; none. */
const HAIR_SHARES = {
  european: [8, 30, 25, 12, 10, 7, 1, 3, 4],
  partly: [30, 45, 20, 5],
  other: [75, 25],
} as const;
/** The share of anyone whose hair has gone gray, and white. */
const GRAY = 0.1, WHITE = 0.03;

/** A row of a mix: a group (as its dataset names it), Hispanic or not, its share (any unit), the origins it stands for. */
export interface MixRow { group: string; hispanic: boolean; share: number; origins: readonly [number, number] }

const { european: EU, african: AF, eastAsian: EA, southAsian: SA, southeastAsian: SE, mena: ME, indigenousAmerican: IA, pacificIslander: PI } =
  ORIGIN;
/**
 * The US, 2020 Census, percent (P2: Hispanic or Latino, and not, by race). Hispanic split by origins (mostly mestizo);
 * the Middle Eastern and North African, counted as White in 2020, apart (as SPD 15 counts them now); Asian by its
 * largest groups; two or more races by their commonest pairs.
 */
export const US_2020: readonly MixRow[] = [
  { group: "Hispanic or Latino", hispanic: true, share: 10.3, origins: [EU, IA] },
  { group: "Hispanic or Latino", hispanic: true, share: 3.7, origins: [EU, EU] },
  { group: "Hispanic or Latino", hispanic: true, share: 1.9, origins: [IA, IA] },
  { group: "Hispanic or Latino", hispanic: true, share: 1.9, origins: [EU, AF] },
  { group: "Hispanic or Latino", hispanic: true, share: 0.9, origins: [AF, AF] },
  { group: "White", hispanic: false, share: 56.7, origins: [EU, EU] },
  { group: "Middle Eastern or North African", hispanic: false, share: 1.1, origins: [ME, ME] },
  { group: "Black or African American", hispanic: false, share: 12.1, origins: [AF, AF] },
  { group: "Asian", hispanic: false, share: 2.6, origins: [EA, EA] },
  { group: "Asian", hispanic: false, share: 1.6, origins: [SA, SA] },
  { group: "Asian", hispanic: false, share: 1.7, origins: [SE, SE] },
  { group: "American Indian or Alaska Native", hispanic: false, share: 0.7, origins: [IA, IA] },
  { group: "Native Hawaiian or Pacific Islander", hispanic: false, share: 0.2, origins: [PI, PI] },
  { group: "Two or more races", hispanic: false, share: 1.5, origins: [EU, IA] },
  { group: "Two or more races", hispanic: false, share: 1.2, origins: [EU, AF] },
  { group: "Two or more races", hispanic: false, share: 0.8, origins: [EU, EA] },
  { group: "Two or more races", hispanic: false, share: 0.3, origins: [EU, SA] },
  { group: "Two or more races", hispanic: false, share: 0.3, origins: [AF, IA] },
];

/**
 * Each census group's origins, for a place's counts by group (the US's 2020 block groups, as cellgen sends them: P2,
 * not Hispanic but `hispanic`): the Hispanic, and the Asian, split as US_2020 splits them nationally (a block group's
 * own split isn't counted); `other` (not Hispanic, some other race: mostly write-ins from the Middle East and North
 * Africa, before SPD 15 counted them) as such; two or more races otherwise as European and Indigenous American.
 */
const US_GROUPS: Record<string, readonly (readonly [number, readonly [number, number]])[]> = {
  hispanic: [[10.3, [EU, IA]], [3.7, [EU, EU]], [1.9, [IA, IA]], [1.9, [EU, AF]], [0.9, [AF, AF]]],
  white: [[1, [EU, EU]]],
  black: [[1, [AF, AF]]],
  aian: [[1, [IA, IA]]],
  asian: [[2.6, [EA, EA]], [1.6, [SA, SA]], [1.7, [SE, SE]]],
  nhpi: [[1, [PI, PI]]],
  other: [[1, [ME, ME]]],
  white_black: [[1, [EU, AF]]],
  white_aian: [[1, [EU, IA]]],
  white_asian: [[1, [EU, EA]]],
  black_aian: [[1, [AF, IA]]],
  multi: [[1, [EU, IA]]],
};

/** A mix from a place's counts by US census group (`groups`' names, a count each); groups it doesn't know are left out. */
export function usCountsMix(groups: readonly string[], counts: readonly number[]): MixRow[] {
  const rows: MixRow[] = [];
  groups.forEach((group, k) => {
    const split = US_GROUPS[group], n = counts[k] ?? 0;
    if (!split || n <= 0) return;
    let total = 0;
    for (const [w] of split) total += w;
    for (const [w, origins] of split) rows.push({ group, hispanic: group === "hispanic", share: (n * w) / total, origins });
  });
  return rows;
}

/**
 * A person drawn from `mix` by `seed` into `out`: their origins (ORIGIN), 1 if they're Hispanic, and their look
 * (lookSkin, lookHair). The same seed, the same person.
 */
export function drawAncestry(seed: number, out: number[], mix: readonly MixRow[] = US_2020): void {
  if (mix.length === 0) mix = US_2020;
  const rng = new Rng(seed);
  let total = 0;
  for (const row of mix) total += row.share;
  let r = rng.next() * total, k = 0;
  for (; k < mix.length - 1; k++) if ((r -= mix[k]!.share) < 0) break;
  const { origins: [a, b], hispanic } = mix[k]!;
  out[0] = a;
  out[1] = b;
  out[2] = hispanic ? 1 : 0;
  out[3] = look(a, b, hispanic, rng);
}

/** A look: its skin tone (0 .. SKIN_TONES − 1, light to dark), and its hair (HAIR). */
export const lookSkin = (look: number): number => look % SKIN_TONES;
export const lookHair = (look: number): number => Math.floor(look / SKIN_TONES);

/** How someone of origins a and b looks (a skin tone in each's span, between them; their hair, by both), as one number. */
function look(a: number, b: number, hispanic: boolean, rng: Rng): number {
  const tone = (o: number) => SKIN[o]![0] + rng.next() * (SKIN[o]![1] - SKIN[o]![0] + 1);
  const skin = Math.min(SKIN_TONES - 1, Math.floor((tone(a) + tone(b)) / 2));
  const european = (a === EU ? 1 : 0) + (b === EU ? 1 : 0);
  const shares = european === 2 && !hispanic ? HAIR_SHARES.european : european ? HAIR_SHARES.partly : HAIR_SHARES.other;
  const g = rng.next();
  const hair = g < WHITE ? HAIR.white : g < WHITE + GRAY ? HAIR.gray : pickShare(shares, rng.next());
  return skin + SKIN_TONES * hair;
}

/** The index `r` (0 .. 1) lands on, by shares. */
function pickShare(shares: readonly number[], r: number): number {
  let total = 0;
  for (const s of shares) total += s;
  r *= total;
  for (let k = 0; k < shares.length; k++) if ((r -= shares[k]!) < 0) return k;
  return shares.length - 1;
}
