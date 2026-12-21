// The car radio's stations, and which one a person listens to: each car's owner has one (traffic.ts), on when the
// player takes their car. The stations are the radio's library's (tools/radio/library.py's STATIONS, by id, in its
// dial order); the viewer finds each one's songs in the library by id. A person's station is drawn at even odds for
// now; next, odds by who they are (their ancestry, age, faith, where they live: GSS, Pew, the local dial).

import type { Rng } from "./rng.ts";

export const STATIONS = [
  "rap-en", "rnb-en", "pop-en", "country-en", "outlaw-country-en", "bluegrass-en", "classic-rock-en", "alt-rock-en",
  "classic-soul-en", "ska-en", "latin-urban-es", "regional-mexican-es", "zentropy-en",
] as const;
/** A station index meaning the radio's off. */
export const RADIO_OFF = STATIONS.length;

/** The station someone listens to (an index into STATIONS). */
export const drawStation = (rng: Rng): number => rng.int(STATIONS.length);
