//! Water lies flat: its level anywhere is the lowest raw elevation (FABDEM, whose Copernicus source flattens lakes,
//! steps rivers down and sets the sea to 0) at the points of a fixed 1″ grid that are in water, within REACH of it,
//! each raised SLOPE m per m away (so a river's level still falls along it). The lattice the ground is draped on is too
//! coarse for that: across a river its points near the shore sit on the banks, and the water would rise to them; and a
//! water area as mapped often reaches up its banks past the water the elevation sees. Only water's grid points count,
//! so the ground below a dam can't pull a reservoir down. A fixed grid, so every cell finds the same level at the same
//! place (given the water around it, loaded past the cell by more than REACH). Where no water's grid point is near (a
//! stream narrower than the grid), the lowest of any within NEAR.

use crate::clip::UNITS;
use crate::geom::Metric;
use crate::s2;
use clipper2_rust::Paths64;
use glam::DVec2;
use std::collections::HashMap;

/// How far around a point its water's level is looked for, m.
const REACH: f64 = 300.0;
/// How much a level rises per m away from where it's read, m.
const SLOPE: f64 = 0.002;
/// Without water's grid points near: the lowest of any within this, m.
const NEAR: f64 = 45.0;
/// The grid: 1″ (FABDEM's spacing), in degrees.
const STEP: f64 = 1.0 / 3600.0;
/// Bucket size of the water's grid points and of the shoreline's edges, m.
const BUCKET: f64 = 50.0;

/// The water's grid points around a cell (in metres around it, with their elevations), bucketed; and the elevation.
pub struct WaterLevels<F> {
    height: F,
    face: u32,
    metric: Metric,
    origin: DVec2,
    nx: usize,
    ny: usize,
    start: Vec<u32>,
    at: Vec<DVec2>,
    h: Vec<f64>,
    read: HashMap<(i64, i64), f64>,
    shore: Vec<Vec<[DVec2; 2]>>, // the shoreline's edges, bucketed by rows from origin
}

/// The water's nonzero winding at a point: its shoreline's edges (by row) crossing the ray to its right.
fn winding(edges: &[Vec<[DVec2; 2]>], lo: DVec2, p: DVec2) -> i32 {
    let r = (((p.y - lo.y) / BUCKET).max(0.0) as usize).min(edges.len() - 1);
    let mut winding = 0;
    for [a, b] in &edges[r] {
        if (a.y <= p.y) != (b.y <= p.y) {
            let x = a.x + (p.y - a.y) / (b.y - a.y) * (b.x - a.x);
            if x > p.x {
                winding += if b.y > a.y { 1 } else { -1 };
            }
        }
    }
    winding
}

impl<F: Fn(f64, f64) -> f64> WaterLevels<F> {
    /// The grid points in `water` (Clipper paths, metres around the cell as clip.rs, nonzero) within `square` (s0, t0,
    /// s1, t1 on `face`) grown by REACH; `height` the raw elevation (degrees lat, lon → m above the ellipsoid).
    pub fn new(
        height: F,
        water: &Paths64,
        face: u32,
        square: [f64; 4],
        metric: &Metric,
    ) -> WaterLevels<F> {
        // The square grown by REACH, in metres, and the shoreline's edges in it, bucketed by rows.
        let corners = [[0, 1], [2, 1], [2, 3], [0, 3]]
            .map(|[a, b]| metric.metres(DVec2::new(square[a], square[b])));
        let lo = corners
            .iter()
            .fold(DVec2::splat(f64::MAX), |m, &c| m.min(c))
            - REACH;
        let hi = corners
            .iter()
            .fold(DVec2::splat(f64::MIN), |m, &c| m.max(c))
            + REACH;
        let rows = ((hi.y - lo.y) / BUCKET) as usize + 1;
        let mut edges: Vec<Vec<[DVec2; 2]>> = vec![Vec::new(); rows];
        for path in water {
            for k in 0..path.len() {
                let (p, q) = (&path[k], &path[(k + 1) % path.len()]);
                let (a, b) = (
                    DVec2::new(p.x as f64, p.y as f64) / UNITS,
                    DVec2::new(q.x as f64, q.y as f64) / UNITS,
                );
                let (y0, y1) = (a.y.min(b.y).max(lo.y), a.y.max(b.y).min(hi.y));
                if y0 > y1 {
                    continue;
                }
                let (r0, r1) = (
                    ((y0 - lo.y) / BUCKET) as usize,
                    ((y1 - lo.y) / BUCKET) as usize,
                );
                for row in &mut edges[r0..=r1.min(rows - 1)] {
                    row.push([a, b]);
                }
            }
        }
        let inside = |p: DVec2| winding(&edges, lo, p) != 0;
        // The grid points over the grown square (by its corners' lat/lon bounds), those in water kept.
        let ll = |m: DVec2| {
            let (lat, lon) = s2::st_to_lat_lon(face, metric.st(m).to_array());
            [lat, lon]
        };
        let bounds = [lo, DVec2::new(hi.x, lo.y), hi, DVec2::new(lo.x, hi.y)].map(ll);
        let (lat0, lat1) = bounds
            .iter()
            .fold((f64::MAX, f64::MIN), |(a, b), c| (a.min(c[0]), b.max(c[0])));
        let (lon0, lon1) = bounds
            .iter()
            .fold((f64::MAX, f64::MIN), |(a, b), c| (a.min(c[1]), b.max(c[1])));
        let (mut at, mut h) = (Vec::new(), Vec::new());
        for i in (lat0 / STEP).floor() as i64..=(lat1 / STEP).ceil() as i64 {
            for j in (lon0 / STEP).floor() as i64..=(lon1 / STEP).ceil() as i64 {
                let (lat, lon) = (i as f64 * STEP, j as f64 * STEP);
                let m = metric.metres(DVec2::from_array(s2::face_st(face, lat, lon)));
                if m.cmplt(lo).any() || m.cmpgt(hi).any() || !inside(m) {
                    continue;
                }
                at.push(m);
                h.push(height(lat, lon));
            }
        }
        // Bucketed (CSR).
        let (nx, ny) = (((hi.x - lo.x) / BUCKET) as usize + 1, rows);
        let bucket =
            |m: DVec2| ((m.y - lo.y) / BUCKET) as usize * nx + ((m.x - lo.x) / BUCKET) as usize;
        let mut start = vec![0u32; nx * ny + 1];
        for &m in &at {
            start[bucket(m) + 1] += 1;
        }
        for b in 0..nx * ny {
            start[b + 1] += start[b];
        }
        let mut fill = start.clone();
        let (mut sorted_at, mut sorted_h) = (vec![DVec2::ZERO; at.len()], vec![0.0; at.len()]);
        for (k, &m) in at.iter().enumerate() {
            let b = bucket(m);
            sorted_at[fill[b] as usize] = m;
            sorted_h[fill[b] as usize] = h[k];
            fill[b] += 1;
        }
        WaterLevels {
            height,
            face,
            metric: *metric,
            origin: lo,
            nx,
            ny,
            start,
            at: sorted_at,
            h: sorted_h,
            read: HashMap::new(),
            shore: edges,
        }
    }

    /// Whether `m` (metres around the cell, within REACH of it) is in the water.
    pub fn wet(&self, m: DVec2) -> bool {
        winding(&self.shore, self.origin, m) != 0
    }

    /// The water's level at `m` (metres around the cell), m above the ellipsoid.
    pub fn at(&mut self, m: DVec2) -> f64 {
        let r = (REACH / BUCKET).ceil() as i64;
        let (ci, cj) = (
            ((m.x - self.origin.x) / BUCKET) as i64,
            ((m.y - self.origin.y) / BUCKET) as i64,
        );
        let mut low = f64::INFINITY;
        for j in (cj - r).max(0)..=(cj + r).min(self.ny as i64 - 1) {
            for i in (ci - r).max(0)..=(ci + r).min(self.nx as i64 - 1) {
                let b = j as usize * self.nx + i as usize;
                for k in self.start[b] as usize..self.start[b + 1] as usize {
                    let d = (self.at[k] - m).length();
                    if d <= REACH {
                        low = low.min(self.h[k] + SLOPE * d);
                    }
                }
            }
        }
        if low.is_finite() {
            low
        } else {
            self.lowest_near(m)
        }
    }

    /// The lowest elevation at any grid point within NEAR of `m`.
    fn lowest_near(&mut self, m: DVec2) -> f64 {
        let (lat, lon) = s2::st_to_lat_lon(self.face, self.metric.st(m).to_array());
        let (dlat, dlon) = (
            NEAR / 111_320.0,
            NEAR / (111_320.0 * lat.to_radians().cos().max(0.01)),
        );
        let mut low = f64::INFINITY;
        for i in ((lat - dlat) / STEP).ceil() as i64..=((lat + dlat) / STEP).floor() as i64 {
            for j in ((lon - dlon) / STEP).ceil() as i64..=((lon + dlon) / STEP).floor() as i64 {
                let (y, x) = (
                    (i as f64 * STEP - lat) / dlat,
                    (j as f64 * STEP - lon) / dlon,
                );
                if x * x + y * y > 1.0 {
                    continue;
                }
                let height = &self.height;
                let h = *self
                    .read
                    .entry((i, j))
                    .or_insert_with(|| height(i as f64 * STEP, j as f64 * STEP));
                low = low.min(h);
            }
        }
        if low.is_finite() {
            low
        } else {
            (self.height)(lat, lon)
        }
    }
}
