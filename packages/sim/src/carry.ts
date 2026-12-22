// Who carries a gun, lawfully or not: a loaded handgun on them, today. By who they are and where (in the US;
// elsewhere no one yet):
//
// - Who owns one: a logistic fit on the General Social Survey, 2021–2024 (tools/guns/fit.py: 8,063 respondents; a
//   gun in their home that's theirs; since the 2020 surge in buyers), by sex, census group, rural or not, and census
//   region. A white man in a Northeast city owns one about 29% of the time; in the rural South, 73%; a white woman in
//   a Northeast city, 10%; a Black man in a Southern city, 33%.
// - Who of the owners carries: the same share of every owner, so the nation comes out at the daily carry rate:
//   Rowhani-Rahbar et al. (AJPH 2022, the 2019 National Firearms Survey), about 6 million US adults with a loaded
//   handgun on them every day, of about 255 million. On the person only (a gun kept in the car wasn't asked about):
//   a floor.
// - Who carries one unlawfully (no permit, or not allowed one), on top: the people surveys of owners miss. As their
//   place's murder rate (cellgen's murders.rs: the FBI's, its city's or county's, over the nation's), and far more
//   men than women (men are about 88% of gun murder offenders: FBI Expanded Homicide Data). Calibrated on Chicago
//   (Lanfear, Kirk & Sampson, Science Advances 2024: a representative cohort of Chicagoans, 25 years): about 12.5%
//   of adults carried in the past year (2021), about a quarter of them without a permit, so ~3% unlawfully; a third
//   of those on a given day (a guess: no one's measured how often) is ~1% today, at about 4 times the nation's murder
//   rate. No ages yet (young men carry most), so it's spread over all men.

import type { MixRow } from "./ancestry.ts";
import type { Rng } from "./rng.ts";

/** The share of US adults with a loaded handgun on them today. */
export const CARRY = 6 / 255;

/** Where someone is, as cellgen says of a US block group: rural or not, and its census region (1–4). */
export interface Place {
  rural: boolean;
  region?: number;  // 1 Northeast, 2 Midwest, 3 South, 4 West; none (Puerto Rico): as the Northeast
  murders?: number;  // its city's or county's murder rate over the nation's; none: as the nation's
}

/** Unlawful carrying: the share today at the nation's murder rate (per times it), and by sex (averaging 1). */
const UNLAWFUL = { perMurders: 0.01 / 4.05, man: 1.76, woman: 0.24 };

/** The fit's coefficients (log odds; against a white man, not rural, in the Northeast), and its national ownership. */
const OWN = {
  intercept: -0.913, woman: -1.318, black: -0.709, hispanic: -1.27, other: -1.209, rural: 0.953,
  region: [0, 0, 0.595, 0.942, 0.519],  // by region (1–4); 0: none, as the Northeast
  national: 0.2582,
};

/** The chance someone (a woman or not, of a mix's row: their census group) carries, at `place`; none outside the US. */
export function carryOdds(woman: boolean, row: MixRow, place?: Place): number {
  if (!place) return 0;
  const group = row.hispanic ? OWN.hispanic : row.group === "white" ? 0 : row.group === "black" ? OWN.black : OWN.other;
  const z = OWN.intercept + (woman ? OWN.woman : 0) + group + (place.rural ? OWN.rural : 0) + (OWN.region[place.region ?? 0] ?? 0);
  const lawful = (CARRY / OWN.national) / (1 + Math.exp(-z));
  const unlawful = Math.min(1, UNLAWFUL.perMurders * (place.murders ?? 1) * (woman ? UNLAWFUL.woman : UNLAWFUL.man));
  return 1 - (1 - lawful) * (1 - unlawful);
}

/** Whether someone carries (1) or not (0): carryOdds'. */
export const drawArmed = (rng: Rng, woman: boolean, row: MixRow, place?: Place): number =>
  rng.next() < carryOdds(woman, row, place) ? 1 : 0;
