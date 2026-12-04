//! Roads level across, on a smooth profile along: every road's height along its centerline, by position, for the
//! ground under it (a road's pieces level across, and the ground meeting its edges) and for the road graph the viewer
//! drives and walks on.
//!
//! Along each edge, the drawn ground under its centerline every STEP m at most, averaged over SMOOTH m either way (the
//! lattice's creases and bumps ironed out). Where three or more roads meet, the junction is one height, the average of
//! its roads' heights NODE_SAMPLE m out from it, flat for its first FLAT m (at most a quarter of the edge) and eased
//! into the road's own profile over the next EASE m (at most what's left of its first half); where two meet, the same
//! without the flat. Everything here is local (within about 60 m), so neighboring cells, each with its own graph of the
//! ways around it, agree where they meet. A bridge or a tunnel runs straight between the level roads at its ends (a
//! chain of its edges, by length along it); the ground knows nothing of either.
//!
//! A point takes the height of the nearest centerline (within REACH), interpolated along its segment.

use crate::geom::Metric;
use crate::graph::RoadGraph;
use crate::ways::RoadWays;
use glam::DVec2;

/// Ground samples along a centerline at most this far apart, m.
const STEP: f64 = 4.0;
/// A sample's height: the ground's averaged this far either way along the road, m.
const SMOOTH: f64 = 15.0;
/// A junction's height: its roads' this far out, m.
const NODE_SAMPLE: f64 = 10.0;
/// A junction (three or more roads) stays at its height this far along each road, m (at most a quarter of the edge).
const FLAT: f64 = 10.0;
/// Then eases into the road's own profile over this far, m (at most what's left of its first half).
const EASE: f64 = 40.0;
/// A point's nearest centerline counts this far out, m: past the widest road's pavement, grass and sidewalk.
const REACH: f64 = 40.0;
/// Rounds of settling the heights along chains of bridge or tunnel edges.
const RELAX: usize = 200;
/// Bucket size of the segment index, m.
const BUCKET: f64 = 25.0;

/// Centerline segments with heights at their ends, bucketed (CSR). A bridge's or a tunnel's are only for its deck and
/// what drives on it: the ground knows nothing of them.
pub struct RoadHeights {
    a: Vec<DVec2>,
    b: Vec<DVec2>,
    ha: Vec<f64>,
    hb: Vec<f64>,
    straight: Vec<bool>, // a bridge's or a tunnel's
    edge: Vec<u32>,
    origin: DVec2,
    nx: usize,
    ny: usize,
    start: Vec<u32>,
    items: Vec<u32>,
}

/// Every edge's profile, from `ground` (metres around the cell → m above the ellipsoid: the drawn ground anywhere) and
/// each edge's `structure` (as RoadWays').
pub fn build(
    g: &RoadGraph,
    ways: &RoadWays,
    structure: &[u8],
    metric: &Metric,
    mut ground: impl FnMut(DVec2) -> f64,
) -> RoadHeights {
    let edges = g.edge_count();
    let level = |e: usize| structure[e] == 0;
    // Each edge's centerline, resampled, with distances along it and the ground's smoothed heights.
    let lines: Vec<(Vec<DVec2>, Vec<f64>, Vec<f64>)> = (0..edges)
        .map(|e| {
            let st = &ways.st[g.edge_first[e] as usize..=g.edge_last[e] as usize];
            let line: Vec<DVec2> = st
                .iter()
                .map(|&p| metric.metres(DVec2::from_array(p)))
                .collect();
            let (mut pts, mut along) = (vec![line[0]], vec![0.0]);
            for w in line.windows(2) {
                let len = (w[1] - w[0]).length();
                let k = (len / STEP).ceil().max(1.0) as usize;
                for i in 1..=k {
                    pts.push(w[0] + (w[1] - w[0]) * (i as f64 / k as f64));
                    along.push(along.last().unwrap() + len / k as f64);
                }
            }
            if !level(e) {
                let n = pts.len();
                return (pts, along, vec![f64::NAN; n]);
            }
            let raw: Vec<f64> = pts.iter().map(|&p| ground(p)).collect();
            let smooth = (0..pts.len())
                .map(|i| {
                    let (mut sum, mut count) = (0.0, 0.0);
                    for j in (0..pts.len()).filter(|&j| (along[j] - along[i]).abs() <= SMOOTH) {
                        sum += raw[j];
                        count += 1.0;
                    }
                    sum / count
                })
                .collect();
            (pts, along, smooth)
        })
        .collect();
    // A profile's height at a distance along it.
    let at = |(_, along, h): &(Vec<DVec2>, Vec<f64>, Vec<f64>), s: f64| {
        let i = along.partition_point(|&a| a < s).clamp(1, along.len() - 1);
        let t = ((s - along[i - 1]) / (along[i] - along[i - 1]).max(1e-9)).clamp(0.0, 1.0);
        h[i - 1] + (h[i] - h[i - 1]) * t
    };
    // Each node's height: the average of its level roads' NODE_SAMPLE m out (no further than halfway along).
    let node_h: Vec<f64> = (0..g.node_count())
        .map(|n| {
            let (mut sum, mut count) = (0.0, 0.0);
            for &end in g.ends_at(n) {
                let e = (end / 2) as usize;
                if !level(e) {
                    continue;
                }
                let len = *lines[e].1.last().unwrap();
                let s = NODE_SAMPLE.min(len / 2.0);
                sum += at(&lines[e], if end % 2 == 0 { s } else { len - s });
                count += 1.0;
            }
            if count > 0.0 { sum / count } else { f64::NAN }
        })
        .collect();
    // Nodes only bridges or tunnels reach: between the level roads at the chain's ends, by length (relaxed: each the
    // average of its neighbors along them, weighted by nearness, till it settles).
    let mut node_h = node_h;
    let free: Vec<usize> = (0..g.node_count())
        .filter(|&n| node_h[n].is_nan())
        .collect();
    for _ in 0..RELAX {
        for &n in &free {
            let (mut sum, mut weight) = (0.0, 0.0);
            for &end in g.ends_at(n) {
                let e = (end / 2) as usize;
                let other = if end % 2 == 0 {
                    g.edge_to[e]
                } else {
                    g.edge_from[e]
                } as usize;
                if !level(e) && other != n && !node_h[other].is_nan() {
                    let w = 1.0 / lines[e].1.last().unwrap().max(1.0);
                    sum += w * node_h[other];
                    weight += w;
                }
            }
            if weight > 0.0 {
                node_h[n] = sum / weight;
            }
        }
    }
    // Each level edge's profile pinned to its nodes: flat at a junction, then eased into its own.
    let mut out = RoadHeights {
        a: Vec::new(),
        b: Vec::new(),
        ha: Vec::new(),
        hb: Vec::new(),
        straight: Vec::new(),
        edge: Vec::new(),
        origin: DVec2::ZERO,
        nx: 0,
        ny: 0,
        start: Vec::new(),
        items: Vec::new(),
    };
    for (e, (pts, along, smooth)) in lines.iter().enumerate() {
        let len = *along.last().unwrap();
        let h: Vec<f64> = if level(e) {
            let ends = [g.edge_from[e] as usize, g.edge_to[e] as usize].map(|n| {
                let flat = if g.degree(n) >= 3 {
                    FLAT.min(len / 4.0)
                } else {
                    0.0
                };
                (node_h[n], flat, EASE.min(len / 2.0 - flat).max(0.0))
            });
            // The weight of an end at d m from it: 1 on the flat, falling to 0 over the ease.
            let weight = |d: f64, (_, flat, ease): (f64, f64, f64)| {
                if d <= flat {
                    1.0
                } else if ease > 0.0 {
                    (1.0 - (d - flat) / ease).max(0.0)
                } else {
                    0.0
                }
            };
            along
                .iter()
                .zip(smooth)
                .map(|(&s, &own)| {
                    let (w0, w1) = (weight(s, ends[0]), weight(len - s, ends[1]));
                    w0 * ends[0].0 + w1 * ends[1].0 + (1.0 - w0 - w1) * own
                })
                .collect()
        } else {
            let (h0, h1) = (
                node_h[g.edge_from[e] as usize],
                node_h[g.edge_to[e] as usize],
            );
            along
                .iter()
                .map(|&s| h0 + (h1 - h0) * s / len.max(1e-9))
                .collect()
        };
        for i in 1..pts.len() {
            out.a.push(pts[i - 1]);
            out.b.push(pts[i]);
            out.ha.push(h[i - 1]);
            out.hb.push(h[i]);
            out.straight.push(!level(e));
            out.edge.push(e as u32);
        }
    }
    out.index();
    out
}

impl RoadHeights {
    /// The height of the centerline nearest `p` (metres around the cell), if one is within REACH; on a bridge or in a
    /// tunnel, only for a `deck` (the ground under, over and beside it keeps the terrain's).
    pub fn at(&self, p: DVec2, deck: bool) -> Option<f64> {
        if self.nx == 0 {
            return None;
        }
        let r = (REACH / BUCKET).ceil() as i64;
        let (ci, cj) = (
            ((p.x - self.origin.x) / BUCKET) as i64,
            ((p.y - self.origin.y) / BUCKET) as i64,
        );
        let (mut best, mut best_d) = (None, REACH);
        for j in (cj - r).max(0)..=(cj + r).min(self.ny as i64 - 1) {
            for i in (ci - r).max(0)..=(ci + r).min(self.nx as i64 - 1) {
                let b = j as usize * self.nx + i as usize;
                for &s in &self.items[self.start[b] as usize..self.start[b + 1] as usize] {
                    let (a, d) = (self.a[s as usize], self.b[s as usize] - self.a[s as usize]);
                    let t = ((p - a).dot(d) / d.length_squared().max(1e-12)).clamp(0.0, 1.0);
                    let dist = (a + d * t - p).length();
                    if dist < best_d {
                        best_d = dist;
                        best = Some((s as usize, t));
                    }
                }
            }
        }
        let (s, t) = best?;
        if self.straight[s] && !deck {
            return None;
        }
        let h = self.ha[s] + (self.hb[s] - self.ha[s]) * t;
        (!h.is_nan()).then_some(h)
    }

    /// Every segment's edge, first point and its height.
    pub fn samples(&self) -> impl Iterator<Item = (usize, DVec2, f64)> + '_ {
        (0..self.a.len()).map(|s| (self.edge[s] as usize, self.a[s], self.ha[s]))
    }

    /// Buckets every segment by its bounds.
    fn index(&mut self) {
        let n = self.a.len();
        if n == 0 {
            return;
        }
        let (mut lo, mut hi) = (DVec2::splat(f64::MAX), DVec2::splat(f64::MIN));
        for s in 0..n {
            lo = lo.min(self.a[s]).min(self.b[s]);
            hi = hi.max(self.a[s]).max(self.b[s]);
        }
        self.origin = lo;
        self.nx = ((hi.x - lo.x) / BUCKET) as usize + 1;
        self.ny = ((hi.y - lo.y) / BUCKET) as usize + 1;
        let cells = |s: usize| {
            let (l, h) = (self.a[s].min(self.b[s]) - lo, self.a[s].max(self.b[s]) - lo);
            let (i0, j0, i1, j1) = (
                (l.x / BUCKET) as usize,
                (l.y / BUCKET) as usize,
                (h.x / BUCKET) as usize,
                (h.y / BUCKET) as usize,
            );
            (j0..=j1).flat_map(move |j| (i0..=i1).map(move |i| (i, j)))
        };
        let mut start = vec![0u32; self.nx * self.ny + 1];
        for s in 0..n {
            for (i, j) in cells(s) {
                start[j * self.nx + i + 1] += 1;
            }
        }
        for b in 0..self.nx * self.ny {
            start[b + 1] += start[b];
        }
        let mut fill = start.clone();
        let mut items = vec![0u32; start[self.nx * self.ny] as usize];
        for s in 0..n {
            for (i, j) in cells(s) {
                items[fill[j * self.nx + i] as usize] = s as u32;
                fill[j * self.nx + i] += 1;
            }
        }
        (self.start, self.items) = (start, items);
    }
}

/// Two vertices this close (m) are one: the same point of a boundary two pieces share, cut apart.
const SAME: f64 = 0.002;
/// Pieces meeting directly this far apart in height (m) get a wall between them.
const WALL: f64 = 0.05;

/// Draped ground leveled with something (roads, water): every vertex of a piece it owns (`own`: by kind) at its
/// `height` there, where it has one; then every vertex of the other pieces (but those `keep` leaves be) that's one of
/// those (on its edge; a deck's don't count, it's over the ground) at the same height, so the ground meets it with no
/// step (the rest of the piece slopes to the terrain); but a point of a piece `keep` leaves be (a road, for water)
/// stays where it is in every piece. So where another piece meets it directly at another height (a road against water,
/// or the ground at a point it shares with both: an edge whose ends are both its vertices; pieces share them,
/// Draped::conform), a wall stands between them along that edge (Draped's walls). Returns how many vertices moved,
/// and the most any did, m.
pub fn level(
    d: &mut crate::terrain::Draped,
    metric: &Metric,
    own: impl Fn(u8) -> bool,
    keep: impl Fn(u8) -> bool,
    mut height: impl FnMut(DVec2, bool) -> Option<f64>,
) -> (usize, f64) {
    use std::collections::HashMap;
    let key = |p: DVec2| ((p.x / SAME).round() as i64, (p.y / SAME).round() as i64);
    let mut edge: HashMap<(i64, i64), f64> = HashMap::new();
    let (mut moved, mut most) = (0, 0.0f64);
    let pieces = d.kind.len();
    // The kept pieces' points: no other piece's copy of one moves.
    let mut kept: std::collections::HashSet<(i64, i64)> = std::collections::HashSet::new();
    for p in (0..pieces).filter(|&p| keep(d.kind[p]) && !d.deck[p]) {
        for v in d.start[p] as usize..d.start[p + 1] as usize {
            kept.insert(key(metric.metres(d.st[v])));
        }
    }
    let is_kept =
        |(i, j): (i64, i64)| (-1..=1).any(|a| (-1..=1).any(|b| kept.contains(&(i + a, j + b))));
    for pass in 0..2 {
        for p in 0..pieces {
            let k = d.kind[p];
            if (pass == 0) != own(k) || (pass == 1 && keep(k)) {
                continue;
            }
            for v in d.start[p] as usize..d.start[p + 1] as usize {
                let m = metric.metres(d.st[v]);
                let h = if pass == 0 {
                    let Some(h) = height(m, d.deck[p]) else {
                        continue;
                    };
                    if !d.deck[p] {
                        edge.insert(key(m), h);
                    }
                    h
                } else {
                    let (i, j) = key(m);
                    if is_kept((i, j)) {
                        continue;
                    }
                    let near = (-1..=1).flat_map(|a| (-1..=1).map(move |b| (i + a, j + b)));
                    let Some(h) = near.filter_map(|k| edge.get(&k)).next() else {
                        continue;
                    };
                    *h
                };
                most = most.max((h - d.h[v]).abs());
                moved += 1;
                d.h[v] = h;
            }
        }
    }
    let shared = |m: DVec2| {
        let (i, j) = key(m);
        (-1..=1)
            .flat_map(|a| (-1..=1).map(move |b| (i + a, j + b)))
            .find_map(|k| edge.get(&k).copied())
    };
    for p in (0..pieces).filter(|&p| !own(d.kind[p]) && !d.deck[p]) {
        let ring = d.start[p] as usize..d.start[p + 1] as usize;
        for v in ring.clone() {
            let w = if v + 1 < ring.end { v + 1 } else { ring.start };
            let (Some(hv), Some(hw)) = (
                shared(metric.metres(d.st[v])),
                shared(metric.metres(d.st[w])),
            ) else {
                continue;
            };
            if (hv - d.h[v]).abs().max((hw - d.h[w]).abs()) > WALL {
                d.walls
                    .push(([d.st[v], d.st[w]], [d.h[v], d.h[w]], [hv, hw]));
            }
        }
    }
    (moved, most)
}

/// Draped ground brought to meet something it doesn't own (buildings' pads): every vertex of an `eligible` piece (not a
/// deck) at `height` there, where it has one, except at a point of a piece `keep` leaves be (a road keeps its height
/// where it touches a building). Returns how many vertices moved, and the most any did, m.
pub fn snap(
    d: &mut crate::terrain::Draped,
    metric: &Metric,
    eligible: impl Fn(u8) -> bool,
    keep: impl Fn(u8) -> bool,
    mut height: impl FnMut(DVec2) -> Option<f64>,
) -> (usize, f64) {
    let key = |p: DVec2| ((p.x / SAME).round() as i64, (p.y / SAME).round() as i64);
    let mut kept = std::collections::HashSet::new();
    for p in (0..d.kind.len()).filter(|&p| keep(d.kind[p]) && !d.deck[p]) {
        for v in d.start[p] as usize..d.start[p + 1] as usize {
            kept.insert(key(metric.metres(d.st[v])));
        }
    }
    let (mut moved, mut most) = (0, 0.0f64);
    for p in (0..d.kind.len()).filter(|&p| eligible(d.kind[p]) && !d.deck[p]) {
        for v in d.start[p] as usize..d.start[p + 1] as usize {
            let m = metric.metres(d.st[v]);
            let (i, j) = key(m);
            if (-1..=1).any(|a| (-1..=1).any(|b| kept.contains(&(i + a, j + b)))) {
                continue;
            }
            let Some(h) = height(m) else { continue };
            most = most.max((h - d.h[v]).abs());
            moved += 1;
            d.h[v] = h;
        }
    }
    (moved, most)
}
