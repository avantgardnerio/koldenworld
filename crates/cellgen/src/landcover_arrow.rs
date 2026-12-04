//! landcover.arrow: what grows on a cell's open ground, from ESA WorldCover (worldcover.rs), for the ground shader to
//! read per pixel (so the forest's edge is the real one, not the terrain's triangles):
//!
//!   class  uint8, n² rows (y outer, from the south; x inner, from the west): 0 none of ours (OSM's kinds decide),
//!          1 tree cover, 2 grassland, 3 cropland
//!   leaf   uint8, the same pixels: the forest's type there (forest.rs: 0 not known, 1 evergreen needleleaf,
//!          2 evergreen broadleaf, 3 deciduous needleleaf, 4 deciduous broadleaf, 5 mixed), whatever the class
//!
//! The grid is square in the cell's frame (east-north-up at its center, as cell::Cell::frame), covering the cell's
//! corners: pixel (i, j) is centered at (x0 + (i + ½) size / n, y0 + (j + ½) size / n). The schema metadata (values
//! JSON-encoded) holds the cell's token, n, x0, y0, size (m), and the country at its center (UN M49 code, or null: for
//! its fields' and houses' regional style). n is 128 for a fine cell (~9 m a pixel), 512 for a
//! coarse tile (~18 m), 1024 for a far one (~70 m): WorldCover's 10 m, sampled at each pixel's center.

use crate::cell::{self, Cell};
use crate::{forest, s2, worldcover};
use arrow_array::{RecordBatch, UInt8Array};
use arrow_ipc::writer::FileWriter;
use arrow_schema::{DataType, Field, Schema};
use std::collections::HashMap;
use std::sync::Arc;

/// Our classes, from WorldCover's: tree cover, grassland, cropland; the rest (shrubland, built-up, bare, snow, water,
/// wetland, mangroves, moss) is left to OSM's kinds and the shader's bands.
fn class(worldcover: u8) -> u8 {
    match worldcover {
        10 => 1,
        30 => 2,
        40 => 3,
        _ => 0,
    }
}

/// Pixels across a cell's grid, by its level.
fn pixels(level: u32) -> usize {
    if level >= s2::CELL_LEVEL {
        128
    } else if level >= cell::COARSE_LEVEL {
        512
    } else {
        1024
    }
}

/// landcover.arrow, as bytes, for a cell.
pub fn build(c: &Cell) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    let n = pixels(c.level);
    let frame = c.frame();
    // The square around the cell's corners (and its edges' midpoints: they bow out a little), in its frame.
    let [s0, t0, s1, t1] = c.square;
    let (sm, tm) = ((s0 + s1) / 2.0, (t0 + t1) / 2.0);
    let around = [
        [s0, t0],
        [sm, t0],
        [s1, t0],
        [s1, tm],
        [s1, t1],
        [sm, t1],
        [s0, t1],
        [s0, tm],
    ]
    .map(|st| {
        let (lat, lon) = s2::st_to_lat_lon(c.face, st);
        frame.project(lon, lat)
    });
    let (mut lo, mut hi) = ([f64::INFINITY; 2], [f64::NEG_INFINITY; 2]);
    for [x, y] in around {
        (lo[0], lo[1], hi[0], hi[1]) = (lo[0].min(x), lo[1].min(y), hi[0].max(x), hi[1].max(y));
    }
    let size = (hi[0] - lo[0]).max(hi[1] - lo[1]) * 1.02;
    let (x0, y0) = ((lo[0] + hi[0] - size) / 2.0, (lo[1] + hi[1] - size) / 2.0);
    // WorldCover over the whole square (past the cell where it's wider than tall), so blending at its edge never reads
    // a blank.
    let corners = [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]]
        .map(|[u, v]| frame.lon_lat(x0 + u * size, y0 + v * size));
    let (west, east) = (
        corners.iter().map(|c| c[0]).fold(f64::INFINITY, f64::min),
        corners
            .iter()
            .map(|c| c[0])
            .fold(f64::NEG_INFINITY, f64::max),
    );
    let (south, north) = (
        corners.iter().map(|c| c[1]).fold(f64::INFINITY, f64::min),
        corners
            .iter()
            .map(|c| c[1])
            .fold(f64::NEG_INFINITY, f64::max),
    );
    let cover = worldcover::window(west, south, east, north)?;
    let forests = forest::window(west, south, east, north)?;
    let step = size / n as f64;
    let (mut classes, mut leaves) = (Vec::with_capacity(n * n), Vec::with_capacity(n * n));
    for j in 0..n {
        for i in 0..n {
            let [lon, lat] =
                frame.lon_lat(x0 + (i as f64 + 0.5) * step, y0 + (j as f64 + 0.5) * step);
            classes.push(cover.at(lat, lon).map_or(0, class));
            leaves.push(forests.at(lat, lon).map_or(0, forest::leaf));
        }
    }
    let metadata = HashMap::from([
        ("cell".to_string(), format!("\"{}\"", c.token)),
        ("n".to_string(), n.to_string()),
        ("x0".to_string(), x0.to_string()),
        ("y0".to_string(), y0.to_string()),
        ("size".to_string(), size.to_string()),
        ("country".to_string(), {
            let (lat, lon) = s2::st_to_lat_lon(c.face, c.center());
            // A cell without it is still a cell: its fields take the default style.
            crate::demographics::country(lat, lon)
                .ok()
                .flatten()
                .map_or("null".to_string(), |code| code.to_string())
        }),
    ]);
    let schema = Arc::new(Schema::new_with_metadata(
        vec![
            Field::new("class", DataType::UInt8, false),
            Field::new("leaf", DataType::UInt8, false),
        ],
        metadata,
    ));
    let batch = RecordBatch::try_new(
        schema.clone(),
        vec![
            Arc::new(UInt8Array::from(classes)),
            Arc::new(UInt8Array::from(leaves)),
        ],
    )?;
    let mut out = Vec::new();
    let mut writer = FileWriter::try_new(&mut out, &schema)?;
    writer.write(&batch)?;
    writer.finish()?;
    drop(writer);
    Ok(out)
}
