// Go to any address or place: "/" opens a search box, Enter looks the text up with Photon (Komoot's geocoder over
// OpenStreetMap, made to be called from the browser; Nominatim refuses the game's site) and moves the camera there by
// setting the URL hash, which the viewer already follows. Esc closes the box. Keys typed into it stay out of the
// viewer's own key handling (WASD, V, G…), which listens on the window.

/** Height to arrive at, m above the ellipsoid: terrain is only known in Colorado so far (ground 0 elsewhere), so high
 * enough to be above Denver (~1,600 m) and still close enough to see a city at sea level. */
export const ARRIVAL_HEIGHT = 2500;
const PHOTON = "https://photon.komoot.io/api/";

/**
 * Adds the search box. `heading` gives the camera's current yaw and pitch (degrees) to keep on arrival; `letGo` lets
 * go of the mouse for typing. Returns what opens it.
 */
export function attachPlaceSearch(heading: () => [yaw: number, pitch: number], letGo: () => void): () => void {
  const form = document.createElement("form");
  form.id = "place-search";
  form.hidden = true;
  const input = document.createElement("input");
  input.type = "search";
  input.placeholder = "Go to an address or place…";
  input.autocomplete = "off";
  const note = document.createElement("span");
  form.append(input, note);
  document.body.append(form);

  const open = () => {
    letGo();
    form.hidden = false;
    note.textContent = "";
    input.select();
    input.focus();
  };
  const close = () => {
    form.hidden = true;
    input.blur();
  };

  addEventListener("keydown", (e) => {
    if (e.code !== "Slash" || !form.hidden || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    open();
  });
  // Typing in the box mustn't fly the camera: stop keys before they reach the window's listeners.
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.code === "Escape") close();
  });
  input.addEventListener("keyup", (e) => e.stopPropagation());

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const query = input.value.trim();
    if (!query) return;
    note.textContent = "searching…";
    try {
      const place = await geocode(query);
      if (!place) {
        note.textContent = "not found";
        return;
      }
      location.hash = arrivalHash(place.lat, place.lon, ...heading());
      note.textContent = place.name;
      setTimeout(close, 1500);
    } catch (err) {
      note.textContent = String(err);
    }
  });
  return open;
}

/** The first place Photon finds for some text, or null; its name as an address (name, street, city, country). */
export async function geocode(query: string): Promise<{ lat: number; lon: number; name: string } | null> {
  const url = `${PHOTON}?limit=1&q=${encodeURIComponent(query)}`;
  const response = await fetch(url, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(`Photon answered ${response.status}`);
  const { features } = (await response.json()) as {
    features: { geometry: { coordinates: [number, number] }; properties: Record<string, string | undefined> }[];
  };
  const place = features[0];
  if (!place) return null;
  const p = place.properties, [lon, lat] = place.geometry.coordinates;
  const street = [p.housenumber, p.street].filter(Boolean).join(" ");
  const name = [p.name, street, p.city ?? p.state, p.country].filter((s, k, all) => s && all.indexOf(s) === k).join(", ");
  return { lat, lon, name };
}

/** The camera's URL hash for arriving over a place, looking `yaw` (from north) and `pitch` (degrees). */
export function arrivalHash(lat: number, lon: number, yaw: number, pitch: number): string {
  return `#${lat.toFixed(7)},${lon.toFixed(7)},${ARRIVAL_HEIGHT},${yaw.toFixed(1)},${pitch.toFixed(1)}`;
}
