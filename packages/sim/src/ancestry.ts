// Ancestry: who a person is descended from, and so how they look (their
// skin's color and their hair's). Pure.
//
// A person is of one ancestry (ANCESTRY), or two (between them; the same
// twice, if one), and Hispanic or Latino or not (an ethnicity, not a look:
// it's kept so a place's census groups can be told apart, not to draw them).
// The ancestries are the world's populations as they look, finer than any
// one census's races (Northern Europe from Southern; West Africa from the
// Horn; North India from South; Polynesia from Melanesia), so each census's
// groups map onto them: the US's (usCountsMix: White, Black, Asian, ...,
// Hispanic on its own), other countries' (cellgen's natives.csv, with the
// UN's count of who was born where).
//
// Skin is a color in CIELAB, as skin colorimetry measures it (the inner
// arm): each ancestry has its mean lightness L* and yellowness b* and their
// spread; someone of two falls between theirs, somewhere. The palette has a
// grid of them (SKIN_L lightnesses × SKIN_B yellownesses). Hair is a color by
// each ancestry's shares of HAIR; of two, each parent's drawn, and the darker
// mostly wins (red only from both). Some of anyone's is gray or white.
//
// A mix is how many of each group live somewhere, as a dataset gives them
// (its rows: a group, Hispanic or not, its share, the ancestries it stands
// for). In the US, a person is drawn from their block group's (usCountsMix,
// from the counts cellgen gives each sidewalk); elsewhere, for now, from
// US_2020.

import { Rng } from "./rng.ts";

/** Where someone's ancestors are from: populations as they look (TRAITS has each one's). */
export const ANCESTRY = {
  nordic: 0, gaelic: 1, northwestEuropean: 2, eastEuropean: 3, southEuropean: 4, westAsian: 5, northAfrican: 6,
  westAfrican: 7, bantu: 8, hornAfrican: 9, nilotic: 10, northSouthAsian: 11, southSouthAsian: 12, centralAsian: 13,
  northeastAsian: 14, southeastAsian: 15, austronesian: 16, indigenousAmerican: 17, polynesian: 18, melanesian: 19,
  aboriginalAustralian: 20, khoisan: 21,
} as const;
/** The hair colors, as the viewer's strip has them (HAIR_COLORS). */
export const HAIR = {
  black: 0, darkBrown: 1, brown: 2, lightBrown: 3, darkBlond: 4, blond: 5, platinum: 6, auburn: 7, red: 8, gray: 9, white: 10,
} as const;
export const HAIR_COLORS = [
  "#1b1612", "#2e2118", "#5a3a22", "#8a6240", "#a8834f", "#d9b97a", "#ece0b8", "#7a3a1e", "#b4532a", "#8d8a86", "#d8d6d2",
] as const;
/** The skin grid: lightnesses (L*, SKIN_LIGHT's range) by yellownesses (b*, SKIN_YELLOW's); a look's skin is l + SKIN_L·b. */
export const SKIN_L = 32, SKIN_B = 8, SKIN_TONES = SKIN_L * SKIN_B;
const SKIN_LIGHT = [24, 74] as const, SKIN_YELLOW = [9, 25] as const;

/**
 * Each ancestry's skin (L* and its spread, b* and its, as measured: the inner arm) and its natural hair's shares of
 * HAIR (black to red, before gray), by ANCESTRY. From skin colorimetry surveys (L*: from about 30, the Nilotic and
 * Melanesian, to 67, Northern Europe; b*: highest in East and South Asia) and hair color surveys (blond: Northern
 * Europe; red: Ireland and Scotland ~10%, Britain ~5%; blond in some Melanesians and Aboriginal Australians, a variant
 * of their own).
 */
const TRAITS: readonly { skin: readonly [number, number, number, number]; hair: readonly number[] }[] = [
  { skin: [67, 2.5, 14, 2], hair: [2, 14, 26, 22, 20, 12, 1.5, 1, 1.5] }, // nordic: Scandinavia, Finland, the Baltic
  { skin: [68, 2.5, 13, 2], hair: [4, 26, 28, 12, 8, 4, 0.5, 7.5, 10] }, // gaelic: Ireland, Scotland, Wales
  { skin: [65, 3, 15, 2], hair: [4, 28, 30, 15, 10, 5, 0.5, 3, 4.5] }, // northwest European: England, Low Countries, Germany, France
  { skin: [64, 3, 15.5, 2], hair: [5, 30, 32, 16, 10, 4, 0.5, 1.5, 1] }, // east European: Poland to Russia, the Balkans' north
  { skin: [60, 3.5, 17, 2], hair: [18, 48, 22, 6, 3, 1, 0, 1, 1] }, // south European: Iberia, Italy, Greece, the Balkans
  { skin: [56, 4, 18, 2], hair: [40, 45, 11, 2.5, 0.7, 0.1, 0, 0.4, 0.3] }, // west Asian: the Levant, Anatolia, Caucasus, Iran, Arabia
  { skin: [53, 5, 18.5, 2], hair: [45, 44, 9, 1.2, 0.3, 0, 0, 0.3, 0.2] }, // north African: the Maghreb, Egypt
  { skin: [37, 4, 14, 2], hair: [88, 12] }, // west African, and the Americas' African diaspora
  { skin: [38, 4.5, 15, 2], hair: [88, 12] }, // Bantu: Central, East and Southern Africa
  { skin: [42, 5, 16, 2], hair: [85, 15] }, // Horn of Africa: Ethiopia, Eritrea, Somalia
  { skin: [31, 3, 11, 2], hair: [92, 8] }, // Nilotic: South Sudan, the Great Lakes' north
  { skin: [51, 5, 19, 2], hair: [75, 22, 3] }, // north South Asian: Pakistan, North India, Nepal's plains, Bengal
  { skin: [43, 5, 17, 2], hair: [82, 17, 1] }, // south South Asian: South India, Sri Lanka
  { skin: [58, 3.5, 18, 2], hair: [65, 28, 6, 1] }, // central Asian: Kazakh, Kyrgyz, Mongol, Siberian, Tibetan
  { skin: [61, 3, 18.5, 2], hair: [80, 18, 2] }, // northeast Asian: Japan, Korea, North China
  { skin: [55, 4, 19.5, 2], hair: [85, 14, 1] }, // southeast Asian: Vietnam, Thailand, Laos, Cambodia, Myanmar
  { skin: [51, 4, 19.5, 2], hair: [82, 16, 2] }, // Austronesian: the Philippines, Indonesia, Malaysia
  { skin: [51, 4.5, 19, 2], hair: [88, 12] }, // Indigenous American, and the Arctic's
  { skin: [50, 4, 19, 2], hair: [70, 24, 5, 1] }, // Polynesian: Hawaii to New Zealand, and Micronesia
  { skin: [36, 4, 13, 2], hair: [78, 14, 4, 1, 1.5, 1.5] }, // Melanesian: New Guinea, the Solomons, Vanuatu, Fiji
  { skin: [35, 4, 12, 2], hair: [55, 30, 8, 3, 2, 2] }, // Aboriginal Australian
  { skin: [47, 4, 19, 2], hair: [85, 15] }, // Khoisan: Southern Africa's San and Khoikhoi
];
/** Hair colors by darkness, darkest first (where two parents' meet, the darker mostly wins). */
const DARKNESS: readonly number[] = [HAIR.black, HAIR.darkBrown, HAIR.brown, HAIR.auburn, HAIR.lightBrown, HAIR.red, HAIR.darkBlond, HAIR.blond, HAIR.platinum];
/** How often the darker of two parents' hair wins; the share of anyone whose hair has gone gray, and white. */
const DARKER = 0.8, GRAY = 0.1, WHITE = 0.03;
/** How far between two ancestries someone of both falls: around half, by this spread. */
const BLEND_SPREAD = 0.15;

/** A row of a mix: a group (as its dataset names it), Hispanic or not, its share (any unit), the ancestries it stands for. */
export interface MixRow { group: string; hispanic: boolean; share: number; origins: readonly [number, number] }

const A = ANCESTRY;
/** White Americans' ancestries, by their own account (the ACS: German, English, Irish, Italian, Polish, ...). */
const US_WHITE: readonly (readonly [number, number])[] = [
  [44, A.northwestEuropean], [14, A.gaelic], [15, A.eastEuropean], [17, A.southEuropean], [7, A.nordic],
];
/**
 * Each US census group's ancestries (the 2020 Census, P2, as cellgen sends a block group's: not Hispanic but
 * `hispanic`), split as the groups split nationally (the ACS's origins: Mexican, Chinese, Indian, Filipino, ...; a
 * block group's own split isn't counted). White: of two ancestries, each drawn from US_WHITE, and the Middle Eastern
 * and North African, counted as White in 2020; `other` (not Hispanic, some other race: mostly write-ins from the Middle
 * East and North Africa, and Brazil); two or more races otherwise by their commonest pairs.
 */
const US_GROUPS: Record<string, readonly (readonly [number, readonly [number, number]])[]> = {
  hispanic: [
    [55, [A.indigenousAmerican, A.southEuropean]], [22, [A.southEuropean, A.southEuropean]],
    [9, [A.indigenousAmerican, A.indigenousAmerican]], [10, [A.westAfrican, A.southEuropean]], [4, [A.westAfrican, A.westAfrican]],
  ],
  white: [
    ...US_WHITE.flatMap(([u, a]) => US_WHITE.map(([v, b]) => [(u * v * 97) / 9409, [a, b]] as const)),
    [2, [A.westAsian, A.westAsian]], [1, [A.northAfrican, A.northAfrican]],
  ],
  black: [
    [72, [A.westAfrican, A.westAfrican]], [22, [A.westAfrican, A.northwestEuropean]], [3, [A.hornAfrican, A.hornAfrican]],
    [2, [A.bantu, A.bantu]], [1, [A.westAfrican, A.indigenousAmerican]],
  ],
  aian: [[80, [A.indigenousAmerican, A.indigenousAmerican]], [20, [A.indigenousAmerican, A.northwestEuropean]]],
  asian: [
    [24.1, [A.northeastAsian, A.northeastAsian]], [14, [A.northeastAsian, A.southeastAsian]],
    [16.6, [A.northSouthAsian, A.northSouthAsian]], [8, [A.southSouthAsian, A.southSouthAsian]],
    [1.3, [A.northSouthAsian, A.southSouthAsian]], [17, [A.austronesian, A.austronesian]],
    [2, [A.austronesian, A.southEuropean]], [15.4, [A.southeastAsian, A.southeastAsian]], [1.6, [A.centralAsian, A.centralAsian]],
  ],
  nhpi: [[75, [A.polynesian, A.polynesian]], [15, [A.austronesian, A.polynesian]], [10, [A.melanesian, A.melanesian]]],
  other: [
    [50, [A.westAsian, A.westAsian]], [15, [A.northAfrican, A.northAfrican]], [15, [A.southEuropean, A.southEuropean]],
    [15, [A.southEuropean, A.westAfrican]], [5, [A.southSouthAsian, A.westAfrican]],
  ],
  white_black: [[1, [A.northwestEuropean, A.westAfrican]]],
  white_aian: [[1, [A.northwestEuropean, A.indigenousAmerican]]],
  white_asian: [
    [70, [A.northwestEuropean, A.northeastAsian]], [20, [A.northwestEuropean, A.austronesian]], [10, [A.northwestEuropean, A.northSouthAsian]],
  ],
  black_aian: [[1, [A.westAfrican, A.indigenousAmerican]]],
  multi: [
    [40, [A.northwestEuropean, A.indigenousAmerican]], [20, [A.northwestEuropean, A.westAfrican]],
    [20, [A.northwestEuropean, A.southEuropean]], [15, [A.northwestEuropean, A.northeastAsian]], [5, [A.westAfrican, A.northeastAsian]],
  ],
};

/**
 * A mix from a place's counts by US census group (`groups`' names, a count each); groups it doesn't know are left out.
 * A group with a split of its own (`splits`: its tract's, from the ACS, as cellgen sends: [weight, ancestry,
 * ancestry], ANCESTRY's names) is split so; the rest as US_GROUPS splits them nationally.
 */
export function usCountsMix(
  groups: readonly string[], counts: readonly number[], splits?: Readonly<Record<string, readonly (readonly [number, string, string])[]>>,
): MixRow[] {
  const rows: MixRow[] = [];
  const named = (name: string): number | undefined => (ANCESTRY as Record<string, number>)[name];
  groups.forEach((group, k) => {
    const n = counts[k] ?? 0;
    const own = splits?.[group]?.flatMap(([w, a, b]) => {
      const [x, y] = [named(a), named(b)];
      return x === undefined || y === undefined ? [] : [[w, [x, y]] as const];
    });
    const split = own?.length ? own : US_GROUPS[group];
    if (!split || n <= 0) return;
    let total = 0;
    for (const [w] of split) total += w;
    for (const [w, origins] of split) rows.push({ group, hispanic: group === "hispanic", share: (n * w) / total, origins });
  });
  return rows;
}

/**
 * A mix from rows naming ancestries (ANCESTRY's names), as cellgen gives a country's: [share, ancestry, ancestry,
 * Hispanic 0/1]; "us" for the first: the US's mix (US_2020), as that share. Rows naming no ancestry are left out.
 */
export function namedMix(rows: readonly (readonly [number, string, string, number])[]): MixRow[] {
  const out: MixRow[] = [];
  const named = (name: string): number | undefined => (ANCESTRY as Record<string, number>)[name];
  for (const [share, a, b, hispanic] of rows) {
    if (a === "us") {
      const total = US_2020.reduce((t, r) => t + r.share, 0);
      for (const r of US_2020) out.push({ ...r, share: (share * r.share) / total });
      continue;
    }
    const [x, y] = [named(a), named(b)];
    if (x !== undefined && y !== undefined) out.push({ group: a === b ? a : `${a}+${b}`, hispanic: hispanic === 1, share, origins: [x, y] });
  }
  return out;
}

/** The US, the 2020 Census (P2, the 50 states and DC: 331,449,281 people), by group. */
const US_2020_COUNTS = {
  hispanic: 62080044, white: 191697647, black: 39940338, aian: 2251699, asian: 19618719, nhpi: 622018, other: 1689833,
  white_black: 2781839, white_aian: 3539935, white_asian: 2521775, black_aian: 344276, multi: 4361158,
};
export const US_2020: readonly MixRow[] = usCountsMix(Object.keys(US_2020_COUNTS), Object.values(US_2020_COUNTS));

/**
 * A person drawn from `mix` by `seed` into `out`: their ancestries (ANCESTRY), 1 if they're Hispanic, and their look
 * (lookSkin, lookHair). The same seed, the same person. Returns the mix's row they're of (their census group).
 */
export function drawAncestry(seed: number, out: number[], mix: readonly MixRow[] = US_2020): MixRow {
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
  out[3] = look(a, b, rng);
  return mix[k]!;
}

/** A look: its skin (0 .. SKIN_TONES − 1: skinLab's), and its hair (HAIR). */
export const lookSkin = (look: number): number => look % SKIN_TONES;
export const lookHair = (look: number): number => Math.floor(look / SKIN_TONES);
/** A look of a skin (L*, b*: the nearest in the grid) and hair. */
export function lookOf(l: number, b: number, hair: number): number {
  const step = (v: number, [lo, hi]: readonly [number, number], n: number) =>
    Math.max(0, Math.min(n - 1, Math.round(((v - lo) / (hi - lo)) * (n - 1))));
  return step(l, SKIN_LIGHT, SKIN_L) + SKIN_L * step(b, SKIN_YELLOW, SKIN_B) + SKIN_TONES * hair;
}

/** A skin's color (skin: lookSkin's) in CIELAB: its L* and b*, and a*, its redness (most in the middle tones). */
export function skinLab(skin: number): [number, number, number] {
  const l = SKIN_LIGHT[0] + ((skin % SKIN_L) / (SKIN_L - 1)) * (SKIN_LIGHT[1] - SKIN_LIGHT[0]);
  const b = SKIN_YELLOW[0] + (Math.floor(skin / SKIN_L) / (SKIN_B - 1)) * (SKIN_YELLOW[1] - SKIN_YELLOW[0]);
  return [l, 8.5 + 3.5 * Math.exp(-(((l - 45) / 20) ** 2)), b];
}

/**
 * How someone of ancestries a and b looks (of one, its skin and hair as measured; of two, their skin between theirs,
 * their hair by both), as one number.
 */
function look(a: number, b: number, rng: Rng): number {
  const w = a === b ? 1 : Math.max(0, Math.min(1, 0.5 + BLEND_SPREAD * normal(rng)));
  const [sa, sb] = [TRAITS[a]!.skin, TRAITS[b]!.skin];
  const l = w * (sa[0] + sa[1] * normal(rng)) + (1 - w) * (sb[0] + sb[1] * normal(rng));
  const y = w * (sa[2] + sa[3] * normal(rng)) + (1 - w) * (sb[2] + sb[3] * normal(rng));
  const g = rng.next();
  const hair = g < WHITE ? HAIR.white : g < WHITE + GRAY ? HAIR.gray : a === b ? pickShare(TRAITS[a]!.hair, rng.next()) : hairOf(a, b, rng);
  return lookOf(l, y, hair);
}

/** Hair from parents of two ancestries (a and b): each one's drawn; red from both; else the darker, mostly. */
function hairOf(a: number, b: number, rng: Rng): number {
  const ha = pickShare(TRAITS[a]!.hair, rng.next()), hb = pickShare(TRAITS[b]!.hair, rng.next());
  const reddish = (h: number) => h === HAIR.red || h === HAIR.auburn;
  if (reddish(ha) && reddish(hb)) return ha === HAIR.red && hb === HAIR.red ? HAIR.red : HAIR.auburn;
  const [dark, light] = DARKNESS.indexOf(ha) <= DARKNESS.indexOf(hb) ? [ha, hb] : [hb, ha];
  const pick = rng.next() < DARKER ? dark : light;
  return reddish(pick) ? (pick === ha ? hb : ha) : pick;
}

/** A standard normal draw (Box–Muller). */
function normal(rng: Rng): number {
  return Math.sqrt(-2 * Math.log(1 - rng.next())) * Math.cos(2 * Math.PI * rng.next());
}

/** The index `r` (0 .. 1) lands on, by shares. */
function pickShare(shares: readonly number[], r: number): number {
  let total = 0;
  for (const s of shares) total += s;
  r *= total;
  for (let k = 0; k < shares.length; k++) if ((r -= shares[k]!) < 0) return k;
  return shares.length - 1;
}
