// Ways there (the phone's directions): the shortest way along the streets of
// the loaded fine cells, from one point to another, their road graphs joined
// where cells share an OSM node. A* over the nodes, by length, the straight
// line to the goal its estimate. Driving keeps to one-ways; on foot any road
// goes either way. From the node nearest the start to the node nearest the
// goal: a route is the edges between, each with its direction, by cell; its
// line is drawn afresh in the view frame each time (routeLine), so it keeps
// up as the frame moves.

import type { RoadGraph } from "@game/world";

/** A loaded fine cell's roads, and its frame → the view frame. */
export interface RouteCell {
  roads?: RoadGraph;
  model: Float32Array;
}

/** The way: its edges in order, each a cell's (cells[cell]) edge travelled dir (+1 from → to). */
export interface Route {
  cells: RouteCell[];
  cell: Int32Array;
  edge: Int32Array;
  dir: Int8Array;
}

/** The shortest way from `from` to `to` (view frame) along the cells' roads, or undefined if there's none. */
export function findRoute(cells: readonly RouteCell[], from: readonly [number, number], to: readonly [number, number], driving: boolean): Route | undefined {
  // The nodes, one per OSM node (shared by cells where they meet), where they are now; the arcs out of each.
  const index = new Map<number, number>(), xs: number[] = [], ys: number[] = [];
  const arcFrom: number[] = [], arcTo: number[] = [], arcCell: number[] = [], arcEdge: number[] = [], arcDir: number[] = [], arcLen: number[] = [];
  const node = (c: number, g: RoadGraph, n: number) => {
    const id = g.nodes.osmId[n]!;
    let k = index.get(id);
    if (k === undefined) {
      const m = cells[c]!.model, [x, y] = [g.nodes.x[n]!, g.nodes.y[n]!];
      index.set(id, (k = xs.length));
      xs.push(m[0]! * x + m[4]! * y + m[12]!);
      ys.push(m[1]! * x + m[5]! * y + m[13]!);
    }
    return k;
  };
  cells.forEach((cell, c) => {
    const g = cell.roads;
    if (!g) return;
    for (let e = 0; e < g.edges.count; e++) {
      const [a, b] = [node(c, g, g.edges.from[e]!), node(c, g, g.edges.to[e]!)];
      const arc = (u: number, v: number, dir: number) => {
        arcFrom.push(u); arcTo.push(v); arcCell.push(c); arcEdge.push(e); arcDir.push(dir); arcLen.push(g.edges.length[e]!);
      };
      if (!driving || g.edges.lanesFwd[e]! > 0) arc(a, b, 1);
      if (!driving || g.edges.lanesBack[e]! > 0) arc(b, a, -1);
    }
  });
  const n = xs.length;
  if (n === 0) return undefined;
  // Arcs by the node they leave (CSR).
  const start = new Int32Array(n + 1), order = new Int32Array(arcFrom.length);
  for (const u of arcFrom) start[u + 1]!++;
  for (let u = 0; u < n; u++) start[u + 1]! += start[u]!;
  const fill = start.slice(0, n);
  for (let k = 0; k < arcFrom.length; k++) order[fill[arcFrom[k]!]!++] = k;
  const nearest = (p: readonly [number, number]) => {
    let best = 0, bd = Infinity;
    for (let k = 0; k < n; k++) {
      const d = (xs[k]! - p[0]) ** 2 + (ys[k]! - p[1]) ** 2;
      if (d < bd) [best, bd] = [k, d];
    }
    return best;
  };
  const [s, goal] = [nearest(from), nearest(to)];
  // A*: g so far, the arc in, a heap of (f, node).
  const g = new Float64Array(n).fill(Infinity), via = new Int32Array(n).fill(-1), done = new Uint8Array(n);
  const h = (k: number) => Math.hypot(xs[k]! - xs[goal]!, ys[k]! - ys[goal]!);
  const heap = new Heap();
  g[s] = 0;
  heap.push(h(s), s);
  while (heap.size > 0) {
    const u = heap.pop();
    if (done[u]) continue;
    done[u] = 1;
    if (u === goal) break;
    for (let j = start[u]!; j < start[u + 1]!; j++) {
      const k = order[j]!, v = arcTo[k]!, d = g[u]! + arcLen[k]!;
      if (d >= g[v]!) continue;
      g[v] = d;
      via[v] = k;
      heap.push(d + h(v), v);
    }
  }
  if (goal !== s && via[goal] === -1) return undefined;
  const arcs: number[] = [];
  for (let v = goal; v !== s; v = arcFrom[via[v]!]!) arcs.push(via[v]!);
  arcs.reverse();
  return {
    cells: [...cells], cell: Int32Array.from(arcs, (k) => arcCell[k]!), edge: Int32Array.from(arcs, (k) => arcEdge[k]!),
    dir: Int8Array.from(arcs, (k) => arcDir[k]!),
  };
}

/** The route's line, in the view frame now: x, y interleaved, start to finish. */
export function routeLine(r: Route): Float64Array {
  const out: number[] = [];
  for (let i = 0; i < r.edge.length; i++) {
    const cell = r.cells[r.cell[i]!]!, g = cell.roads!, m = cell.model, e = r.edge[i]!;
    const [p0, p1] = [g.edges.pointStart[e]!, g.edges.pointStart[e + 1]! - 1];
    const n = p1 - p0;
    for (let k = i === 0 ? 0 : 1; k <= n; k++) {
      const p = r.dir[i]! > 0 ? p0 + k : p1 - k, [x, y] = [g.points[2 * p]!, g.points[2 * p + 1]!];
      out.push(m[0]! * x + m[4]! * y + m[12]!, m[1]! * x + m[5]! * y + m[13]!);
    }
  }
  return Float64Array.from(out);
}

/**
 * How far (m) a point is from a line (x, y interleaved), how much of the line is left past the nearest point on it,
 * and that rest of it (from the nearest point on: the part behind them gone).
 */
export function alongLine(line: Float64Array, x: number, y: number): { off: number; left: number; ahead: Float64Array } {
  if (line.length < 4) return { off: line.length ? Math.hypot(line[0]! - x, line[1]! - y) : Infinity, left: 0, ahead: line };
  let off = Infinity, at = 0, total = 0, seg = 0, px = line[0]!, py = line[1]!;
  for (let k = 0; k + 3 < line.length; k += 2) {
    const [ax, ay, bx, by] = [line[k]!, line[k + 1]!, line[k + 2]!, line[k + 3]!], len = Math.hypot(bx - ax, by - ay);
    const t = len > 0 ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / (len * len))) : 0;
    const [qx, qy] = [ax + (bx - ax) * t, ay + (by - ay) * t], d = Math.hypot(qx - x, qy - y);
    if (d < off) [off, at, seg, px, py] = [d, total + t * len, k, qx, qy];
    total += len;
  }
  const ahead = new Float64Array(line.length - seg);
  ahead.set([px, py]);
  ahead.set(line.subarray(seg + 2), 2);
  return { off, left: total - at, ahead };
}

/** A min-heap of (key, value) pairs. */
class Heap {
  private keys: number[] = [];
  private values: number[] = [];
  get size(): number {
    return this.keys.length;
  }
  push(key: number, value: number): void {
    const { keys, values } = this;
    let i = keys.length;
    keys.push(key);
    values.push(value);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p]! <= key) break;
      [keys[i], values[i]] = [keys[p]!, values[p]!];
      i = p;
    }
    [keys[i], values[i]] = [key, value];
  }
  /** The value with the least key, taken out. */
  pop(): number {
    const { keys, values } = this, top = values[0]!, key = keys.pop()!, value = values.pop()!;
    const n = keys.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i, mk = key;
        if (l < n && keys[l]! < mk) [m, mk] = [l, keys[l]!];
        if (r < n && keys[r]! < mk) m = r;
        if (m === i) break;
        [keys[i], values[i]] = [keys[m]!, values[m]!];
        i = m;
      }
      [keys[i], values[i]] = [key, value];
    }
    return top;
  }
}
