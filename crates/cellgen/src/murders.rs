//! How violent each US block group's place is, for who carries a gun unlawfully (the viewer's sim/carry.ts): its crime
//! area's murders a year per person (the FBI's Summary Reporting System, 2018–2020: s3://…/crime/us-srs/areas.parquet,
//! a place's or a county's, and its cells.parquet, S2 ranges → area), over the nation's. Murders, as every agency
//! reports them and most are by gun (the gun robbery and assault counts have holes: Chicago reported no aggravated
//! assaults those years). Smoothed toward the nation's by SMOOTH people, so a town of 5,000 with one murder isn't a
//! murder capital. `cellgen demographics murders` writes it, a row per block-groups.parquet row, to
//! <DEMOGRAPHICS_S3>/us-2020/murders.parquet:
//!
//!   murders         float32   the block group's place's murder rate over the nation's (1 where no area covers it)

use crate::demographics::{batch_parquet, lookup, root};
use arrow_array::{Array, ArrayRef, Float32Array, Float64Array, RecordBatch, UInt32Array};
use arrow_schema::{DataType, Field, Schema};
use std::sync::Arc;

/// Where the crime tables are.
const CRIME_S3: &str = "s3://koldenworld-data-2/crime/us-srs";
/// People of the nation's rate a place's own count is pooled with.
const SMOOTH: f64 = 100_000.0;

pub async fn import(say: impl Fn(&str)) -> Result<(), String> {
    let (lat, lon) = tokio::task::spawn_blocking(points)
        .await
        .map_err(|e| e.to_string())??;
    say(&format!("{} block groups", lat.len()));
    let ids: Vec<u64> = lat
        .iter()
        .zip(&lon)
        .map(|(&lat, &lon)| {
            let (face, st) = crate::s2::lat_lon_to_face_st(lat, lon);
            crate::s2::cell_id(face, st, 30)
        })
        .collect();
    let area = tokio::task::spawn_blocking(move || {
        lookup(&format!("{CRIME_S3}/cells.parquet"), "area", &ids)
    })
    .await
    .map_err(|e| e.to_string())??;
    let (people, murders) = tokio::task::spawn_blocking(areas)
        .await
        .map_err(|e| e.to_string())??;
    let nation = murders.iter().sum::<f64>() / people.iter().sum::<f64>();
    say(&format!(
        "{} areas, {:.2} murders a year per 100,000 people",
        people.len(),
        nation * 1e5
    ));
    let rel: Vec<f32> = area
        .iter()
        .map(|a| {
            a.and_then(|a| Some((*people.get(a as usize)?, murders[a as usize])))
                .map_or(1.0, |(p, m)| {
                    ((m + nation * SMOOTH) / (p + SMOOTH) / nation) as f32
                })
        })
        .collect();
    let covered = area.iter().filter(|a| a.is_some()).count();
    say(&format!("{covered} of {} in an area", area.len()));
    let schema = Arc::new(Schema::new(vec![Field::new(
        "murders",
        DataType::Float32,
        false,
    )]));
    let batch = RecordBatch::try_new(schema, vec![Arc::new(Float32Array::from(rel)) as ArrayRef])
        .map_err(|e| e.to_string())?;
    let url = format!("{}/us-2020/murders.parquet", root());
    crate::s3::put(
        &url,
        batch_parquet(&batch)?,
        "application/vnd.apache.parquet",
        None,
        None,
    )
    .await?;
    say(&format!("wrote {url}"));
    Ok(())
}

/// Each block group's internal point (block-groups.parquet's lat, lon), by row.
fn points() -> Result<(Vec<f64>, Vec<f64>), String> {
    let (mut lat, mut lon) = (Vec::new(), Vec::new());
    for b in read_all(&format!("{}/us-2020/block-groups.parquet", root()))? {
        lat.extend(f64s(&b, "lat")?);
        lon.extend(f64s(&b, "lon")?);
    }
    Ok((lat, lon))
}

/// Each crime area's people and murders a year, by row.
fn areas() -> Result<(Vec<f64>, Vec<f64>), String> {
    let (mut people, mut murders) = (Vec::new(), Vec::new());
    for b in read_all(&format!("{CRIME_S3}/areas.parquet"))? {
        let p = b
            .column_by_name("population")
            .and_then(|c| c.as_any().downcast_ref::<UInt32Array>())
            .ok_or("areas: no population")?;
        let m = b
            .column_by_name("murder")
            .and_then(|c| c.as_any().downcast_ref::<Float32Array>())
            .ok_or("areas: no murder")?;
        people.extend(p.values().iter().map(|&v| v as f64));
        murders.extend((0..m.len()).map(|r| if m.is_null(r) { 0.0 } else { m.value(r) as f64 }));
    }
    Ok((people, murders))
}

fn read_all(url: &str) -> Result<Vec<RecordBatch>, String> {
    let size = crate::s3::size(url)?.ok_or(format!("{url}: missing"))?;
    let bytes = crate::s3::ranges(url, &[(0, size)])?.remove(0);
    parquet::arrow::arrow_reader::ParquetRecordBatchReaderBuilder::try_new(bytes)
        .and_then(|b| b.build())
        .map_err(|e| format!("{url}: {e}"))?
        .map(|b| b.map_err(|e| format!("{url}: {e}")))
        .collect()
}

fn f64s(b: &RecordBatch, name: &str) -> Result<Vec<f64>, String> {
    Ok(b.column_by_name(name)
        .and_then(|c| c.as_any().downcast_ref::<Float64Array>())
        .ok_or(format!("no {name}"))?
        .values()
        .to_vec())
}
