//! A cell, built: from its roads, water, buildings and terrain in the cell files and elevation data, to its ground as
//! GPU buffers in Arrow (and a fine cell's other tables).
//!
//! 1. The road graph of every way around the cell, each node's ends sorted counterclockwise, and its faces.
//! 2. Regions (every block, with the road pieces inside it as holes, and the cell around the network), each split into
//!    pavement, grass, sidewalk and lot by Clipper offsets of each road side to its own widths (clip.rs).
//! 3. Markings cut out of the pavement (asphalt, yellow, white), and water, which road wins against; in a fine cell,
//!    no ground under buildings standing on it (their walls and floors cover it), cut from grass and lots.
//! 4. The kinds and the buildings partitioning the cell's square, checked: their sum is the square and nothing is
//!    left uncovered.
//! 5. The terrain lattice's heights, the ground cut by its triangles and draped (terrain.rs), the roads leveled across
//!    on smooth profiles and the ground meeting their edges (road_heights.rs), and triangulated into buffers in the
//!    cell's ENU frame (mesh.rs), checked against the cell's own area at the ground's height. The road graph for the
//!    viewer gets the same heights.

use crate::building_inputs::{self, BuildingInputs};
use crate::pois::PoiInputs;
use crate::polygon::MADE;
use crate::ways::{ROAD_CLASSES, RoadWays};
use crate::{
    aeroways, building_table, buildings, clip, crossings, draw, elevation, faces, geodesy, geom,
    graph, ground_arrow, landcover_arrow, markings, mesh, poi_table, polygon, road_heights,
    road_table, s2, simplify, terrain, terrain_arrow, water, water_levels, ways, widths,
};
use clipper2_rust::{
    EndType, FillRule, JoinType, Path64, Paths64, difference_64, inflate_paths_64, intersect_64,
    union_subjects_64,
};
use glam::DVec2;
use std::path::Path;
use std::time::Instant;

/// The kinds a road owns (KINDS up to this one): pavement, its markings, its grass and its sidewalks.
const ROAD_KINDS: u8 = 4;
/// Water's kind (KINDS).
const WATER: u8 = 6;
/// The kinds of ground, in material order.
pub const KINDS: [&str; 13] = [
    "asphalt", "yellow", "white", "grass", "sidewalk", "lot", "water", "runway", "taxiway",
    "apron", "forest", "rock", "snow",
];
/// Where open ground (lot) becomes forest, rock or snow (landcover.rs): kinds of their own, in KINDS order.
const COVERS: mesh::Covers = mesh::Covers {
    lot: 5,
    forest: 10,
    rock: 11,
    snow: 12,
    deck: 9,
};
const COLORS: [[u8; 3]; 13] = [
    [72, 72, 76],
    [232, 190, 40],
    [240, 240, 236],
    [104, 150, 72],
    [196, 194, 186],
    [126, 170, 92],
    [64, 120, 190],
    [164, 166, 170],
    [125, 128, 134],
    [143, 145, 150],
    [62, 98, 58],
    [134, 124, 110],
    [238, 240, 244],
];
/// How closely round water ends and bends follow their arcs, m, at full detail.
const ARC_TOLERANCE: f64 = 0.05;
/// Terrain lattice squares across a cell (TERRAIN_N in the TS): ~34 m apart, about FABDEM's 1″ (~31 m north–south),
/// so the lattice holds what the elevation has and no more.
pub const TERRAIN_N: usize = 32;
/// Bump when the ground, terrain, points of interest or massing tables change for the same input (built cells are
/// kept in S3 by this, ROAD_GRAPH_VERSION and BUILDINGS_VERSION).
pub const GROUND_VERSION: u32 = 18;
/// A bridge's deck may dip this far under the ground, or a tunnel rise this far over it, m, NEAR_END m from its ends.
const SLACK: f64 = 3.0;
const NEAR_END: f64 = 20.0;
/// A tunnel is this far under the ground (but near its ends), m.
const COVER: f64 = 1.0;

/// A cell: its cube face, its (s, t) square, its token.
#[derive(Clone)]
pub struct Cell {
    pub face: u32,
    pub level: u32,
    pub square: [f64; 4],
    pub token: String,
}

/// What a build draws: everything (the default), or less, for coarser tiers.
#[derive(Clone)]
pub struct Options {
    /// Roads of this class and above (an index into ROAD_CLASSES, most important first); None: every road.
    pub min_class: Option<u8>,
    /// Road lines thinned to within this many metres before building (Douglas–Peucker); 0: every point.
    pub simplify: f64,
    /// Terrain lattice squares across the cell: TERRAIN_N, or fewer for a coarser ground.
    pub terrain: usize,
    pub markings: bool,
    pub sidewalks: bool,
    /// Roads and airports at all (the far tier has neither: too thin to see).
    pub roads: bool,
    pub airports: bool,
    /// Waterways narrower than this, m, left out (water areas always in).
    pub min_waterway: f64,
}

/// The coarse tier: tiles at this level (about 9 km across), drawn where fine cells aren't loaded.
pub const COARSE_LEVEL: u32 = 10;
/// The far tier: tiles at this level (about 70 km across), drawn where coarse tiles aren't: terrain, land cover, lakes
/// and big rivers.
pub const FAR_LEVEL: u32 = 7;

impl Options {
    /// What a cell at `level` draws: everything at the cells' level (13); at the coarse tier the residential streets
    /// and up (not service roads), simplified to 2 m, on a 32-square lattice, without markings or sidewalks; at the far
    /// tier (and above) no roads or airports, water simplified to 20 m (waterways 15 m wide and up), on a 128-square
    /// lattice.
    pub fn for_level(level: u32) -> Options {
        if level > COARSE_LEVEL {
            return Options::default();
        }
        let coarse = Options {
            min_class: ROAD_CLASSES
                .iter()
                .position(|c| *c == "residential")
                .map(|i| i as u8),
            simplify: 2.0,
            terrain: 32,
            markings: false,
            sidewalks: false,
            ..Options::default()
        };
        if level > FAR_LEVEL {
            return coarse;
        }
        Options {
            simplify: 20.0,
            terrain: 128,
            roads: false,
            airports: false,
            min_waterway: 15.0,
            ..coarse
        }
    }
}

impl Default for Options {
    fn default() -> Options {
        Options {
            min_class: None,
            simplify: 0.0,
            terrain: TERRAIN_N,
            markings: true,
            sidewalks: true,
            roads: true,
            airports: true,
            min_waterway: 0.0,
        }
    }
}

/// A built cell: its ground tables as Arrow bytes, and a line per stage.
pub struct Built {
    pub ground: Vec<u8>,
    pub triangles: Vec<u8>,
    pub terrain: Vec<u8>, // terrain.arrow: the lattice the ground is draped on, for what stands on it
    pub landcover: Vec<u8>, // landcover.arrow: WorldCover's trees, grass and crops on a grid (landcover_arrow.rs)
    pub fine_buildings: Option<Vec<u8>>, // a fine cell's buildings.arrow (building_table.rs)
    pub fine_pois: Option<Vec<u8>>, // a fine cell's pois.arrow (poi_table.rs)
    pub fine_graph: Option<(Vec<u8>, Vec<u8>)>, // a fine cell's nodes.arrow and edges.arrow (road_table.rs)
    pub buildings: Option<(Vec<u8>, Vec<u8>)>, // coarse tiles: the massing, as buildings.arrow and buildings_triangles.arrow
    pub log: Vec<String>,
}

impl Cell {
    /// The level-13 cell at a point.
    pub fn at(lat: f64, lon: f64) -> Cell {
        let (face, st) = s2::lat_lon_to_face_st(lat, lon);
        let square = s2::cell_square(st, s2::CELL_LEVEL);
        Cell {
            face,
            level: s2::CELL_LEVEL,
            square,
            token: s2::token(s2::cell_id(face, st, s2::CELL_LEVEL)),
        }
    }

    /// A cell by token, at any level, or None if it isn't one.
    pub fn from_token(token: &str) -> Option<Cell> {
        let (face, square) = s2::cell_from_token(token)?;
        let level = (-(square[2] - square[0]).log2()).round() as u32;
        let id = s2::cell_id(
            face,
            [(square[0] + square[2]) / 2.0, (square[1] + square[3]) / 2.0],
            level,
        );
        (s2::token(id) == token).then(|| Cell {
            face,
            level,
            square,
            token: token.to_string(),
        })
    }

    /// Whether the cell holds a point (as the TS cellFromLatLon at its level).
    pub fn owns(&self, lon: f64, lat: f64) -> bool {
        let (face, st) = s2::lat_lon_to_face_st(lat, lon);
        face == self.face
            && s2::cell_id(face, st, self.level)
                == s2::cell_id(self.face, self.center(), self.level)
    }

    /// The cell's frame (as the TS cellFrame): east-north-up at its center, on the ellipsoid.
    pub fn frame(&self) -> geodesy::Frame {
        let (lat, lon) = s2::st_to_lat_lon(self.face, self.center());
        geodesy::Frame::at(lat, lon, 0.0)
    }

    /// A lon/lat box around the cell's corners, grown by a margin in metres, as the TS cellBox (the TS cell server
    /// loaded a cell's inputs over cellBox(cell, 300)).
    pub fn cell_box(&self, margin_m: f64) -> [f64; 4] {
        let [s0, t0, s1, t1] = self.square;
        let corners =
            [[s0, t0], [s1, t0], [s1, t1], [s0, t1]].map(|st| s2::st_to_lat_lon(self.face, st));
        let lat = s2::st_to_lat_lon(self.face, self.center()).0;
        let d_lat = margin_m / 110_574.0;
        let d_lon =
            margin_m / (111_320.0 * f64::max(0.01, (lat * std::f64::consts::PI / 180.0).cos()));
        let (lats, lons) = (corners.map(|c| c.0), corners.map(|c| c.1));
        let min = |v: [f64; 4]| v.into_iter().fold(f64::INFINITY, f64::min);
        let max = |v: [f64; 4]| v.into_iter().fold(f64::NEG_INFINITY, f64::max);
        [
            min(lons) - d_lon,
            f64::max(-90.0, min(lats) - d_lat),
            max(lons) + d_lon,
            f64::min(90.0, max(lats) + d_lat),
        ]
    }

    /// The lon/lat box everything for the cell is loaded from: its square and a quarter of a cell further each way.
    pub fn load_box(&self) -> [f64; 4] {
        let cell = self.square;
        let m = 0.25 * (cell[2] - cell[0]);
        let view = [cell[0] - m, cell[1] - m, cell[2] + m, cell[3] + m];
        s2::lat_lon_bounds(self.face, view, 0.001)
    }

    pub fn center(&self) -> [f64; 2] {
        [
            (self.square[0] + self.square[2]) / 2.0,
            (self.square[1] + self.square[3]) / 2.0,
        ]
    }
}

/// What a cell is built from: its roads, water and heights, and a coarse tile's buildings.
pub struct Inputs {
    ways: RoadWays,
    water: water::Water,
    aeroways: aeroways::Aeroways,
    heights: Heights,
    buildings: Option<buildings::Buildings>,
    fine_buildings: Option<BuildingInputs>, // a fine cell's, for its buildings table
    fine_pois: Option<PoiInputs>,           // a fine cell's, for its points of interest table
    fine_graph: Option<road_table::Graph>, // a fine cell's road graph, cut and kept, not yet draped
}

/// An error that can cross an await (loading runs concurrently).
pub type LoadError = Box<dyn std::error::Error + Send + Sync>;

impl Inputs {
    /// From the cell files (local::load_box, under local::cells_dir) and the elevation data under `data`: the box's
    /// OSM extracted once, each kind kept as its old Postgres query did (boxes.rs). A far tile has no OSM, terrain only: reading
    /// 70 km of cell files for a few wide rivers and lakes takes seconds (a water-only file per level-6 cell, from the
    /// splitter, would bring them back cheaply). Every tier gets the sea (local::load_sea), open sea included, where
    /// there are no cell files at all. Blocking (reads files and decodes them).
    pub fn from_files(c: &Cell, options: &Options) -> Result<Inputs, LoadError> {
        let bbox = c.load_box();
        let osm = if c.level > FAR_LEVEL {
            crate::local::load_box(bbox)?
        } else {
            None
        };
        let x = osm.as_ref().map(crate::extract::extract);
        let (ways, mut water, aeroways, buildings) = match (&osm, &x) {
            (Some(osm), Some(x)) => (
                if options.roads {
                    RoadWays::from_extracted(osm, x, bbox)
                } else {
                    RoadWays::empty()
                },
                water::Water::from_extracted(osm, x, bbox, options.min_waterway),
                if options.airports {
                    aeroways::Aeroways::from_extracted(osm, x, bbox)
                } else {
                    aeroways::Aeroways::empty()
                },
                (c.level == COARSE_LEVEL)
                    .then(|| buildings::from_extracted(osm, x, bbox, |lon, lat| c.owns(lon, lat))),
            ),
            // A far tile, or no files for the box (open sea): nothing on it but the sea.
            _ => (
                RoadWays::empty(),
                water::Water::empty(),
                aeroways::Aeroways::empty(),
                (c.level == COARSE_LEVEL).then(buildings::Buildings::default),
            ),
        };
        water.add_rings(&crate::local::load_sea(bbox)?);
        // A fine cell's buildings, with the parts that replace outlines wherever they are (a load over the outlines'
        // reach), and the heights over every cell they reach into, whole: they're draped on those cells' lattices.
        //
        // The road graph likewise: the roads in the TS cell box and every road sharing a node with them (the OSM over
        // their reach has them all), cut and kept by midpoint here, so the heights cover every cell its edges cross.
        let mut region = bbox;
        let mut grow = |lon: f64, lat: f64| {
            let (face, st) = s2::lat_lon_to_face_st(lat, lon);
            let whole = s2::lat_lon_bounds(face, s2::cell_square(st, c.level), 0.001);
            region = [
                region[0].min(whole[0]),
                region[1].min(whole[1]),
                region[2].max(whole[2]),
                region[3].max(whole[3]),
            ];
        };
        let (fine_buildings, fine_graph) = match (&osm, &x) {
            (Some(osm), Some(x)) if c.level == s2::CELL_LEVEL => {
                let graph_box = c.cell_box(300.0);
                let [b, r] = [building_inputs::reach(x, bbox), ways::reach(x, graph_box)];
                let reach = [
                    b[0].min(r[0]),
                    b[1].min(r[1]),
                    b[2].max(r[2]),
                    b[3].max(r[3]),
                ];
                let wider = (reach != bbox)
                    .then(|| crate::local::load_box(reach))
                    .transpose()?
                    .flatten();
                let wider_x = wider.as_ref().map(crate::extract::extract);
                let (osm, x) = match (&wider, &wider_x) {
                    (Some(o), Some(x)) => (o, x),
                    _ => (osm, x),
                };
                let b = BuildingInputs::from_extracted(osm, x, bbox);
                for &[lon, lat] in &b.shape.lonlat {
                    grow(lon, lat);
                }
                let frame = c.frame();
                let g = road_table::build(
                    &RoadWays::with_touching(osm, x, graph_box),
                    |lon, lat| c.owns(lon, lat),
                    &frame,
                );
                // Every ~50 m along each edge: a long straight piece crosses cells between its points.
                for e in 0..g.from.len() {
                    let pts = &g.points[g.point_start[e] as usize..g.point_start[e + 1] as usize];
                    for w in pts.windows(2) {
                        let (a, b) = (w[0].map(f64::from), w[1].map(f64::from));
                        let steps = ((a[0] - b[0]).hypot(a[1] - b[1]) / 50.0).ceil().max(1.0);
                        for k in 0..=steps as usize {
                            let t = k as f64 / steps;
                            let [lon, lat] =
                                frame.lon_lat(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
                            grow(lon, lat);
                        }
                    }
                }
                (Some(b), Some(g))
            }
            _ => (None, None),
        };
        let heights = elevation::Elevation::region(region).map_err(|e| e.to_string())?;
        Ok(Inputs {
            ways,
            water,
            aeroways,
            heights: Heights::Dem(heights),
            buildings,
            fine_pois: fine_buildings.is_some().then(|| match (&osm, &x) {
                // In the TS cell box (inside the load box: the TS loaded every input there).
                (Some(osm), Some(x)) => PoiInputs::from_extracted(osm, x, c.cell_box(300.0)),
                _ => PoiInputs::default(),
            }),
            fine_buildings,
            fine_graph,
        })
    }

    /// Fixed ways (every one of them, whatever the cell), no water, no buildings, and flat terrain `height` m above
    /// the ellipsoid: for tests and fixtures, no database or elevation data needed.
    pub fn fixture(ways: &RoadWays, height: f64, c: &Cell) -> Inputs {
        Inputs {
            ways: ways.clone(),
            water: water::Water::empty(),
            aeroways: aeroways::Aeroways::empty(),
            heights: Heights::Flat(height),
            buildings: (c.level == COARSE_LEVEL).then(buildings::Buildings::default),
            fine_buildings: None,
            fine_pois: None,
            fine_graph: None,
        }
    }
}

/// Ground heights: the elevation data, or flat.
enum Heights {
    Dem(elevation::Elevation),
    Flat(f64),
}

impl Heights {
    fn height(&self, lat: f64, lon: f64) -> f64 {
        match self {
            Heights::Dem(e) => e.height(lat, lon),
            Heights::Flat(h) => *h,
        }
    }

    fn missing(&self) -> usize {
        match self {
            Heights::Dem(e) => e.missing.get(),
            Heights::Flat(_) => 0,
        }
    }
}

/// Builds a cell from its inputs. With `pictures`, also draws cell.png, heights.png, draped.png and mesh.png there.
pub fn build(
    inputs: Inputs,
    c: &Cell,
    options: &Options,
    pictures: Option<&Path>,
) -> Result<Built, Box<dyn std::error::Error>> {
    let (face, cell) = (c.face, c.square);
    let mut log = Vec::new();
    let nonzero = FillRule::NonZero;

    // 1. Every way around the cell (a quarter of a cell further each way), every node onto its face.
    let started = Instant::now();
    let Inputs {
        mut ways,
        water,
        aeroways,
        heights,
        buildings: owned,
        fine_buildings,
        fine_pois,
        fine_graph,
    } = inputs;
    if let Some(min) = options.min_class {
        ways = ways.keep(|w| ways.class[w] <= min);
    }
    if !options.roads {
        ways = ways.keep(|_| false);
    }
    if !options.sidewalks {
        ways.sidewalks.fill(0);
    }
    ways.st = ways
        .lonlat
        .iter()
        .map(|&[lon, lat]| s2::face_st(face, lat, lon))
        .collect();
    let metric = s2::cell_metric(face, cell);
    let points = ways.node_id.len();
    if options.simplify > 0.0 {
        ways = simplify::simplify(&ways, &metric, options.simplify);
    }
    log.push(format!(
        "water: {} waterway lines ({:.0}–{:.0} m wide), {} area rings",
        water.width.len(),
        water.width.iter().copied().fold(f64::INFINITY, f64::min),
        water.width.iter().copied().fold(0.0, f64::max),
        water.ring_start.len().saturating_sub(1)
    ));
    let (water, aeroways) = if options.simplify > 0.0 {
        (
            simplify::simplify_water(&water, face, &metric, options.simplify),
            simplify::simplify_aeroways(&aeroways, face, &metric, options.simplify),
        )
    } else {
        (water, aeroways)
    };
    let (ways, crossed) = crossings::split(&ways);
    let mut graph = graph::build_graph(&ways);
    let angles = graph::sort_ends_by_angle(&mut graph, &ways);
    let faces = faces::trace_faces(&graph);
    let polygons: Vec<polygon::Polygon> = (0..faces.count())
        .map(|f| faces.polygon(f, &graph, &ways))
        .collect();
    // Euler's formula, V − E + F = 2 per connected piece, holds where the roads are a planar map (a road over another
    // with no shared node, a bridge, breaks it; harmless in 2D).
    let euler = graph.node_count() as i64 - graph.edge_count() as i64 + faces.count() as i64;
    log.push(format!(
        "graph in {:.0?}: {} ways, {} nodes, {} edges, {} faces; Euler {euler} for {} pieces; {angles:?}; \
         {points} points, {} after simplifying; {} crossings split, {} touching left",
        started.elapsed(),
        ways.osm_id.len(),
        graph.node_count(),
        graph.edge_count(),
        faces.count(),
        graph.component_count(),
        ways.node_id.len() - crossed.split * 2,
        crossed.split,
        crossed.touching
    ));
    // Bridges and tunnels as OSM tags them, only where the terrain agrees; else roads on the ground like any other. By
    // edge: a crossing (an overpass, an underpass) is a node, a junction on the ground (for now), so of a bridge over a
    // road and a river, the stretch over the river can stay a bridge. A bridge only over water (for now: not over a road
    // or a dry gully), its deck straight between the level roads at its edge's ends, over the ground all along (within
    // SLACK, near its ends); a tunnel under it by COVER (near its ends, within SLACK over it).
    // Over water, the ground is the water's level (as drawn), not the lattice's banks and bed.
    let mut structure: Vec<u8> = (0..graph.edge_count())
        .map(|e| ways.structure[graph.edge_way[e] as usize])
        .collect();
    let arc = options.simplify.max(ARC_TOLERANCE);
    let all_water = water.paths(face, &metric, arc);
    let mut levels = water_levels::WaterLevels::new(
        |lat, lon| heights.height(lat, lon),
        &all_water,
        face,
        cell,
        &metric,
    );
    let (kept, dropped) = {
        let mut ground = Ground::new(
            |lat, lon| heights.height(lat, lon),
            c.level,
            options.terrain,
        );
        let mut at = |m: DVec2| {
            let (lat, lon) = s2::st_to_lat_lon(face, metric.st(m).to_array());
            ground.at(lat, lon)
        };
        let roads = road_heights::build(&graph, &ways, &structure, &metric, &mut at);
        let (mut ok, mut wet) = (
            vec![true; graph.edge_count()],
            vec![false; graph.edge_count()],
        );
        for (e, p, h) in roads.samples() {
            if structure[e] == 0 || !ok[e] {
                continue;
            }
            wet[e] |= levels.wet(p);
            let ends = [graph.edge_first[e], graph.edge_last[e]]
                .map(|i| metric.metres(DVec2::from_array(ways.st[i as usize])));
            let near = ends.iter().any(|&q| (p - q).length() <= NEAR_END);
            let gh = if levels.wet(p) { levels.at(p) } else { at(p) };
            ok[e] = match structure[e] {
                1 => h >= gh - if near { SLACK } else { 0.0 },
                _ => h <= gh + if near { SLACK } else { -COVER },
            };
        }
        let (mut kept, mut dropped) = ([0; 2], [0; 2]);
        for e in 0..graph.edge_count() {
            if structure[e] == 0 {
                continue;
            }
            ok[e] &= structure[e] != 1 || wet[e];
            let k = structure[e] as usize - 1;
            if ok[e] {
                kept[k] += 1;
            } else {
                dropped[k] += 1;
                structure[e] = 0;
            }
        }
        (kept, dropped)
    };
    log.push(format!(
        "structures: {} bridge and {} tunnel edges as tagged; {} bridge and {} tunnel edges on the ground",
        kept[0], kept[1], dropped[0], dropped[1]
    ));

    // 2. Regions: every block, with the road pieces inside it (their outside faces) as holes, and the cell around the
    // network (its outer edge no road), with the network's outside as a hole.
    let started = Instant::now();
    let components = graph.components();
    let piece = |f: usize| components[graph.edge_from[(faces.darts(f)[0] / 2) as usize] as usize];
    let is_block = |f: usize| polygons[f].signed_area() > 0.0;
    let mut holes_of: Vec<Vec<&polygon::Polygon>> = vec![Vec::new(); faces.count()];
    let mut around: Vec<&polygon::Polygon> = Vec::new();
    for f in (0..faces.count()).filter(|&f| !is_block(f)) {
        // The innermost block of another piece this one lies in, if any.
        let probe = polygons[f].positions().next().ok_or("empty face")?;
        let host = (0..faces.count())
            .filter(|&b| is_block(b) && piece(b) != piece(f) && polygons[b].contains(probe))
            .min_by(|&a, &b| {
                polygons[a]
                    .signed_area()
                    .total_cmp(&polygons[b].signed_area())
            });
        match host {
            Some(b) => holes_of[b].push(&polygons[f]),
            None => around.push(&polygons[f]),
        }
    }
    // Whether a block's bounding box overlaps the cell's square (vertices alone miss a block round a corner).
    let in_cell = |p: &polygon::Polygon| {
        let (lo, hi) = p.positions().fold((DVec2::MAX, DVec2::MIN), |(lo, hi), q| {
            (lo.min(q), hi.max(q))
        });
        lo.x <= cell[2] && hi.x >= cell[0] && lo.y <= cell[3] && hi.y >= cell[1]
    };
    let mut regions: Vec<clip::Region> = (0..faces.count())
        .filter(|&f| is_block(f))
        .map(|f| clip::Region {
            outer: clip::Outer::Road(&polygons[f]),
            holes: std::mem::take(&mut holes_of[f]),
        })
        .filter(|r| matches!(r.outer, clip::Outer::Road(p) if in_cell(p)) || !r.holes.is_empty())
        .collect();
    regions.push(clip::Region {
        outer: clip::Outer::Cell,
        holes: around,
    });
    let square = clip::square(cell, &metric);
    let dart_widths = widths::dart_widths(&graph, &ways);
    let grounds: Vec<clip::Ground> = regions
        .iter()
        .map(|r| clip::ground(r, &square, &metric, &dart_widths))
        .collect();
    let off = grounds
        .iter()
        .filter(|g| {
            let [b, pav, gr, sw, lot] = g.areas;
            (b - (pav + gr + sw + lot)).abs() > 0.01
        })
        .count();
    let known = grounds
        .iter()
        .fold([0, 0], |k, g| [k[0] + g.known[0], k[1] + g.known[1]]);
    log.push(format!(
        "ground in {:.0?}: {} regions, {off} not adding up; ids known on {} of {} vertices",
        started.elapsed(),
        regions.len(),
        known[0],
        known[1]
    ));

    // 3. Markings, cut out of the pavement where they're not in a junction zone; then water, which road (asphalt,
    // markings, sidewalk: bridges keep their walks) wins against, taking what it covers of grass and lots.
    let started = Instant::now();
    let merge = |k: usize| -> Paths64 {
        grounds
            .iter()
            .flat_map(|g| g.parts[k].iter().cloned())
            .collect()
    };
    let pavement = union_subjects_64(&merge(0), nonzero);
    let (lo, hi) = clip::square_bounds(&square);
    let near = |p: DVec2| {
        p.x >= lo.x - 50.0 && p.x <= hi.x + 50.0 && p.y >= lo.y - 50.0 && p.y <= hi.y + 50.0
    };
    let half_width: Vec<f64> = (0..graph.edge_count())
        .map(|e| dart_widths[2 * e][0].max(dart_widths[2 * e + 1][0]))
        .collect();
    let (yellow, white) = if options.markings {
        let zones = markings::junction_zones(&graph, &ways, &metric, &half_width, near);
        let lines = markings::lines(&graph, &ways, &metric, near);
        let markable = difference_64(&pavement, &zones, nonzero);
        let yellow = intersect_64(
            &union_subjects_64(&lines.yellow, nonzero),
            &markable,
            nonzero,
        );
        let white = difference_64(
            &intersect_64(
                &union_subjects_64(&lines.white, nonzero),
                &markable,
                nonzero,
            ),
            &yellow,
            nonzero,
        );
        (yellow, white)
    } else {
        (Paths64::new(), Paths64::new())
    };
    let asphalt = difference_64(
        &pavement,
        &union_subjects_64(&[yellow.clone(), white.clone()].concat(), nonzero),
        nonzero,
    );
    let sidewalk = merge(2);
    let road = union_subjects_64(
        &[
            asphalt.clone(),
            yellow.clone(),
            white.clone(),
            sidewalk.clone(),
        ]
        .concat(),
        nonzero,
    );
    // Airports: road wins (service roads cross aprons), then runways over taxiways over aprons.
    let [runway, taxiway, apron] = aeroways.paths(face, &metric, arc);
    let mut taken = road.clone();
    let [runway, taxiway, apron] = [runway, taxiway, apron].map(|kind| {
        let mine = difference_64(&intersect_64(&kind, &square, nonzero), &taken, nonzero);
        taken = union_subjects_64(&[taken.clone(), mine.clone()].concat(), nonzero);
        mine
    });
    // Water takes what airports don't, under roads too. A road over water, and every bridge (its strip, kerb to
    // sidewalk, either side of its centerline), is a deck over the ground, its pieces apart from the ground's; the land
    // under a bridge is lot. Buildings on the ground take what's left of road, airports and water (their walls and
    // floors cover it: no ground drawn under them); grass and lots the rest.
    let airports = union_subjects_64(
        &[runway.clone(), taxiway.clone(), apron.clone()].concat(),
        nonzero,
    );
    let water = difference_64(
        &intersect_64(&all_water, &square, nonzero),
        &airports,
        nonzero,
    );
    // Each bridge's or tunnel's strip (structure 1, 2), kerb to sidewalk either side of its centerline.
    let strips = |kind: u8| -> Paths64 {
        let strips: Paths64 = (0..graph.edge_count())
            .filter(|&e| structure[e] == kind)
            .flat_map(|e| {
                let line: Path64 = ways.st
                    [graph.edge_first[e] as usize..=graph.edge_last[e] as usize]
                    .iter()
                    .map(|&p| clip::point(metric.metres(DVec2::from_array(p)), MADE))
                    .collect();
                let half = (0..2)
                    .map(|s| dart_widths[2 * e + s].iter().sum::<f64>())
                    .fold(0.0, f64::max);
                inflate_paths_64(
                    &vec![line],
                    half * clip::UNITS,
                    JoinType::Round,
                    EndType::Butt,
                    4.0,
                    arc * clip::UNITS,
                )
            })
            .collect();
        intersect_64(&union_subjects_64(&strips, nonzero), &square, nonzero)
    };
    let bridges = strips(1);
    // A tunnel is under the hill: no road over it, the ground there grass (at its portals, the road ends against it).
    let tunnels = difference_64(&strips(2), &bridges, nonzero);
    let [asphalt, yellow, white, sidewalk] =
        [&asphalt, &yellow, &white, &sidewalk].map(|k| difference_64(k, &tunnels, nonzero));
    let taken = difference_64(&taken, &tunnels, nonzero);
    let under = union_subjects_64(&[water.clone(), bridges.clone()].concat(), nonzero);
    let over = |k: &Paths64| intersect_64(k, &under, nonzero);
    let decks = [
        over(&asphalt),
        over(&yellow),
        over(&white),
        Paths64::new(),
        over(&sidewalk),
    ];
    let [asphalt, yellow, white, sidewalk] =
        [&asphalt, &yellow, &white, &sidewalk].map(|k| difference_64(k, &under, nonzero));
    let covered = union_subjects_64(
        &[difference_64(&taken, &bridges, nonzero), water.clone()].concat(),
        nonzero,
    );
    let buildings = match &fine_buildings {
        Some(b) => difference_64(
            &intersect_64(&b.footprints(face, &metric), &square, nonzero),
            &covered,
            nonzero,
        ),
        None => Paths64::new(),
    };
    let covered = union_subjects_64(&[covered, buildings.clone()].concat(), nonzero);
    let grass = difference_64(
        &difference_64(&[merge(1), tunnels].concat(), &covered, nonzero),
        &bridges,
        nonzero,
    );
    let lots = difference_64(
        &difference_64(&[merge(3), bridges.clone()].concat(), &covered, nonzero),
        &grass,
        nonzero,
    );

    // 4. The check: every kind and the buildings summing to the square with nothing uncovered, so nothing overlapping.
    let kinds = [
        &asphalt, &yellow, &white, &grass, &sidewalk, &lots, &water, &runway, &taxiway, &apron,
    ];
    let [sum, uncovered] = clip::tally(&square, &[&kinds[..], &[&buildings]].concat());
    let square_m2 = clip::area(&square);
    let areas: Vec<String> = KINDS
        .iter()
        .zip(&kinds)
        .map(|(n, k)| format!("{n} {:.0}", clip::area(k)))
        .chain(std::iter::once(format!(
            "buildings {:.0}",
            clip::area(&buildings)
        )))
        .collect();
    log.push(format!(
        "kinds in {:.0?}: {} = {sum:.2} m²; square {square_m2:.2} m²; uncovered {uncovered:.3} m², overlapping at most {:.3} m²",
        started.elapsed(),
        areas.join(" + "),
        uncovered + (sum - square_m2).abs()
    ));

    // 5. Terrain heights on the lattice, the ground draped on its triangles, and the buffers.
    let started = Instant::now();
    let n = options.terrain;
    let rim = rim_heights(|lat, lon| heights.height(lat, lon), face, cell, n);
    let terrain = terrain::Terrain::new(n, lattice(&rim, n), cell);
    let mut draped = terrain.cut(&kinds, &metric);
    let lost = (0..kinds.len())
        .map(|k| (clip::area(kinds[k]) - terrain.area(&draped, k as u8, &metric)).abs())
        .fold(0.0, f64::max);
    draped.append(terrain.cut(&decks.each_ref(), &metric), true);
    let conformed = draped.conform(&metric);
    // Roads level across on smooth profiles, on the drawn ground here and in the neighbors (the ways reach past the
    // cell); their pieces (pavement, markings, grass, sidewalk) at their heights, and the ground meeting their edges.
    let roads = {
        let mut ground = Ground::new(|lat, lon| heights.height(lat, lon), c.level, n);
        road_heights::build(&graph, &ways, &structure, &metric, |m| {
            let (lat, lon) = s2::st_to_lat_lon(face, metric.st(m).to_array());
            ground.at(lat, lon)
        })
    };
    let (leveled, most) = road_heights::level(
        &mut draped,
        &metric,
        |k| k <= ROAD_KINDS,
        |_| false,
        |m, deck| roads.at(m, deck),
    );
    // Buildings on the ground on their pads (the ground averaged around them), the ground (but roads and water) meeting
    // them there: cut into a slope or filled under it, so none floats or sinks.
    let (padded, steepest) = match &fine_buildings {
        Some(b) => {
            let mut ground = Ground::new(|lat, lon| heights.height(lat, lon), c.level, n);
            let pads = b.pads(face, &metric, |lat, lon| ground.at(lat, lon));
            road_heights::snap(
                &mut draped,
                &metric,
                |k| k > ROAD_KINDS && k != WATER,
                |k| k <= ROAD_KINDS,
                |m| pads.at(m),
            )
        }
        None => (0, 0.0),
    };
    // Water flat at its level, and the ground (but roads) meeting its shore.
    let (watered, deepest) = {
        road_heights::level(
            &mut draped,
            &metric,
            |k| k == WATER,
            |k| k <= ROAD_KINDS,
            |m, _| Some(levels.at(m)),
        )
    };
    let (wet_lo, wet_hi) = (0..draped.kind.len())
        .filter(|&p| draped.kind[p] == WATER)
        .flat_map(|p| draped.start[p] as usize..draped.start[p + 1] as usize)
        .fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), v| {
            (a.min(draped.h[v]), b.max(draped.h[v]))
        });
    let mesh = mesh::build(&draped, &terrain, &rim, face, cell, c.level, &COVERS);
    let (flat, cell_m2) = mesh_check(&mesh, &terrain, face, cell);
    log.push(format!(
        "terrain and mesh in {:.0?}: {} heights ({} without data), {} pieces (area lost at most {lost:.3} m² a kind), {conformed} vertices put into neighbors' edges, \
         {leveled} vertices leveled with the roads (moved at most {most:.2} m), {padded} with buildings' pads (at \
         most {steepest:.2} m), {watered} with the water (at most \
         {deepest:.2} m; the water {wet_lo:.1}–{wet_hi:.1} m up), {} vertices, {} triangles ({} failed); \
         top-down {flat:.2} m², the cell at the ground's height {cell_m2:.2} m²",
        started.elapsed(),
        terrain.heights.len(),
        heights.missing(),
        draped.kind.len(),
        mesh.positions.len(),
        mesh.indices.len() / 3,
        mesh.failed
    ));

    let center = s2::st_to_lat_lon(face, c.center());
    let (ground, triangles) = ground_arrow::encode(&mesh, &KINDS, &c.token, center)?;
    let terrain_table = terrain_arrow::encode(&terrain.heights, n, &c.token)?;
    let started = Instant::now();
    let landcover = landcover_arrow::build(c)?;
    log.push(format!("land cover in {:.0?}", started.elapsed()));

    // 6. A fine cell's buildings table, its points of interest assigned to its rows, then the buildings draped on the
    // drawn ground (this cell's lattice and its neighbors').
    let (fine_buildings, fine_pois) = match (&fine_buildings, &fine_pois) {
        (Some(b), Some(p)) => {
            let started = Instant::now();
            let frame = c.frame();
            let table = building_table::build(b, |lon, lat| c.owns(lon, lat), &frame);
            let pois = poi_table::build(p, &table, &frame);
            let mut ground = Ground::new(|lat, lon| heights.height(lat, lon), c.level, n);
            let table = building_table::drape(table, &frame, |lat, lon| ground.at(lat, lon));
            log.push(format!(
                "fine buildings in {:.0?}: {} rows from {} inputs, on {} cells' lattices; {} of {} points of interest in them",
                started.elapsed(),
                table.osm_id.len(),
                b.osm_id.len(),
                ground.lattices.len(),
                pois.osm_id.len(),
                p.osm_id.len()
            ));
            (
                Some(building_table::encode(&table, &c.token, {
                    // The country at the cell's center, for its houses' style; a build without it is still a build.
                    let (lat, lon) = s2::st_to_lat_lon(c.face, c.center());
                    crate::demographics::country(lat, lon).unwrap_or_else(|e| {
                        log.push(format!("no country: {e}"));
                        None
                    })
                })?),
                Some(poi_table::encode(&pois, &c.token)?),
            )
        }
        _ => (None, None),
    };
    // And its road graph, on the same ground.
    let fine_graph = match fine_graph {
        Some(g) => {
            let started = Instant::now();
            let mut ground = Ground::new(|lat, lon| heights.height(lat, lon), c.level, n);
            let (edges, before) = (g.from.len(), g.points.len());
            let mut g = road_table::drape(g, &c.frame(), |lat, lon| {
                let m = metric.metres(DVec2::from_array(s2::face_st(face, lat, lon)));
                roads.at(m, true).unwrap_or_else(|| ground.at(lat, lon))
            });
            // Who lives along each edge (none known: as anywhere, the viewer's default).
            match crate::demographics::people(&g.points, &g.point_start, &c.frame()) {
                Ok((mix, mixes)) => {
                    log.push(format!(
                        "people: {} mixes along {} edges",
                        mixes.len(),
                        mix.len()
                    ));
                    (g.mix, g.mixes) = (mix, mixes);
                }
                Err(e) => log.push(format!("people: none ({e})")),
            }
            log.push(format!(
                "road graph in {:.0?}: {} nodes, {edges} edges, {before} points draped as {} (lattice crossings added), \
                 on {} cells' lattices",
                started.elapsed(),
                g.node_osm.len(),
                g.points.len(),
                ground.lattices.len()
            ));
            Some(road_table::encode(&g, &c.token)?)
        }
        None => None,
    };

    // 7. Coarse tiles: the buildings as massing.
    let buildings = match &owned {
        Some(b) => {
            let started = Instant::now();
            let simple = simplify::simplify_buildings(b, face, &metric, buildings::SIMPLIFY);
            let m = buildings::massing(
                &simple,
                face,
                &metric,
                buildings::GAP,
                buildings::OUTLINE,
                c.level,
            );
            let prisms = buildings::extrude(&m, &terrain, &metric, face, cell);
            log.push(format!(
                "buildings in {:.0?}: {} buildings, {} massing rings, {} vertices, {} triangles ({} roofs failed)",
                started.elapsed(),
                b.osm_id.len(),
                m.paths.len(),
                prisms.positions.len(),
                prisms.indices.len() / 3,
                prisms.failed
            ));
            Some(ground_arrow::encode(
                &prisms,
                &["wall", "roof"],
                &c.token,
                center,
            )?)
        }
        None => None,
    };

    if let Some(dir) = pictures {
        std::fs::create_dir_all(dir)?;
        let polys: Vec<Vec<polygon::Polygon>> =
            kinds.iter().map(|k| clip::from_paths(k, &metric)).collect();
        let fills: Vec<(Vec<&polygon::Polygon>, [u8; 3])> = polys
            .iter()
            .zip(COLORS)
            .map(|(ps, c)| (ps.iter().collect(), c))
            .collect();
        let margin = 0.02 * (cell[2] - cell[0]);
        let frame = draw::View {
            view: [
                cell[0] - margin,
                cell[1] - margin,
                cell[2] + margin,
                cell[3] + margin,
            ],
            cell,
            size: 4096,
        };
        draw::draw_png(&fills, &frame, dir.join("cell.png").to_str().ok_or("path")?)?;
        let spacing = DVec2::new(
            metric.to_m.col(0).length() * (cell[2] - cell[0]),
            metric.to_m.col(1).length() * (cell[3] - cell[1]),
        ) / n as f64;
        draw::draw_heights(
            &terrain.heights,
            n,
            spacing.x,
            dir.join("heights.png").to_str().ok_or("path")?,
        )?;
        draw::draw_draped(
            &draped,
            &COLORS,
            |tri| terrain.light(tri, spacing),
            &frame,
            dir.join("draped.png").to_str().ok_or("path")?,
        )?;
        draw::draw_mesh(
            &mesh,
            &COLORS,
            4096,
            dir.join("mesh.png").to_str().ok_or("path")?,
        )?;
    }
    Ok(Built {
        ground,
        triangles,
        terrain: terrain_table,
        landcover,
        fine_buildings,
        fine_pois,
        fine_graph,
        buildings,
        log,
    })
}

/// The triangles' top-down area, and the cell's own in the same ENU frame: its boundary traced through the exact
/// (s, t) → ground map, 1,024 points a side (the map bends edges a little over a kilometre), at the terrain's mean
/// height (a square 1.6 km up is 0.05% bigger than on the ellipsoid; the cell's relief leaves a few m² either way).
fn mesh_check(
    mesh: &mesh::Mesh,
    terrain: &terrain::Terrain,
    face: u32,
    cell: [f64; 4],
) -> (f64, f64) {
    let flat: f64 = mesh
        .indices
        .chunks(3)
        .map(|t| {
            let p = |i: u32| {
                glam::Vec3::from_array(mesh.positions[i as usize])
                    .as_dvec3()
                    .with_z(0.0)
            };
            (p(t[1]) - p(t[0])).cross(p(t[2]) - p(t[0])).length() / 2.0
        })
        .sum();
    let mean_h = terrain.heights.iter().sum::<f64>() / terrain.heights.len() as f64;
    let (clat, clon) =
        s2::st_to_lat_lon(face, [(cell[0] + cell[2]) / 2.0, (cell[1] + cell[3]) / 2.0]);
    let frame = geodesy::Frame::at(clat, clon, 0.0);
    let k = 1024;
    let corners = [
        [cell[0], cell[1]],
        [cell[2], cell[1]],
        [cell[2], cell[3]],
        [cell[0], cell[3]],
    ];
    let ring = (0..4).flat_map(|c| {
        let (a, b) = (corners[c], corners[(c + 1) % 4]);
        (0..k).map(move |i| {
            [
                a[0] + (b[0] - a[0]) * i as f64 / k as f64,
                a[1] + (b[1] - a[1]) * i as f64 / k as f64,
            ]
        })
    });
    let ring = ring.map(|st| {
        let (lat, lon) = s2::st_to_lat_lon(face, st);
        frame.local(geodesy::ecef(lat, lon, mean_h)).truncate()
    });
    (flat, geom::signed_area(ring))
}

/// The drawn ground anywhere (as the TS groundSampler): the lattice of whichever cell at `level` holds a point,
/// sampled once per cell by rim_heights, and its triangles' height there. Everything draped with it sits on the ground
/// as drawn, in this cell and its neighbors.
pub struct Ground<F> {
    height: F,
    level: u32,
    n: usize,
    pub lattices: std::collections::HashMap<u64, terrain::Terrain>,
}

impl<F: Fn(f64, f64) -> f64> Ground<F> {
    pub fn new(height: F, level: u32, n: usize) -> Ground<F> {
        Ground {
            height,
            level,
            n,
            lattices: Default::default(),
        }
    }

    /// Metres above the ellipsoid at degrees (lat, lon).
    pub fn at(&mut self, lat: f64, lon: f64) -> f64 {
        let (face, st) = s2::lat_lon_to_face_st(lat, lon);
        let (height, n) = (&self.height, self.n);
        let square = s2::cell_square(st, self.level);
        self.lattices
            .entry(s2::cell_id(face, st, self.level))
            .or_insert_with(|| {
                terrain::Terrain::new(n, lattice(&rim_heights(height, face, square, n), n), square)
            })
            .height_at(DVec2::from(st))
    }
}

/// The ground's heights on the terrain lattice with a one-point rim outside the cell (rows and columns −1 to n + 1, t
/// outer, s inner), so the normals at the cell's edge see the ground beyond it, as the neighbor's do. Every ground
/// height the game uses comes from here: the drawn ground, terrain.arrow, and what's draped on them.
pub fn rim_heights(
    height: impl Fn(f64, f64) -> f64,
    face: u32,
    cell: [f64; 4],
    n: usize,
) -> Vec<f64> {
    (-1..=n as i64 + 1)
        .flat_map(|b| (-1..=n as i64 + 1).map(move |a| (a, b)))
        .map(|(a, b)| {
            let st = [
                cell[0] + (cell[2] - cell[0]) * a as f64 / n as f64,
                cell[1] + (cell[3] - cell[1]) * b as f64 / n as f64,
            ];
            let (lat, lon) = s2::st_to_lat_lon(face, st);
            height(lat, lon)
        })
        .collect()
}

/// The cell's own (n + 1)² lattice heights, from rim_heights.
pub fn lattice(rim: &[f64], n: usize) -> Vec<f64> {
    (1..=n + 1)
        .flat_map(|b| (1..=n + 1).map(move |a| (a, b)))
        .map(|(a, b)| rim[b * (n + 3) + a])
        .collect()
}
