//! Which cars stand out where in the US, for the viewer's traffic: each block group's households, by the traits the
//! car lifts are measured on (tools/cars/signatures.py: NHTS 2017 by household income, race and Hispanic origin, the
//! main driver's age, kids, rural, census division).
//!
//! `cellgen demographics households` fetches three ACS 5-year (2020–2024) block-group tables, B19001 (household
//! income, 16 brackets), B25007 (tenure by the householder's age) and B11005 (households with people under 18), kept
//! under data/demographics/us-acs-2024/ and in S3 as fetched, and writes <DEMOGRAPHICS_S3>/us-acs-2024/households.parquet:
//! a row per block group in block-groups.parquet's order (its row, as cells.parquet has it, finds it), its households
//! counted at each trait level the lifts have (HOUSEHOLD_LEVELS: NHTS's 11 income brackets, three ages, kids or not),
//! as uint16. A block group the ACS doesn't have is all zeros.
//!
//! As a cell is made, each of its block groups' signature cars (signatures): the models its households would drive
//! (P(model) × each trait's lift averaged over the block group's households, the traits taken as independent;
//! car_lifts.tsv, built in), summed into the bodies the viewer draws, those at least MIN_LIFT over-represented against
//! the nation, ranked by share^ALPHA × ln lift (signatures.py's), weighted the same. Race and Hispanic origin from the
//! 2020 Census counts (demographics.rs), rural from its people per km², the division from its state.

use crate::demographics::{fetched, root};
use arrow_array::{Array, RecordBatch, StringArray, UInt16Array};
use arrow_schema::{DataType, Field, Schema};
use std::collections::HashMap;
use std::sync::{Arc, OnceLock};

/// This dataset's folder, here and in S3 (acs.rs's).
const DATASET: &str = "us-acs-2024";
const ROOT: &str =
    "https://www2.census.gov/programs-surveys/acs/summary_file/2024/table-based-SF/data/5YRData";
/// A block group's GEO_ID: summary level 150, then its 12 digits.
const BLOCK_GROUP: &str = "1500000US";
/// The household trait levels, in households.parquet's column order (car_lifts.tsv's names).
pub const HOUSEHOLD_LEVELS: [&str; 16] = [
    "income_01",
    "income_02",
    "income_03",
    "income_04",
    "income_05",
    "income_06",
    "income_07",
    "income_08",
    "income_09",
    "income_10",
    "income_11",
    "age_<35",
    "age_35-64",
    "age_65+",
    "kids_no",
    "kids_yes",
];
/// B19001's 16 brackets (estimates 2–17) onto NHTS's 11 (HOUSEHOLD_LEVELS' first): <10k, 10–15k, 15–25k, 25–35k,
/// 35–50k, 50–75k, 75–100k, 100–125k, 125–150k, 150–200k, 200k+.
const INCOME: [usize; 16] = [0, 1, 2, 2, 3, 3, 4, 4, 4, 5, 5, 6, 7, 8, 9, 10];
/// Every model's lifts (tools/cars/signatures.py writes it).
const LIFTS_TSV: &str = include_str!("car_lifts.tsv");
/// How over-represented a signature must be at least, and its ranking's exponent on share (signatures.py's).
const MIN_LIFT: f64 = 1.5;
const ALPHA: f64 = 0.5;
/// The most signatures a block group has.
const TOP: usize = 3;
/// People per km² under which a block group counts as rural (signatures.py's).
const RURAL: f64 = 200.0;
/// Census divisions by state FIPS (NHTS's census_d, 1–9).
const DIVISION_STATES: [&[u64]; 9] = [
    &[9, 23, 25, 33, 44, 50],
    &[34, 36, 42],
    &[17, 18, 26, 39, 55],
    &[19, 20, 27, 29, 31, 38, 46],
    &[10, 11, 12, 13, 24, 37, 45, 51, 54],
    &[1, 21, 28, 47],
    &[5, 22, 40, 48],
    &[4, 8, 16, 30, 32, 35, 49, 56],
    &[2, 6, 15, 41, 53],
];
const DIVISION_LEVELS: [&str; 9] = [
    "division_01",
    "division_02",
    "division_03",
    "division_04",
    "division_05",
    "division_06",
    "division_07",
    "division_08",
    "division_09",
];

/// The lifts, parsed: per model its body (None: not drawn), national share, and lift at each level (columns).
struct Lifts {
    levels: Vec<String>,
    body: Vec<Option<String>>,
    base: Vec<f64>,
    lift: Vec<Vec<f64>>,
}
static LIFTS: OnceLock<Result<Lifts, String>> = OnceLock::new();
/// Every block group's households at each HOUSEHOLD_LEVELS level, by its row; read once and kept, empty without the file.
static HOUSEHOLDS: OnceLock<Result<Vec<[u16; 16]>, String>> = OnceLock::new();

/// A block group's signature cars (its row in block-groups.parquet; its GROUPS' counts, land in m², tract): the drawn
/// bodies standing out there, and how often each is picked among them; none where its households aren't counted.
pub fn signatures(
    row: u32,
    counts: &[u32; 12],
    land: f32,
    tract: u64,
) -> Result<Vec<(String, f32)>, String> {
    let lifts = LIFTS
        .get_or_init(read_lifts)
        .as_ref()
        .map_err(Clone::clone)?;
    let households = HOUSEHOLDS
        .get_or_init(read_households)
        .as_ref()
        .map_err(Clone::clone)?;
    let Some(hh) = households.get(row as usize) else {
        return Ok(Vec::new());
    };
    Ok(match level_shares(hh, counts, land, tract) {
        Some(q) => rank(lifts, &q),
        None => Vec::new(),
    })
}

/// The drawn bodies standing out among the models households with these level shares drive, weighted, most first.
fn rank(lifts: &Lifts, q: &HashMap<&'static str, f64>) -> Vec<(String, f32)> {
    // Each model's share there: its national share times, per trait, its lift averaged over the levels' shares.
    let traits = trait_columns(&lifts.levels);
    let score: Vec<f64> = (0..lifts.base.len())
        .map(|m| {
            traits.iter().fold(lifts.base[m], |s, cols| {
                s * cols
                    .iter()
                    .map(|&j| {
                        q.get(lifts.levels[j].as_str()).copied().unwrap_or(0.0) * lifts.lift[m][j]
                    })
                    .sum::<f64>()
            })
        })
        .collect();
    let total: f64 = score.iter().sum();
    if total <= 0.0 {
        return Vec::new();
    }
    // Into bodies: their share there and nationally; the ones standing out, ranked.
    let mut bodies: HashMap<&str, (f64, f64)> = HashMap::new();
    for (m, body) in lifts.body.iter().enumerate() {
        if let Some(body) = body {
            let e = bodies.entry(body.as_str()).or_default();
            e.0 += score[m] / total;
            e.1 += lifts.base[m];
        }
    }
    let mut ranked: Vec<(&str, f64)> = bodies
        .into_iter()
        .filter_map(|(body, (share, base))| {
            let lift = share / base;
            (lift >= MIN_LIFT).then(|| (body, share.powf(ALPHA) * lift.ln()))
        })
        .collect();
    ranked.sort_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(b.0)));
    ranked.truncate(TOP);
    let sum: f64 = ranked.iter().map(|r| r.1).sum();
    ranked
        .into_iter()
        .map(|(b, w)| (b.to_string(), (w / sum) as f32))
        .collect()
}

pub async fn import(log: impl Fn(&str)) -> Result<(), String> {
    let http = reqwest::Client::builder()
        .user_agent("koldenworld-cellgen")
        .build()
        .map_err(|e| e.to_string())?;
    let geoids = block_group_geoids().await?;
    log(&format!("{} block groups (2020 Census)", geoids.len()));
    let mut tables = HashMap::new();
    for table in ["b19001", "b25007", "b11005"] {
        let name = format!("acsdt5y2024-{table}.dat");
        let path = fetched(&http, &format!("{ROOT}/{name}"), DATASET, &name).await?;
        let rows = read_table(&path)?;
        log(&format!("{name}: {} block groups", rows.len()));
        tables.insert(table, rows);
    }
    let mut columns = vec![vec![0u16; geoids.len()]; HOUSEHOLD_LEVELS.len()];
    let mut found = 0;
    for (row, geoid) in geoids.iter().enumerate() {
        let (Some(inc), Some(age), Some(kids)) = (
            tables["b19001"].get(geoid),
            tables["b25007"].get(geoid),
            tables["b11005"].get(geoid),
        ) else {
            continue;
        };
        found += 1;
        let mut levels = [0.0; HOUSEHOLD_LEVELS.len()];
        for (bracket, &level) in INCOME.iter().enumerate() {
            levels[level] += at(inc, bracket + 2);
        }
        // B25007: owners' householders 15–24 ... 85+ (3–11), renters' (13–21); under 35, 35–64, 65 and up.
        let by_age = |k: usize| at(age, 3 + k) + at(age, 13 + k);
        levels[11] = (0..2).map(by_age).sum();
        levels[12] = (2..6).map(by_age).sum();
        levels[13] = (6..9).map(by_age).sum();
        // B11005: all households (1), those with someone under 18 (2).
        levels[14] = (at(kids, 1) - at(kids, 2)).max(0.0);
        levels[15] = at(kids, 2);
        for (c, v) in levels.iter().enumerate() {
            columns[c][row] = v.round().clamp(0.0, u16::MAX as f64) as u16;
        }
    }
    log(&format!("{found} block groups with all three tables"));
    let bytes = households_parquet(&geoids, &columns)?;
    let url = format!("{}/{DATASET}/households.parquet", root());
    log(&format!("{url}: {} KB", bytes.len() / 1024));
    crate::s3::put(&url, bytes, "application/vnd.apache.parquet", None, None).await
}

/// Every block group's GEOID, in block-groups.parquet's row order.
async fn block_group_geoids() -> Result<Vec<String>, String> {
    let url = format!("{}/us-2020/block-groups.parquet", root());
    let bytes = crate::s3::get(&url)
        .await?
        .ok_or(format!("{url}: none (run cellgen demographics first)"))?;
    let reader = parquet::arrow::arrow_reader::ParquetRecordBatchReaderBuilder::try_new(
        bytes::Bytes::from(bytes),
    )
    .and_then(|b| b.build())
    .map_err(|e| format!("{url}: {e}"))?;
    let mut out = Vec::new();
    for batch in reader {
        let batch = batch.map_err(|e| format!("{url}: {e}"))?;
        let geoid = batch
            .column_by_name("geoid")
            .and_then(|c| c.as_any().downcast_ref::<StringArray>().cloned())
            .ok_or(format!("{url}: no geoid"))?;
        out.extend((0..batch.num_rows()).map(|r| geoid.value(r).to_string()));
    }
    Ok(out)
}

/// A table's block-group rows: GEOID (12 digits) → its estimates by number (B19001_E002: index 2).
fn read_table(path: &std::path::Path) -> Result<HashMap<String, Vec<f64>>, String> {
    let text = std::fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let mut lines = text.lines();
    let head: Vec<&str> = lines
        .next()
        .ok_or(format!("{}: empty", path.display()))?
        .split('|')
        .collect();
    let estimates: Vec<(usize, usize)> = head
        .iter()
        .enumerate()
        .filter_map(|(k, h)| Some((k, h.split_once("_E")?.1.parse().ok()?)))
        .collect();
    let most = estimates.iter().map(|e| e.1).max().unwrap_or(0);
    let mut out = HashMap::new();
    for line in lines {
        let Some(rest) = line.strip_prefix(BLOCK_GROUP) else {
            continue;
        };
        let f: Vec<&str> = line.split('|').collect();
        let geoid = rest.split('|').next().unwrap_or("").to_string();
        let mut values = vec![0.0; most + 1];
        for &(k, n) in &estimates {
            values[n] = f.get(k).and_then(|v| v.parse().ok()).unwrap_or(0.0);
        }
        out.insert(geoid, values);
    }
    Ok(out)
}

/// The households as Parquet (zstd): the GEOID, then a uint16 column per level.
fn households_parquet(geoids: &[String], columns: &[Vec<u16>]) -> Result<Vec<u8>, String> {
    let mut fields = vec![Field::new("geoid", DataType::Utf8, false)];
    fields.extend(
        HOUSEHOLD_LEVELS
            .iter()
            .map(|l| Field::new(*l, DataType::UInt16, false)),
    );
    let schema = Arc::new(Schema::new(fields));
    let mut arrays: Vec<arrow_array::ArrayRef> = vec![Arc::new(StringArray::from(geoids.to_vec()))];
    arrays.extend(
        columns
            .iter()
            .map(|c| Arc::new(UInt16Array::from(c.clone())) as arrow_array::ArrayRef),
    );
    let batch = RecordBatch::try_new(schema.clone(), arrays).map_err(|e| e.to_string())?;
    crate::demographics::batch_parquet(&batch)
}

/// The share of a block group's households at each trait level (car_lifts.tsv's names); None if none are counted.
fn level_shares(
    hh: &[u16; 16],
    counts: &[u32; 12],
    land: f32,
    tract: u64,
) -> Option<HashMap<&'static str, f64>> {
    let mut q = HashMap::new();
    let mut put = |levels: &[(&'static str, f64)]| -> bool {
        let total: f64 = levels.iter().map(|l| l.1).sum();
        if total <= 0.0 {
            return false;
        }
        for &(level, n) in levels {
            q.insert(level, n / total);
        }
        true
    };
    let n = |k: usize| hh[k] as f64;
    let income: Vec<(&'static str, f64)> = (0..11).map(|k| (HOUSEHOLD_LEVELS[k], n(k))).collect();
    let age: Vec<(&'static str, f64)> = (11..14).map(|k| (HOUSEHOLD_LEVELS[k], n(k))).collect();
    let kids: Vec<(&'static str, f64)> = (14..16).map(|k| (HOUSEHOLD_LEVELS[k], n(k))).collect();
    if !(put(&income) && put(&age) && put(&kids)) {
        return None;
    }
    // GROUPS: hispanic, white, black, aian, asian, nhpi, other, white_black, white_aian, white_asian, black_aian, multi.
    let c = |k: usize| counts[k] as f64;
    put(&[
        ("race_hispanic", c(0)),
        ("race_white", c(1)),
        ("race_black", c(2)),
        ("race_asian", c(4) + c(5) + c(9)),
        ("race_other", c(3) + c(6) + c(7) + c(8) + c(10) + c(11)),
    ]);
    let rural = rural(counts, land);
    put(&[
        ("rural_no", if rural { 0.0 } else { 1.0 }),
        ("rural_yes", if rural { 1.0 } else { 0.0 }),
    ]);
    // Its state's division; Puerto Rico has none: every one as likely (the lifts average out).
    let division = division(tract);
    for (d, level) in DIVISION_LEVELS.iter().enumerate() {
        q.insert(
            *level,
            division.map_or(1.0 / 9.0, |k| if k == d { 1.0 } else { 0.0 }),
        );
    }
    Some(q)
}

/// Whether a block group (its GROUPS' counts, land in m²) is rural: under RURAL people per km².
pub fn rural(counts: &[u32; 12], land: f32) -> bool {
    let people: f64 = counts.iter().map(|&k| k as f64).sum();
    people / (land as f64 / 1e6).max(1e-3) < RURAL
}

/// A tract's census division (0-based: DIVISION_STATES'), from its state; None for Puerto Rico.
pub fn division(tract: u64) -> Option<usize> {
    DIVISION_STATES
        .iter()
        .position(|d| d.contains(&(tract / 1_000_000_000)))
}

/// The lift table's columns, by trait (its levels' names' prefix: income_01 is income's).
fn trait_columns(levels: &[String]) -> Vec<Vec<usize>> {
    let mut out: Vec<(String, Vec<usize>)> = Vec::new();
    for (j, level) in levels.iter().enumerate() {
        let t = level.split('_').next().unwrap_or("").to_string();
        match out.iter_mut().find(|o| o.0 == t) {
            Some(o) => o.1.push(j),
            None => out.push((t, vec![j])),
        }
    }
    out.into_iter().map(|o| o.1).collect()
}

fn read_lifts() -> Result<Lifts, String> {
    let mut lines = LIFTS_TSV.lines();
    let head: Vec<&str> = lines
        .next()
        .ok_or("car_lifts.tsv: empty")?
        .split('\t')
        .collect();
    let levels = head[4..].iter().map(|s| s.to_string()).collect::<Vec<_>>();
    let mut out = Lifts {
        levels,
        body: Vec::new(),
        base: Vec::new(),
        lift: Vec::new(),
    };
    for line in lines {
        let f: Vec<&str> = line.split('\t').collect();
        let num = |s: &str| {
            s.parse::<f64>()
                .map_err(|e| format!("car_lifts.tsv: {s}: {e}"))
        };
        out.body
            .push(Some(f[1]).filter(|b| !b.is_empty()).map(str::to_string));
        out.base.push(num(f[3])?);
        out.lift
            .push(f[4..].iter().map(|s| num(s)).collect::<Result<_, _>>()?);
    }
    Ok(out)
}

fn read_households() -> Result<Vec<[u16; 16]>, String> {
    let url = format!("{}/{DATASET}/households.parquet", root());
    let Some(size) = crate::s3::size(&url)? else {
        return Ok(Vec::new());
    };
    let bytes = crate::s3::ranges(&url, &[(0, size)])?.remove(0);
    let reader = parquet::arrow::arrow_reader::ParquetRecordBatchReaderBuilder::try_new(bytes)
        .and_then(|b| b.build())
        .map_err(|e| format!("{url}: {e}"))?;
    let mut out = Vec::new();
    for batch in reader {
        let batch = batch.map_err(|e| format!("{url}: {e}"))?;
        let cols: Vec<&UInt16Array> = HOUSEHOLD_LEVELS
            .iter()
            .map(|name| {
                batch
                    .column_by_name(name)
                    .and_then(|c| c.as_any().downcast_ref::<UInt16Array>())
                    .ok_or(format!("{url}: no {name}"))
            })
            .collect::<Result<_, _>>()?;
        out.extend((0..batch.num_rows()).map(|r| std::array::from_fn(|k| cols[k].value(r))));
    }
    Ok(out)
}

/// An estimate, 0 where the table hasn't it.
fn at(values: &[f64], n: usize) -> f64 {
    values.get(n).copied().unwrap_or(0.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Households all at one income bracket, of middle age, half with kids; people all of one group (GROUPS' index).
    fn place(income: usize, group: usize, land: f32, tract: u64) -> Vec<(String, f32)> {
        let lifts = read_lifts().unwrap();
        let mut hh = [0u16; 16];
        hh[income] = 100;
        hh[12] = 100;
        (hh[14], hh[15]) = (50, 50);
        let mut counts = [0u32; 12];
        counts[group] = 1000;
        rank(&lifts, &level_shares(&hh, &counts, land, tract).unwrap())
    }

    #[test]
    fn signatures_follow_who_lives_there() {
        // Rich and white in Denver (Colorado: Mountain), dense: luxury SUVs.
        let rich = place(10, 1, 1e5, 8_031_004_303);
        let bodies: Vec<&str> = rich.iter().map(|b| b.0.as_str()).collect();
        assert!(
            bodies.contains(&"x5") || bodies.contains(&"rangeRover"),
            "{rich:?}"
        );
        // Black households of $35-50k in Atlanta (Georgia: South Atlantic), dense: the 300 and the Charger. (The poorest
        // have no standout among the drawn bodies: the survey's 300s and Chargers are middle-income.)
        let poor = place(4, 2, 1e5, 13_121_007_703);
        let bodies: Vec<&str> = poor.iter().map(|b| b.0.as_str()).collect();
        assert!(
            bodies.contains(&"chrysler300") || bodies.contains(&"charger"),
            "{poor:?}"
        );
        // Weights sum to one, most first; at most TOP.
        for s in [&rich, &poor] {
            assert!(s.len() <= TOP);
            assert!((s.iter().map(|b| b.1).sum::<f32>() - 1.0).abs() < 1e-4);
            assert!(s.windows(2).all(|w| w[0].1 >= w[1].1));
        }
    }

    #[test]
    fn no_households_no_signatures() {
        assert!(level_shares(&[0; 16], &[1000; 12], 1e5, 8_031_004_303).is_none());
    }
}
