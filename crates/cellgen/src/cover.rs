//! Polygons onto S2 cells: each polygon covered by cells, large where it's all inside one and down to `level` along
//! its edges (where a cell is its polygon's if its middle is), written as ranges of leaf cell ids, each with the
//! polygon's value. Polygons that share an edge share no cell, so a point is in at most one range (the cells are what
//! a source's polygons become, for looking up by cell: demographics.rs).
//!
//! Each polygon is worked on each cube face its vertices are on, in that face's (s, t) (its edges straight there: at
//! these sizes, metres from the great circles). A cell is tested against only the edges that reach its square (its
//! parent's, narrowed), so most of the work is along the edges, not over the inside.

use crate::s2;

/// Leaf cell id ranges (first, last, inclusive), each with its polygon's value; in no particular order.
#[derive(Default)]
pub struct Ranges {
    pub first: Vec<u64>,
    pub last: Vec<u64>,
    pub value: Vec<u32>,
}

/// The cells covering a polygon (its rings, outer and holes alike, as (lon, lat) degrees: inside by even-odd), down to
/// `level` along its edges, onto `out` as ranges with `value`.
pub fn cover(rings: &[Vec<[f64; 2]>], level: u32, value: u32, out: &mut Ranges) {
    let mut faces = [false; 6];
    for p in rings.iter().flatten() {
        faces[s2::lat_lon_to_face_st(p[1], p[0]).0 as usize] = true;
    }
    for face in (0..6).filter(|&f| faces[f as usize]) {
        // The edges, (s0, t0, s1, t1), on this face.
        let mut edges = Vec::new();
        for ring in rings {
            let st: Vec<[f64; 2]> = ring.iter().map(|p| s2::face_st(face, p[1], p[0])).collect();
            for k in 0..st.len() {
                let (a, b) = (st[k], st[(k + 1) % st.len()]);
                if a != b {
                    edges.push([a[0], a[1], b[0], b[1]]);
                }
            }
        }
        // Start at the level where its box spans a few cells, those the box meets (on the face).
        let (mut lo, mut hi) = ([1.0f64, 1.0], [0.0f64, 0.0]);
        for e in &edges {
            for (s, t) in [(e[0], e[1]), (e[2], e[3])] {
                (lo[0], lo[1], hi[0], hi[1]) =
                    (lo[0].min(s), lo[1].min(t), hi[0].max(s), hi[1].max(t));
            }
        }
        let (lo, hi) = (
            [lo[0].max(0.0), lo[1].max(0.0)],
            [hi[0].min(1.0), hi[1].min(1.0)],
        );
        if lo[0] >= hi[0] || lo[1] >= hi[1] {
            continue;
        }
        let span = (hi[0] - lo[0]).max(hi[1] - lo[1]);
        let start = ((1.0 / span).log2().floor() as u32).min(level);
        let n = (1u64 << start) as f64;
        let all: Vec<u32> = (0..edges.len() as u32).collect();
        let last = |x: f64| ((x * n).floor() as u64).min((1u64 << start) - 1);
        for i in last(lo[0])..=last(hi[0]) {
            for j in last(lo[1])..=last(hi[1]) {
                visit(face, start, i, j, &all, &edges, level, value, out);
            }
        }
    }
}

/// A cell (on `face`, at `lvl`, column i and row j): all inside (no edge reaches it), all out, or split (down to
/// `level`, where its middle decides).
#[allow(clippy::too_many_arguments)]
fn visit(
    face: u32,
    lvl: u32,
    i: u64,
    j: u64,
    near: &[u32],
    edges: &[[f64; 4]],
    level: u32,
    value: u32,
    out: &mut Ranges,
) {
    let n = (1u64 << lvl) as f64;
    let sq = [
        i as f64 / n,
        j as f64 / n,
        (i + 1) as f64 / n,
        (j + 1) as f64 / n,
    ];
    let reach: Vec<u32> = near
        .iter()
        .copied()
        .filter(|&e| crosses(&edges[e as usize], &sq))
        .collect();
    let mid = [(sq[0] + sq[2]) / 2.0, (sq[1] + sq[3]) / 2.0];
    if reach.is_empty() || lvl == level {
        if inside(edges, mid) {
            let id = s2::cell_id(face, mid, lvl);
            let half = (1u64 << (2 * (30 - lvl))) - 1;
            out.first.push(id - half);
            out.last.push(id + half);
            out.value.push(value);
        }
        return;
    }
    for (di, dj) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
        visit(
            face,
            lvl + 1,
            2 * i + di,
            2 * j + dj,
            &reach,
            edges,
            level,
            value,
            out,
        );
    }
}

/// Whether an edge (s0, t0, s1, t1) meets a square (s0, t0, s1, t1): its box does, and the square's corners aren't all
/// on one side of its line.
fn crosses(e: &[f64; 4], sq: &[f64; 4]) -> bool {
    let [x0, y0, x1, y1] = *e;
    if x0.max(x1) < sq[0] || x0.min(x1) > sq[2] || y0.max(y1) < sq[1] || y0.min(y1) > sq[3] {
        return false;
    }
    let side = |x: f64, y: f64| (x1 - x0) * (y - y0) - (y1 - y0) * (x - x0);
    let c = [
        side(sq[0], sq[1]),
        side(sq[2], sq[1]),
        side(sq[2], sq[3]),
        side(sq[0], sq[3]),
    ];
    !(c.iter().all(|&v| v > 0.0) || c.iter().all(|&v| v < 0.0))
}

/// Whether a point is inside the edges (even-odd: a ray to +s crosses an odd number).
fn inside(edges: &[[f64; 4]], [x, y]: [f64; 2]) -> bool {
    let mut odd = false;
    for &[x0, y0, x1, y1] in edges {
        if (y0 > y) != (y1 > y) && x < x0 + (y - y0) / (y1 - y0) * (x1 - x0) {
            odd = !odd;
        }
    }
    odd
}

/// The ranges sorted by first id, those next to each other with the same value merged; and how many leaf cells were
/// claimed twice (polygons overlapping: none, for a source whose polygons tile).
pub fn merged(r: Ranges) -> (Ranges, u64) {
    let mut order: Vec<usize> = (0..r.first.len()).collect();
    order.sort_unstable_by_key(|&k| r.first[k]);
    let (mut out, mut twice) = (Ranges::default(), 0u64);
    for k in order {
        let (first, last, value) = (r.first[k], r.last[k], r.value[k]);
        if let Some(&prev) = out.last.last() {
            if first <= prev {
                twice += prev.min(last) - first + 1;
            }
            if first == prev + 1 && out.value.last() == Some(&value) {
                *out.last.last_mut().unwrap() = last;
                continue;
            }
        }
        out.first.push(first);
        out.last.push(last);
        out.value.push(value);
    }
    (out, twice)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A square, a square beside it (sharing an edge), and a hole in the first: no cell claimed twice, the hole's
    /// middle in neither, each square's middle in its own.
    #[test]
    fn neighbors_and_holes() {
        let sq = |w: f64, s: f64, d: f64| vec![[w, s], [w + d, s], [w + d, s + d], [w, s + d]];
        let mut r = Ranges::default();
        cover(
            &[sq(-105.0, 39.7, 0.02), sq(-104.995, 39.705, 0.01)],
            16,
            1,
            &mut r,
        );
        cover(&[sq(-104.98, 39.7, 0.02)], 16, 2, &mut r);
        let (r, twice) = merged(r);
        assert_eq!(twice, 0);
        let at = |lon: f64, lat: f64| {
            let (face, st) = s2::lat_lon_to_face_st(lat, lon);
            let id = s2::cell_id(face, st, 30);
            let k = r.first.partition_point(|&f| f <= id);
            (k > 0 && r.last[k - 1] >= id).then(|| r.value[k - 1])
        };
        assert_eq!(at(-104.9965, 39.7035), Some(1));
        assert_eq!(at(-104.99, 39.71), None);
        assert_eq!(at(-104.97, 39.71), Some(2));
        assert_eq!(at(-104.9, 39.71), None);
    }
}
