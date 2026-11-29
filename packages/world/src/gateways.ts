// The world's ways in: airfields and sea ports, one table for the whole globe
// (cellgen's gateways.rs writes it: /world/gateways-v1.arrow), by column.
// Read once; searched in place (a few tens of thousands of rows).

import { readTable } from "./arrow-util.ts";

/** What a gateway is, by its kind (as cellgen's KINDS). */
export const GATEWAY_KINDS = ["small_airport", "medium_airport", "large_airport", "seaplane_base", "port"] as const;
export type GatewayKind = (typeof GATEWAY_KINDS)[number];
export const GATEWAY = { small: 0, medium: 1, large: 2, seaplane: 3, port: 4 } as const;

export interface Gateways {
  count: number;
  kind: Uint8Array;
  name: string[];
  country: string[];  // ISO 3166-1 alpha-2
  lat: Float64Array;  // degrees
  lon: Float64Array;
}

/** The table, from its Arrow file's bytes. */
export function gatewaysFromArrow(bytes: Uint8Array): Gateways {
  const { table } = readTable(bytes, "gateways");
  const col = (name: string) => {
    const c = table.getChild(name);
    if (!c) throw new Error(`gateways: missing column ${name}`);
    return c;
  };
  const count = table.numRows, names = col("name"), countries = col("country");
  return {
    count,
    kind: Uint8Array.from(col("kind").toArray() as Uint8Array),
    name: Array.from({ length: count }, (_, i) => String(names.get(i))),
    country: Array.from({ length: count }, (_, i) => String(countries.get(i))),
    lat: Float64Array.from(col("lat").toArray() as Float64Array),
    lon: Float64Array.from(col("lon").toArray() as Float64Array),
  };
}

/** m between two points on the globe (a sphere, near enough). */
export function greatCircle(lat0: number, lon0: number, lat1: number, lon1: number): number {
  const r = Math.PI / 180, dlat = (lat1 - lat0) * r, dlon = (lon1 - lon0) * r;
  const a = Math.sin(dlat / 2) ** 2 + Math.cos(lat0 * r) * Math.cos(lat1 * r) * Math.sin(dlon / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * A gateway between `near` and `far` m from (lat, lon), of one of `kinds` (GATEWAY values), drawn by `r` (0..1): its
 * row, or −1 if there's none.
 */
export function gatewayAround(g: Gateways, lat: number, lon: number, near: number, far: number, kinds: readonly number[], r: number): number {
  const found: number[] = [];
  // A box first (cheap), then the distance.
  const dlat = far / 111_000, dlon = far / (111_000 * Math.max(0.05, Math.cos((lat * Math.PI) / 180)));
  for (let i = 0; i < g.count; i++) {
    if (Math.abs(g.lat[i]! - lat) > dlat || Math.abs(((g.lon[i]! - lon + 540) % 360) - 180) > dlon || !kinds.includes(g.kind[i]!)) continue;
    const d = greatCircle(lat, lon, g.lat[i]!, g.lon[i]!);
    if (d > near && d < far) found.push(i);
  }
  return found.length ? found[Math.floor(r * found.length)]! : -1;
}
