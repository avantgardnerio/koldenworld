// Where a player starts: the URL's camera if it has one, else where they last were (kept in this browser's
// localStorage, written every SAVE_MS while the game runs), else, for a signed-in player new to this browser (or
// ?pick=1, which forgets the last place), a page to pick a place first: a search box (Nominatim, as place-search.ts)
// and a handful of cities around the world, over a promo shot. The game isn't about Denver; this says so before
// anything loads.

import { arrivalHash, geocode } from "./place-search.ts";
import { promoBackground } from "./sign-in.ts";

const KEY = "koldenworld.place";
/** How often the camera is remembered, ms. */
const SAVE_MS = 5000;
/** Arriving at a city: looking north, down at it. */
const YAW = 0, PITCH = -35;

/** Starting points, a few per continent: downtowns, landmarks. */
const CITIES: [name: string, lat: number, lon: number][] = [
  ["Tokyo", 35.6595, 139.7005],
  ["Mumbai", 18.922, 72.8347],
  ["Cairo", 30.0444, 31.2357],
  ["Cape Town", -33.9249, 18.4241],
  ["Paris", 48.8566, 2.3522],
  ["London", 51.5072, -0.1276],
  ["New York", 40.758, -73.9855],
  ["Denver", 39.7444, -104.9896],
  ["São Paulo", -23.5505, -46.6333],
  ["Sydney", -33.8568, 151.2153],
];

/** Where they last were, as a camera URL hash, if this browser remembers. */
export function lastPlace(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** Forgets where they last were (?pick=1). */
export function forgetPlace(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing to forget.
  }
}

let saved = 0;
/** Remembers the camera (its URL hash), at most every SAVE_MS. */
export function rememberPlace(hash: () => string): void {
  const now = Date.now();
  if (now - saved < SAVE_MS) return;
  saved = now;
  try {
    localStorage.setItem(KEY, hash());
  } catch {
    // Storage blocked (a private window, say): they'll pick again next time.
  }
}

/** Shows the picker; resolves once they've picked, with the URL hash set to arrive there. */
export function pickPlace(): Promise<void> {
  return new Promise((resolve) => {
    const screen = document.createElement("div");
    screen.id = "pick-place";
    promoBackground(screen);
    const go = (hash: string) => {
      history.replaceState(null, "", hash);
      screen.remove();
      resolve();
    };

    const title = document.createElement("h1");
    title.textContent = "Where to?";
    const lead = document.createElement("p");
    lead.textContent = "The whole planet is here. Pick a city, or search for any address or place.";

    const form = document.createElement("form");
    const input = document.createElement("input");
    input.type = "search";
    input.placeholder = "An address or place…";
    input.autocomplete = "off";
    const button = document.createElement("button");
    button.textContent = "Go";
    const note = document.createElement("span");
    form.append(input, button, note);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const query = input.value.trim();
      if (!query) return;
      note.textContent = "searching…";
      try {
        const place = await geocode(query);
        if (place) go(arrivalHash(place.lat, place.lon, YAW, PITCH));
        else note.textContent = "not found";
      } catch (err) {
        note.textContent = String(err);
      }
    });

    const cities = document.createElement("div");
    cities.className = "cities";
    for (const [name, lat, lon] of CITIES) {
      const city = document.createElement("button");
      city.textContent = name;
      city.addEventListener("click", () => go(arrivalHash(lat, lon, YAW, PITCH)));
      cities.append(city);
    }

    screen.append(title, lead, form, cities);
    document.body.append(screen);
    input.focus();
  });
}
