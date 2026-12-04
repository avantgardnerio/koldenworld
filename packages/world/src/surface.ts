// The drawn ground's height anywhere on it: a cell's ground mesh (as cellgen
// draws it: roads level across, the ground meeting them) indexed by its
// triangles on a square grid, so what you see is what you stand on. Where
// there's no ground drawn (under a building), none. Pure.

/** Triangles bucketed by their bounds (CSR), `bucket` m square; positions and indices as the mesh's. */
export interface Surface {
  positions: Float32Array;
  indices: Uint32Array;
  bucket: number;
  x0: number;
  y0: number;
  nx: number;
  ny: number;
  start: Uint32Array;
  items: Uint32Array;
}

/** Bucket size, m: at least this, and no more than this many buckets across (a coarse or far tile's ground). */
const BUCKET = 16;
const MAX_BUCKETS = 256;
/** A point this far outside a triangle (m, along its edges' normals) is still on it: on a shared edge, either. */
const EDGE = 1e-3;

/** A ground mesh's surface: positions (x, y, z per vertex, m in its cell's frame) and its triangles' indices. */
export function surface(positions: Float32Array, indices: ArrayLike<number>): Surface {
  const tris = Math.floor(indices.length / 3), idx = Uint32Array.from(indices);
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let v = 0; v < positions.length; v += 3) {
    [x0, y0] = [Math.min(x0, positions[v]!), Math.min(y0, positions[v + 1]!)];
    [x1, y1] = [Math.max(x1, positions[v]!), Math.max(y1, positions[v + 1]!)];
  }
  if (tris === 0 || x0 > x1) {
    return { positions, indices: idx, bucket: BUCKET, x0: 0, y0: 0, nx: 0, ny: 0, start: new Uint32Array(1), items: new Uint32Array(0) };
  }
  const bucket = Math.max(BUCKET, Math.max(x1 - x0, y1 - y0) / MAX_BUCKETS);
  const nx = Math.floor((x1 - x0) / bucket) + 1, ny = Math.floor((y1 - y0) / bucket) + 1;
  const start = new Uint32Array(nx * ny + 1);
  const each = (visit: (bucket: number, t: number) => void) => {
    for (let t = 0; t < tris; t++) {
      let [bx0, by0, bx1, by1] = [Infinity, Infinity, -Infinity, -Infinity];
      for (let k = 0; k < 3; k++) {
        const v = 3 * idx[3 * t + k]!;
        [bx0, by0] = [Math.min(bx0, positions[v]!), Math.min(by0, positions[v + 1]!)];
        [bx1, by1] = [Math.max(bx1, positions[v]!), Math.max(by1, positions[v + 1]!)];
      }
      const [i0, j0] = [Math.floor((bx0 - x0) / bucket), Math.floor((by0 - y0) / bucket)];
      const [i1, j1] = [Math.floor((bx1 - x0) / bucket), Math.floor((by1 - y0) / bucket)];
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) visit(j * nx + i, t);
    }
  };
  each((b) => start[b + 1]!++);
  for (let b = 0; b < nx * ny; b++) start[b + 1]! += start[b]!;
  const fill = start.slice(0, nx * ny), items = new Uint32Array(start[nx * ny]!);
  each((b, t) => { items[fill[b]!++] = t; });
  return { positions, indices: idx, bucket, x0, y0, nx, ny, start, items };
}

/** The surface's height at (x, y) (m in its cell's frame), or NaN where it has no ground. */
export function surfaceHeight(s: Surface, x: number, y: number): number {
  return surfaceAt(s, x, y, (t, h) => h, NaN);
}

/** Which of the surface's triangles is under (x, y), or −1 where it has no ground. */
export function surfaceTriangle(s: Surface, x: number, y: number): number {
  return surfaceAt(s, x, y, (t) => t, -1);
}

/** The first triangle holding (x, y), as `found` makes of it and the height there; `none` without one. */
function surfaceAt<T>(s: Surface, x: number, y: number, found: (t: number, h: number) => T, none: T): T {
  const i = Math.floor((x - s.x0) / s.bucket), j = Math.floor((y - s.y0) / s.bucket);
  if (i < 0 || j < 0 || i >= s.nx || j >= s.ny) return none;
  const p = s.positions, b = j * s.nx + i;
  for (let k = s.start[b]!; k < s.start[b + 1]!; k++) {
    const t = s.items[k]!, [a, c, d] = [3 * s.indices[3 * t]!, 3 * s.indices[3 * t + 1]!, 3 * s.indices[3 * t + 2]!];
    const [ax, ay, cx, cy, dx, dy] = [p[a]!, p[a + 1]!, p[c]!, p[c + 1]!, p[d]!, p[d + 1]!];
    const area = (cx - ax) * (dy - ay) - (dx - ax) * (cy - ay);
    if (area === 0) continue;
    // Barycentric weights, each edge's allowing EDGE m outside it.
    const wc = ((x - ax) * (dy - ay) - (dx - ax) * (y - ay)) / area;
    const wd = ((cx - ax) * (y - ay) - (x - ax) * (cy - ay)) / area;
    const wa = 1 - wc - wd;
    const slack = (len: number) => (EDGE * len) / Math.abs(area);
    if (wa < -slack(Math.hypot(dx - cx, dy - cy)) || wc < -slack(Math.hypot(dx - ax, dy - ay)) || wd < -slack(Math.hypot(cx - ax, cy - ay))) continue;
    return found(t, wa * p[a + 2]! + wc * p[c + 2]! + wd * p[d + 2]!);
  }
  return none;
}
