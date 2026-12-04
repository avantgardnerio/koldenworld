//! Forest type: the Copernicus Global Land Service's Land Cover 100 m, collection 3, epoch 2019 (CGLS-LC100; CC BY 4.0,
//! "Copernicus Service information 2019"; Buchhorn et al., Zenodo 3939050), its forest-type layer: one global GeoTIFF
//! (BigTIFF, 256×256 DEFLATE blocks, 1,008 pixels a degree, ~110 m), copied once to our bucket (CELLGEN_FOREST_S3,
//! default SOURCE) and read by range like the DEM (s3::open): its index at the end, then only the blocks a box needs.
//!
//! Its values: 0 not forest or not known, 1 evergreen needleleaf, 2 evergreen broadleaf, 3 deciduous needleleaf,
//! 4 deciduous broadleaf, 5 mixed (the same numbers as landcover.arrow's leaf, which `leaf` passes through).

use crate::{elevation, s3, worldcover::Cover};
use tiff::decoder::{Decoder, DecodingResult};

const SOURCE: &str = "s3://koldenworld-data-2/landcover/cgls-lc100-2019/forest-type.tif";

/// A value of the layer as landcover.arrow's leaf: as it is, anything unexpected (nodata) as not known.
pub fn leaf(value: u8) -> u8 {
    if value <= 5 { value } else { 0 }
}

/// The pixels covering a box (degrees).
pub fn window(
    west: f64,
    south: f64,
    east: f64,
    north: f64,
) -> Result<Cover, Box<dyn std::error::Error>> {
    let url = std::env::var("CELLGEN_FOREST_S3").unwrap_or_else(|_| SOURCE.into());
    let image = s3::open(&url)?.ok_or(format!("{url}: no such object"))?;
    let mut d = Decoder::new(image).map_err(|e| format!("{url}: {e}"))?;
    let [ox, oy, dx, _] = elevation::georef(&mut d)?;
    let per_degree = (1.0 / dx).round();
    let (iw, ih) = d.dimensions()?;
    let (tw, th) = d.chunk_dimensions();
    let (iw, ih, tw, th) = (iw as i64, ih as i64, tw as i64, th as i64);
    let across = (iw as u64).div_ceil(tw as u64) as i64;
    // The box's pixels (columns from the image's west edge, rows from its north), clamped to the image.
    let c0 = (((west - ox) * per_degree).floor() as i64).clamp(0, iw);
    let c1 = (((east - ox) * per_degree).ceil() as i64).clamp(0, iw);
    let r0 = (((oy - north) * per_degree).floor() as i64).clamp(0, ih);
    let r1 = (((oy - south) * per_degree).ceil() as i64).clamp(0, ih);
    let (cols, rows) = ((c1 - c0).max(0) as usize, (r1 - r0).max(0) as usize);
    let mut classes = vec![0; cols * rows];
    if cols > 0 && rows > 0 {
        for by in r0 / th..=(r1 - 1) / th {
            for bx in c0 / tw..=(c1 - 1) / tw {
                let chunk = (by * across + bx) as u32;
                let DecodingResult::U8(block) = d.read_chunk(chunk)? else {
                    return Err(format!("{url}: expected u8 samples").into());
                };
                let (cw, _) = d.chunk_data_dimensions(chunk);
                let cw = cw as i64;
                for r in (by * th).max(r0)..((by + 1) * th).min(r1) {
                    for c in (bx * tw).max(c0)..(bx * tw + cw).min(c1) {
                        classes[(r - r0) as usize * cols + (c - c0) as usize] =
                            block[((r - by * th) * cw + (c - bx * tw)) as usize];
                    }
                }
            }
        }
    }
    Ok(Cover {
        classes,
        cols,
        rows,
        west: ox + c0 as f64 / per_degree,
        north: oy - r0 as f64 / per_degree,
        per_degree,
    })
}
