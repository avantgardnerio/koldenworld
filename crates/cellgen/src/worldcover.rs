//! Observed land cover: ESA WorldCover 2021 v200 (10 m, global; CC BY 4.0, "© ESA WorldCover project / Contains
//! modified Copernicus Sentinel data (2021)"), read in place from AWS Open Data (s3://esa-worldcover, eu-central-1) by
//! range like the DEM (s3::open): only the headers and the 1024×1024 blocks a box needs. N36E135 covers 36–39° N,
//! 135–138° E (named by its southwest corner); 12,000 pixels a degree, one class each (u8). Sea has no tiles. The
//! images are paletted, which the tiff crate won't decode, so blocks are read and inflated here (DEFLATE, with or
//! without the horizontal predictor), the decoder only reading the tags.
//!
//! Classes: 10 tree cover, 20 shrubland, 30 grassland, 40 cropland, 50 built-up, 60 bare/sparse, 70 snow/ice,
//! 80 permanent water, 90 herbaceous wetland, 95 mangroves, 100 moss/lichen.

use crate::{elevation, s3};
use std::io::{Read, Seek, SeekFrom};
use tiff::decoder::Decoder;
use tiff::tags::Tag;

const SOURCE: &str = "s3://esa-worldcover/v200/2021/map/";
/// Pixels a degree, in both directions.
pub const PER_DEGREE: f64 = 12_000.0;
/// A tile's size, degrees.
const TILE_DEG: i32 = 3;
/// Where there's no tile: the sea.
const SEA: u8 = 80;

/// Classes on a raster's own pixel grid (WorldCover's here, forest.rs's too): `cols` × `rows`, `per_degree` pixels a
/// degree, rows running south from `north`, columns east from `west` (both on pixel edges).
pub struct Cover {
    pub classes: Vec<u8>,
    pub cols: usize,
    pub rows: usize,
    pub west: f64,
    pub north: f64,
    pub per_degree: f64,
}

impl Cover {
    /// The class of the pixel holding a point; None outside the window.
    pub fn at(&self, lat: f64, lon: f64) -> Option<u8> {
        let col = ((lon - self.west) * self.per_degree).floor();
        let row = ((self.north - lat) * self.per_degree).floor();
        let inside =
            col >= 0.0 && row >= 0.0 && (col as usize) < self.cols && (row as usize) < self.rows;
        inside.then(|| self.classes[row as usize * self.cols + col as usize])
    }
}

/// The pixels covering a box (degrees), from however many tiles it touches.
pub fn window(
    west: f64,
    south: f64,
    east: f64,
    north: f64,
) -> Result<Cover, Box<dyn std::error::Error>> {
    // Global pixel columns from 180° W, rows from 90° N.
    let (gx0, gx1) = (
        ((west + 180.0) * PER_DEGREE).floor() as i64,
        ((east + 180.0) * PER_DEGREE).ceil() as i64,
    );
    let (gy0, gy1) = (
        ((90.0 - north) * PER_DEGREE).floor() as i64,
        ((90.0 - south) * PER_DEGREE).ceil() as i64,
    );
    let (cols, rows) = ((gx1 - gx0) as usize, (gy1 - gy0) as usize);
    let mut classes = vec![SEA; cols * rows];
    let step = TILE_DEG as f64;
    for lat0 in
        ((south / step).floor() as i32..=((north / step).ceil() as i32 - 1)).map(|t| t * TILE_DEG)
    {
        for lon0 in
            ((west / step).floor() as i32..=((east / step).ceil() as i32 - 1)).map(|t| t * TILE_DEG)
        {
            let url = format!("{SOURCE}{}", tile_name(lat0, lon0));
            let Some(image) = s3::open(&url)? else {
                continue;
            };
            let mut d = Decoder::new(image).map_err(|e| format!("{url}: {e}"))?;
            let [ox, oy, ..] = elevation::georef(&mut d)?;
            let (iw, ih) = d.dimensions()?;
            let (tw, th) = d.chunk_dimensions();
            let (tw, th, across) = (tw as i64, th as i64, (iw as u64).div_ceil(tw as u64) as i64);
            let offsets = d.get_tag_u64_vec(Tag::TileOffsets)?;
            let counts = d.get_tag_u64_vec(Tag::TileByteCounts)?;
            let compression = d.get_tag_u32(Tag::Compression)?;
            let predictor = d.find_tag_unsigned::<u32>(Tag::Predictor)?.unwrap_or(1);
            if !matches!(compression, 8 | 32946) || !matches!(predictor, 1 | 2) {
                return Err(
                    format!("{url}: compression {compression}, predictor {predictor}").into(),
                );
            }
            let mut raw = s3::open(&url)?.ok_or(format!("{url}: gone"))?;
            // The tile's first pixel in global terms, and the part of the window it holds.
            let (tx, ty) = (
                ((ox + 180.0) * PER_DEGREE).round() as i64,
                ((90.0 - oy) * PER_DEGREE).round() as i64,
            );
            let (c0, c1) = ((gx0 - tx).max(0), (gx1 - tx).min(iw as i64));
            let (r0, r1) = ((gy0 - ty).max(0), (gy1 - ty).min(ih as i64));
            if c0 >= c1 || r0 >= r1 {
                continue;
            }
            for by in r0 / th..=(r1 - 1) / th {
                for bx in c0 / tw..=(c1 - 1) / tw {
                    let chunk = (by * across + bx) as usize;
                    let mut packed = vec![0; counts[chunk] as usize];
                    raw.seek(SeekFrom::Start(offsets[chunk]))?;
                    raw.read_exact(&mut packed)?;
                    let mut block = Vec::with_capacity((tw * th) as usize);
                    flate2::read::ZlibDecoder::new(&packed[..]).read_to_end(&mut block)?;
                    if predictor == 2 {
                        for row in block.chunks_mut(tw as usize) {
                            for i in 1..row.len() {
                                row[i] = row[i].wrapping_add(row[i - 1]);
                            }
                        }
                    }
                    let cw = tw; // blocks are whole, padded past the image's edge
                    for r in (by * th).max(r0)..((by + 1) * th).min(r1) {
                        for c in (bx * tw).max(c0)..((bx * tw) + cw).min(c1) {
                            let at = (ty + r - gy0) as usize * cols + (tx + c - gx0) as usize;
                            classes[at] = block[((r - by * th) * cw + (c - bx * tw)) as usize];
                        }
                    }
                }
            }
        }
    }
    Ok(Cover {
        classes,
        cols,
        rows,
        west: gx0 as f64 / PER_DEGREE - 180.0,
        north: 90.0 - gy0 as f64 / PER_DEGREE,
        per_degree: PER_DEGREE,
    })
}

/// ESA's colors for its classes, for looking at a window (`cellgen worldcover`).
pub fn color(class: u8) -> [u8; 3] {
    match class {
        10 => [0x00, 0x64, 0x00],
        20 => [0xff, 0xbb, 0x22],
        30 => [0xff, 0xff, 0x4c],
        40 => [0xf0, 0x96, 0xff],
        50 => [0xfa, 0x00, 0x00],
        60 => [0xb4, 0xb4, 0xb4],
        70 => [0xf0, 0xf0, 0xf0],
        80 => [0x00, 0x64, 0xc8],
        90 => [0x00, 0x96, 0xa0],
        95 => [0x00, 0xcf, 0x75],
        100 => [0xfa, 0xe6, 0xa0],
        _ => [0, 0, 0],
    }
}

/// N36E135_Map.tif's full name: tiles are named by their southwest corner.
fn tile_name(lat0: i32, lon0: i32) -> String {
    let ns = if lat0 < 0 { 'S' } else { 'N' };
    let ew = if lon0 < 0 { 'W' } else { 'E' };
    format!(
        "ESA_WorldCover_10m_2021_v200_{ns}{:02}{ew}{:03}_Map.tif",
        lat0.abs(),
        lon0.abs()
    )
}
