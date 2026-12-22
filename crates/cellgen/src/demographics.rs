//! Who lives where, for the people the game draws (the viewer's sim/ancestry.ts). First the US, by block group (a
//! neighborhood: a few hundred to a few thousand people), from the 2020 Census redistricting data (P.L. 94-171, public
//! domain): table P2, Hispanic or Latino, and not, by race. `cellgen demographics` fetches each state's file from the
//! Census Bureau (kept under data/demographics/us-2020/, as fetched), reads its block groups, and writes them, one row
//! each, to <DEMOGRAPHICS_S3>/us-2020/block-groups.parquet:
//!
//!   geoid           utf8      the block group's (state, county, tract, block group: 12 digits)
//!   lat, lon        float64   its internal point (degrees)
//!   land            float64   its land area, m²
//!   people          uint32    everyone (P2 total)
//!   hispanic        uint32    Hispanic or Latino, of any race
//!   white, black, aian, asian, nhpi, other                  not Hispanic, of one race alone
//!   white_black, white_aian, white_asian, black_aian       not Hispanic, of those two races (the commonest pairs)
//!   multi           uint32    not Hispanic, of two or more races otherwise
//!
//! A P.L. 94-171 file is a zip of pipe-separated files: a geographic header (one row per place, by summary level: 150
//! is a block group) and segments of counts, matched by their logical record number. P1 and P2 are in segment 1.
//!
//! Then their outlines onto S2 cells (cover.rs: big cells inside, down to LEVEL along the edges), as ranges of leaf
//! cell ids sorted by the first, each with its block group (its row in block-groups.parquet), to
//! <DEMOGRAPHICS_S3>/us-2020/cells.parquet:
//!
//!   first, last     uint64    the range's first and last leaf cell ids
//!   block_group     uint32    whose cells they are
//!
//! Every source file is kept in S3 as fetched (<DEMOGRAPHICS_S3>/us-2020/source/: each state's
//! <code>2020.pl.zip from PL_ROOT, and the block groups' outlines, BOUNDARIES), and read from there before the Census
//! Bureau, so the table can be made again as it was.

use crate::cover;
use arrow_array::{ArrayRef, Float64Array, RecordBatch, StringArray, UInt32Array, UInt64Array};
use arrow_schema::{DataType, Field, Schema};
use parquet::arrow::ArrowWriter;
use parquet::basic::{Compression, ZstdLevel};
use parquet::file::properties::WriterProperties;
use std::collections::HashMap;
use std::io::Read;
use std::path::PathBuf;
use std::sync::Arc;

/// The finest cells the outlines are drawn with (about 150 m): along a block group's edge, a cell is its if its middle
/// is; rows of cells read at a time.
const LEVEL: u32 = 16;
const ROW_GROUP: usize = 65_536;
/// Where demographic tables are kept, unless CELLGEN_DEMOGRAPHICS_S3 says otherwise.
pub const DEMOGRAPHICS_S3: &str = "s3://koldenworld-data-2/demographics";
/// Where the source files are kept, as fetched (a folder per dataset).
const CACHE: &str = "data/demographics";
/// This one's folder, here and in S3.
const DATASET: &str = "us-2020";
const PL_ROOT: &str =
    "https://www2.census.gov/programs-surveys/decennial/2020/data/01-Redistricting_File--PL_94-171";
/// The block groups' outlines, for the whole US.
const BOUNDARIES: &str = "https://www2.census.gov/geo/tiger/GENZ2020/shp/cb_2020_us_bg_500k.zip";
/// The states (and DC and Puerto Rico): their folder on the Census Bureau's site, and their postal code.
const STATES: [(&str, &str); 52] = [
    ("Alabama", "al"),
    ("Alaska", "ak"),
    ("Arizona", "az"),
    ("Arkansas", "ar"),
    ("California", "ca"),
    ("Colorado", "co"),
    ("Connecticut", "ct"),
    ("Delaware", "de"),
    ("District_of_Columbia", "dc"),
    ("Florida", "fl"),
    ("Georgia", "ga"),
    ("Hawaii", "hi"),
    ("Idaho", "id"),
    ("Illinois", "il"),
    ("Indiana", "in"),
    ("Iowa", "ia"),
    ("Kansas", "ks"),
    ("Kentucky", "ky"),
    ("Louisiana", "la"),
    ("Maine", "me"),
    ("Maryland", "md"),
    ("Massachusetts", "ma"),
    ("Michigan", "mi"),
    ("Minnesota", "mn"),
    ("Mississippi", "ms"),
    ("Missouri", "mo"),
    ("Montana", "mt"),
    ("Nebraska", "ne"),
    ("Nevada", "nv"),
    ("New_Hampshire", "nh"),
    ("New_Jersey", "nj"),
    ("New_Mexico", "nm"),
    ("New_York", "ny"),
    ("North_Carolina", "nc"),
    ("North_Dakota", "nd"),
    ("Ohio", "oh"),
    ("Oklahoma", "ok"),
    ("Oregon", "or"),
    ("Pennsylvania", "pa"),
    ("Rhode_Island", "ri"),
    ("South_Carolina", "sc"),
    ("South_Dakota", "sd"),
    ("Tennessee", "tn"),
    ("Texas", "tx"),
    ("Utah", "ut"),
    ("Vermont", "vt"),
    ("Virginia", "va"),
    ("Washington", "wa"),
    ("West_Virginia", "wv"),
    ("Wisconsin", "wi"),
    ("Wyoming", "wy"),
    ("Puerto_Rico", "pr"),
];
/// The geographic header's fields (0-based): summary level, geographic component, logical record, GEOID, land area,
/// internal point.
const GEO: (usize, usize, usize, usize, usize, usize, usize) = (2, 4, 7, 8, 84, 92, 93);
const BLOCK_GROUP: &str = "150";
/// Segment 1's fields (0-based): the logical record, and where P2 starts (P0020001, the total).
const SEG: (usize, usize) = (4, 76);
/// The counts' columns, and each one's field in P2 (from P0020001; −: the rest of two or more races, worked out).
const COUNTS: [(&str, usize); 14] = [
    ("people", 0),
    ("hispanic", 1),
    ("white", 4),
    ("black", 5),
    ("aian", 6),
    ("asian", 7),
    ("nhpi", 8),
    ("other", 9),
    ("white_black", 12),
    ("white_aian", 13),
    ("white_asian", 14),
    ("black_aian", 17),
    ("multi", usize::MAX),
    ("two_or_more", 10),
];

/// Where demographic tables are (s3://…, no trailing slash).
pub fn root() -> String {
    std::env::var("CELLGEN_DEMOGRAPHICS_S3")
        .unwrap_or_else(|_| DEMOGRAPHICS_S3.into())
        .trim_end_matches('/')
        .into()
}

/// The block groups, as columns.
#[derive(Default)]
pub struct BlockGroups {
    pub geoid: Vec<String>,
    pub lat: Vec<f64>,
    pub lon: Vec<f64>,
    pub land: Vec<f64>,
    /// COUNTS' columns, by COUNTS' order.
    pub counts: Vec<Vec<u32>>,
}

/// Fetches every state's file (or reads it, kept), reads its block groups, and writes them to S3.
pub async fn import(log: impl Fn(&str)) -> Result<(), String> {
    let http = reqwest::Client::builder()
        .user_agent("koldenworld-cellgen")
        .build()
        .map_err(|e| e.to_string())?;
    let mut t = BlockGroups {
        counts: vec![Vec::new(); COUNTS.len()],
        ..Default::default()
    };
    for (state, code) in STATES {
        let zip = fetched(
            &http,
            &format!("{PL_ROOT}/{state}/{code}2020.pl.zip"),
            DATASET,
            &format!("{code}2020.pl.zip"),
        )
        .await?;
        let before = t.geoid.len();
        read_state(&zip, code, &mut t)?;
        let people: u64 = t.counts[0][before..].iter().map(|&n| n as u64).sum();
        log(&format!(
            "{state}: {} block groups, {people} people",
            t.geoid.len() - before
        ));
    }
    let total: u64 = t.counts[0].iter().map(|&n| n as u64).sum();
    log(&format!("{} block groups, {total} people", t.geoid.len()));
    let bytes = parquet(&t)?;
    let url = format!("{}/us-2020/block-groups.parquet", root());
    log(&format!("{url}: {} KB", bytes.len() / 1024));
    crate::s3::put(&url, bytes, "application/vnd.apache.parquet", None, None).await?;
    // Their outlines (the Census Bureau's cartographic boundaries, 1:500,000), onto S2 cells.
    let zip = fetched(&http, BOUNDARIES, DATASET, "cb_2020_us_bg_500k.zip").await?;
    let rows: HashMap<&str, u32> = t
        .geoid
        .iter()
        .enumerate()
        .map(|(k, g)| (g.as_str(), k as u32))
        .collect();
    let outlines = outlines(&zip, &rows)?;
    log(&format!("{} outlines", outlines.len()));
    let started = std::time::Instant::now();
    let (cells, twice) = cover::merged(cover_all(&outlines, cover::cover, LEVEL));
    log(&format!(
        "{} ranges of cells in {:.0} s; {twice} leaf cells claimed twice",
        cells.first.len(),
        started.elapsed().as_secs_f64()
    ));
    let bytes = cells_parquet(&cells, "block_group")?;
    let url = format!("{}/us-2020/cells.parquet", root());
    log(&format!("{url}: {} KB", bytes.len() / 1024));
    crate::s3::put(&url, bytes, "application/vnd.apache.parquet", None, None).await
}

/// A polygon's value (a block group's row; a country's code) and its rings ((lon, lat) degrees).
pub type Outline = (u32, Vec<Vec<[f64; 2]>>);

/// The block groups' outlines (from the boundaries' zip, unpacked beside it): each one's row in `rows` (by GEOID), and
/// its rings ((lon, lat) degrees). Those of block groups the counts lack are left out (there are none, in 2020).
fn outlines(zip: &PathBuf, rows: &HashMap<&str, u32>) -> Result<Vec<Outline>, String> {
    let dir = zip.with_extension("");
    let shp = dir.join("cb_2020_us_bg_500k.shp");
    if !shp.exists() {
        let file = std::fs::File::open(zip).map_err(|e| e.to_string())?;
        zip::ZipArchive::new(file)
            .and_then(|mut a| a.extract(&dir))
            .map_err(|e| format!("{}: {e}", zip.display()))?;
    }
    let mut reader =
        shapefile::Reader::from_path(&shp).map_err(|e| format!("{}: {e}", shp.display()))?;
    let mut out = Vec::new();
    for shape in reader.iter_shapes_and_records() {
        let (shape, record) = shape.map_err(|e| e.to_string())?;
        let Some(shapefile::dbase::FieldValue::Character(Some(geoid))) = record.get("GEOID") else {
            return Err("an outline without a GEOID".into());
        };
        let (Some(&row), shapefile::Shape::Polygon(polygon)) = (rows.get(geoid.as_str()), shape)
        else {
            continue;
        };
        let rings = polygon
            .rings()
            .iter()
            .map(|r| r.points().iter().map(|p| [p.x, p.y]).collect())
            .collect();
        out.push((row, rings));
    }
    Ok(out)
}

/// Every outline onto cells (by `cover`, down to `level`), on every core (the biggest first, so none is left last).
pub fn cover_all(outlines: &[Outline], cover: cover::Cover, level: u32) -> cover::Ranges {
    let threads = std::thread::available_parallelism().map_or(4, |n| n.get());
    let mut order: Vec<usize> = (0..outlines.len()).collect();
    order.sort_by_key(|&k| std::cmp::Reverse(outlines[k].1.iter().map(Vec::len).sum::<usize>()));
    let next = std::sync::atomic::AtomicUsize::new(0);
    let parts: Vec<cover::Ranges> = std::thread::scope(|scope| {
        let handles: Vec<_> = (0..threads)
            .map(|_| {
                scope.spawn(|| {
                    let mut r = cover::Ranges::default();
                    loop {
                        let k = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                        let Some(&o) = order.get(k) else { break };
                        let (value, rings) = &outlines[o];
                        cover(rings, level, *value, &mut r);
                    }
                    r
                })
            })
            .collect();
        handles.into_iter().map(|h| h.join().unwrap()).collect()
    });
    let mut all = cover::Ranges::default();
    for p in parts {
        all.first.extend(p.first);
        all.last.extend(p.last);
        all.value.extend(p.value);
    }
    all
}

/// The cells as Parquet (zstd, sorted by first id, in row groups of ROW_GROUP: their stats find a cell's), their
/// values as the column `value`.
pub fn cells_parquet(c: &cover::Ranges, value: &str) -> Result<Vec<u8>, String> {
    let schema = Arc::new(Schema::new(vec![
        Field::new("first", DataType::UInt64, false),
        Field::new("last", DataType::UInt64, false),
        Field::new(value, DataType::UInt32, false),
    ]));
    let props = WriterProperties::builder()
        .set_compression(Compression::ZSTD(
            ZstdLevel::try_new(9).map_err(|e| e.to_string())?,
        ))
        .set_max_row_group_row_count(Some(ROW_GROUP))
        .build();
    let mut out = Vec::new();
    let mut w =
        ArrowWriter::try_new(&mut out, schema.clone(), Some(props)).map_err(|e| e.to_string())?;
    for at in (0..c.first.len()).step_by(ROW_GROUP) {
        let end = (at + ROW_GROUP).min(c.first.len());
        let batch = RecordBatch::try_new(
            schema.clone(),
            vec![
                Arc::new(UInt64Array::from(c.first[at..end].to_vec())),
                Arc::new(UInt64Array::from(c.last[at..end].to_vec())),
                Arc::new(UInt32Array::from(c.value[at..end].to_vec())),
            ],
        )
        .map_err(|e| e.to_string())?;
        w.write(&batch).map_err(|e| e.to_string())?;
    }
    w.close().map_err(|e| e.to_string())?;
    Ok(out)
}

/// A source file (`name`, from `url`), kept here and in S3 (<DEMOGRAPHICS_S3>/<dataset>/source/, as fetched: so a
/// rerun needs nothing from its publisher): here, or from S3, or fetched; wherever it came from, it's then in both.
pub async fn fetched(
    http: &reqwest::Client,
    url: &str,
    dataset: &str,
    name: &str,
) -> Result<PathBuf, String> {
    let dir = PathBuf::from(CACHE).join(dataset);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(name);
    let kept = format!("{}/{dataset}/source/{name}", root());
    let bytes = if path.exists() {
        let url = kept.clone();
        if tokio::task::spawn_blocking(move || crate::s3::size(&url))
            .await
            .map_err(|e| e.to_string())??
            .is_some()
        {
            return Ok(path);
        }
        std::fs::read(&path).map_err(|e| e.to_string())?
    } else if let Some(bytes) = crate::s3::get(&kept).await? {
        keep(&path, &bytes)?;
        return Ok(path);
    } else {
        let bytes = http
            .get(url)
            .send()
            .await
            .and_then(|r| r.error_for_status())
            .map_err(|e| format!("{url}: {e}"))?
            .bytes()
            .await
            .map_err(|e| format!("{url}: {e}"))?
            .to_vec();
        keep(&path, &bytes)?;
        bytes
    };
    crate::s3::put(&kept, bytes, "application/octet-stream", None, None).await?;
    Ok(path)
}

/// Writes a file whole or not at all: aside, then renamed.
fn keep(path: &PathBuf, bytes: &[u8]) -> Result<(), String> {
    let partial = path.with_extension("partial");
    std::fs::write(&partial, bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&partial, path).map_err(|e| e.to_string())
}

/// A state's block groups, from its zip, onto the table.
pub fn read_state(zip: &PathBuf, code: &str, t: &mut BlockGroups) -> Result<(), String> {
    let file = std::fs::File::open(zip).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("{}: {e}", zip.display()))?;
    let mut text = |name: &str| -> Result<String, String> {
        let mut entry = archive
            .by_name(name)
            .map_err(|e| format!("{}: {name}: {e}", zip.display()))?;
        let mut bytes = Vec::new();
        entry.read_to_end(&mut bytes).map_err(|e| e.to_string())?;
        // The files are Latin-1 (place names); only the numbers and GEOIDs (ASCII) are read.
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    };
    let geo = text(&format!("{code}geo2020.pl"))?;
    let seg = text(&format!("{code}000012020.pl"))?;
    // The block groups' logical records → their row.
    let mut rows: HashMap<u32, usize> = HashMap::new();
    for line in geo.lines() {
        let f: Vec<&str> = line.split('|').collect();
        if f.len() <= GEO.6 || f[GEO.0] != BLOCK_GROUP || f[GEO.1] != "00" {
            continue;
        }
        let num = |k: usize| {
            f[k].trim()
                .parse::<f64>()
                .map_err(|e| format!("{code} geo field {k} {:?}: {e}", f[k]))
        };
        let record: u32 = f[GEO.2]
            .parse()
            .map_err(|e| format!("{code} record {:?}: {e}", f[GEO.2]))?;
        rows.insert(record, t.geoid.len());
        // 1500000US080010078011 → 080010078011.
        t.geoid
            .push(f[GEO.3].rsplit("US").next().unwrap_or(f[GEO.3]).into());
        t.land.push(num(GEO.4)?);
        t.lat.push(num(GEO.5)?);
        t.lon.push(num(GEO.6)?);
        for c in &mut t.counts {
            c.push(0);
        }
    }
    let mut found = 0;
    for line in seg.lines() {
        let f: Vec<&str> = line.split('|').collect();
        let Some(&row) = f
            .get(SEG.0)
            .and_then(|r| r.parse::<u32>().ok())
            .and_then(|r| rows.get(&r))
        else {
            continue;
        };
        found += 1;
        let count = |k: usize| -> Result<u32, String> {
            let v = f
                .get(SEG.1 + k)
                .ok_or(format!("{code}: segment 1 is short"))?;
            v.trim()
                .parse()
                .map_err(|e| format!("{code} P2 field {k} {v:?}: {e}"))
        };
        let mut paired = 0;
        for (c, (name, k)) in COUNTS.iter().enumerate() {
            if *k == usize::MAX {
                continue;
            }
            let n = count(*k)?;
            if name.contains('_') && *name != "two_or_more" {
                paired += n;
            }
            t.counts[c][row] = n;
        }
        let (multi, two) = (index("multi"), index("two_or_more"));
        t.counts[multi][row] = t.counts[two][row].checked_sub(paired).ok_or(format!(
            "{code}: record {row}'s pairs outnumber its two or more races"
        ))?;
    }
    if found != rows.len() {
        return Err(format!(
            "{code}: {} block groups, but counts for {found}",
            rows.len()
        ));
    }
    Ok(())
}

/// A column's place in COUNTS.
fn index(name: &str) -> usize {
    COUNTS.iter().position(|(n, _)| *n == name).unwrap()
}

/// The table as Parquet (zstd), the counts but two or more races in all (the pairs and `multi` add up to it).
fn parquet(t: &BlockGroups) -> Result<Vec<u8>, String> {
    let mut fields = vec![
        Field::new("geoid", DataType::Utf8, false),
        Field::new("lat", DataType::Float64, false),
        Field::new("lon", DataType::Float64, false),
        Field::new("land", DataType::Float64, false),
    ];
    let mut columns: Vec<ArrayRef> = vec![
        Arc::new(StringArray::from(t.geoid.clone())),
        Arc::new(Float64Array::from(t.lat.clone())),
        Arc::new(Float64Array::from(t.lon.clone())),
        Arc::new(Float64Array::from(t.land.clone())),
    ];
    for (c, (name, _)) in COUNTS.iter().enumerate() {
        if *name == "two_or_more" {
            continue;
        }
        fields.push(Field::new(*name, DataType::UInt32, false));
        columns.push(Arc::new(UInt32Array::from(t.counts[c].clone())));
    }
    let batch =
        RecordBatch::try_new(Arc::new(Schema::new(fields)), columns).map_err(|e| e.to_string())?;
    batch_parquet(&batch)
}

/// A batch as Parquet (zstd, one row group).
pub fn batch_parquet(batch: &RecordBatch) -> Result<Vec<u8>, String> {
    let props = WriterProperties::builder()
        .set_compression(Compression::ZSTD(
            ZstdLevel::try_new(9).map_err(|e| e.to_string())?,
        ))
        .build();
    let mut out = Vec::new();
    let mut w =
        ArrowWriter::try_new(&mut out, batch.schema(), Some(props)).map_err(|e| e.to_string())?;
    w.write(batch).map_err(|e| e.to_string())?;
    w.close().map_err(|e| e.to_string())?;
    Ok(out)
}

/// P2's groups, in the order a cell's mixes give their counts (the viewer's ancestry.ts reads them by these names).
pub const GROUPS: [&str; 12] = [
    "hispanic",
    "white",
    "black",
    "aian",
    "asian",
    "nhpi",
    "other",
    "white_black",
    "white_aian",
    "white_asian",
    "black_aian",
    "multi",
];

/// Every block group's counts (GROUPS') and tract (its GEOID's first 11 digits, as a number), by its row:
/// block-groups.parquet, read once (whole: it's small) and kept; empty where there's no such file.
static COUNTS_BY_ROW: std::sync::OnceLock<Result<Vec<Counted>, String>> =
    std::sync::OnceLock::new();
/// A block group's counts (GROUPS'), tract and land (m²).
type Counted = ([u32; 12], u64, f32);
/// Every block group's place's murder rate over the nation's (murders.rs: us-2020/murders.parquet), by its row; read
/// once (whole: a float each) and kept; empty where there's no such file.
static MURDERS_BY_ROW: std::sync::OnceLock<Result<Vec<f32>, String>> = std::sync::OnceLock::new();
/// Every country's mix (migrants.rs: world-2024/mixes.parquet), as a road graph's metadata has it, by UN code; read
/// once and kept; empty where there's no such file.
static COUNTRY_MIXES: std::sync::OnceLock<Result<HashMap<u32, serde_json::Value>, String>> =
    std::sync::OnceLock::new();

/// Who lives along each of a road graph's edges (in `frame`): each edge's mix, by its midpoint (the US block group its
/// cell is in, else the country; as an index into the mixes; u16::MAX: none, at sea or where no country's counted),
/// and the mixes (as road_table's metadata has them: a block group's GROUPS' counts, with its tract's splits and its
/// signature cars (cars.rs) where there are any; or a country's rows).
pub fn people(
    points: &[[f32; 2]],
    point_start: &[i32],
    frame: &crate::geodesy::Frame,
) -> Result<(Vec<u16>, Vec<serde_json::Value>), String> {
    let edges = point_start.len().saturating_sub(1);
    let ids: Vec<u64> = (0..edges)
        .map(|e| {
            let (a, b) = (point_start[e] as usize, point_start[e + 1] as usize);
            let p = points[(a + b) / 2];
            let [lon, lat] = frame.lon_lat(p[0] as f64, p[1] as f64);
            let (face, st) = crate::s2::lat_lon_to_face_st(lat, lon);
            crate::s2::cell_id(face, st, 30)
        })
        .collect();
    let (mut mix, mut mixes) = (vec![u16::MAX; edges], Vec::new());
    // A mix's index, by what it is (a block group's row; a country's code, apart).
    let mut index: HashMap<(bool, u32), u16> = HashMap::new();
    let counts = COUNTS_BY_ROW
        .get_or_init(read_counts)
        .as_ref()
        .map_err(Clone::clone)?;
    if !counts.is_empty() {
        let murders = MURDERS_BY_ROW
            .get_or_init(read_murders)
            .as_ref()
            .map_err(Clone::clone)?;
        let group = lookup(
            &format!("{}/us-2020/cells.parquet", root()),
            "block_group",
            &ids,
        )?;
        let tracts: Vec<u64> = group
            .iter()
            .flatten()
            .filter_map(|&row| Some(counts.get(row as usize)?.1))
            .collect();
        // A tract's groups' finer split, where the ACS says (else the viewer splits them as the nation's).
        let splits = tract_splits(&tracts)?;
        for (e, g) in group.into_iter().enumerate() {
            let Some((row, (c, tract, land))) =
                g.and_then(|row| Some((row, counts.get(row as usize)?)))
            else {
                continue;
            };
            if let Some(&m) = index.get(&(false, row)) {
                mix[e] = m;
                continue;
            }
            let cars = crate::cars::signatures(row, c, *land, *tract)?;
            let mut m = serde_json::json!({ "counts": c, "rural": crate::cars::rural(c, *land) });
            // Its census region (1 Northeast, 2 Midwest, 3 South, 4 West), from its division; none for Puerto Rico.
            if let Some(d) = crate::cars::division(*tract) {
                m["region"] = serde_json::json!([1, 1, 2, 2, 3, 3, 3, 4, 4][d]);
            }
            // Its place's murder rate over the nation's (murders.rs), where it's known.
            if let Some(&r) = murders.get(row as usize) {
                m["murders"] = serde_json::json!((r as f64 * 100.0).round() / 100.0);
            }
            if let Some(s) = splits.get(tract) {
                m["splits"] = s.clone();
            }
            if !cars.is_empty() {
                m["cars"] = serde_json::json!(cars);
            }
            mixes.push(m);
            mix[e] = (mixes.len() - 1) as u16;
            index.insert((false, row), mix[e]);
        }
    }
    let countries = COUNTRY_MIXES
        .get_or_init(read_country_mixes)
        .as_ref()
        .map_err(Clone::clone)?;
    let rest: Vec<usize> = (0..edges).filter(|&e| mix[e] == u16::MAX).collect();
    if !countries.is_empty() && !rest.is_empty() {
        let ids: Vec<u64> = rest.iter().map(|&e| ids[e]).collect();
        let country = lookup(
            &format!("{}/world-2024/cells.parquet", root()),
            "country",
            &ids,
        )?;
        for (&e, c) in rest.iter().zip(country) {
            let Some((code, rows)) = c.and_then(|code| Some((code, countries.get(&code)?))) else {
                continue;
            };
            mix[e] = *index.entry((true, code)).or_insert_with(|| {
                mixes.push(serde_json::json!({ "country": code, "rows": rows }));
                (mixes.len() - 1) as u16
            });
        }
    }
    Ok((mix, mixes))
}

/// The country at a point (its UN M49 code, as world-2024/cells.parquet has it); None at sea, or without that file.
pub fn country(lat: f64, lon: f64) -> Result<Option<u32>, String> {
    let (face, st) = crate::s2::lat_lon_to_face_st(lat, lon);
    let id = crate::s2::cell_id(face, st, 30);
    let url = format!("{}/world-2024/cells.parquet", root());
    Ok(lookup(&url, "country", &[id])?.into_iter().next().flatten())
}

/// Each id's value in a table of cell ranges (cells_parquet's: first, last, `value`), or none: reading only the row
/// groups that might hold them (their first ids reaching to the highest, last ids from the lowest).
pub fn lookup(url: &str, value: &str, ids: &[u64]) -> Result<Vec<Option<u32>>, String> {
    let (Some(&lo), Some(&hi)) = (ids.iter().min(), ids.iter().max()) else {
        return Ok(Vec::new());
    };
    let stat = |rg: &parquet::file::metadata::RowGroupMetaData, name: &str| {
        let c = rg
            .columns()
            .iter()
            .find(|c| c.column_path().string() == name)?;
        match c.statistics()? {
            parquet::file::statistics::Statistics::Int64(s) => {
                Some((*s.min_opt()? as u64, *s.max_opt()? as u64))
            }
            _ => None,
        }
    };
    let batches = crate::local::read_pruned(url, |rg| {
        stat(rg, "first").is_none_or(|(first, _)| first <= hi)
            && stat(rg, "last").is_none_or(|(_, last)| last >= lo)
    })
    .map_err(|e| e.to_string())?
    .unwrap_or_default();
    let (mut first, mut last, mut values) = (Vec::new(), Vec::new(), Vec::new());
    for b in &batches {
        let col = |name: &str| b.column_by_name(name).ok_or(format!("{url}: no {name}"));
        let u64s = |name: &str| -> Result<Vec<u64>, String> {
            Ok(col(name)?
                .as_any()
                .downcast_ref::<UInt64Array>()
                .ok_or(format!("{url}: {name}"))?
                .values()
                .to_vec())
        };
        first.extend(u64s("first")?);
        last.extend(u64s("last")?);
        let v = col(value)?
            .as_any()
            .downcast_ref::<UInt32Array>()
            .ok_or(format!("{url}: {value}"))?;
        values.extend(v.values().iter().copied());
    }
    // Each id's range (they're sorted by first id).
    Ok(ids
        .iter()
        .map(|&id| {
            let k = first.partition_point(|&f| f <= id);
            (k > 0 && last[k - 1] >= id).then(|| values[k - 1])
        })
        .collect())
}

/// world-2024/mixes.parquet's mixes, by country: rows of [share (rounded), ancestry, ancestry, hispanic 0/1]; empty
/// where there's no such file.
fn read_country_mixes() -> Result<HashMap<u32, serde_json::Value>, String> {
    let url = format!("{}/world-2024/mixes.parquet", root());
    let Some(size) = crate::s3::size(&url)? else {
        return Ok(HashMap::new());
    };
    let bytes = crate::s3::ranges(&url, &[(0, size)])?.remove(0);
    let reader = parquet::arrow::arrow_reader::ParquetRecordBatchReaderBuilder::try_new(bytes)
        .and_then(|b| b.build())
        .map_err(|e| format!("{url}: {e}"))?;
    let mut rows: HashMap<u32, Vec<serde_json::Value>> = HashMap::new();
    for batch in reader {
        let batch = batch.map_err(|e| format!("{url}: {e}"))?;
        let col = |name: &str| {
            batch
                .column_by_name(name)
                .ok_or(format!("{url}: no {name}"))
        };
        let code = col("code")?
            .as_any()
            .downcast_ref::<arrow_array::UInt16Array>()
            .ok_or("code")?;
        let origin = col("origin")?
            .as_any()
            .downcast_ref::<StringArray>()
            .ok_or("origin")?;
        let origin2 = col("origin2")?
            .as_any()
            .downcast_ref::<StringArray>()
            .ok_or("origin2")?;
        let hispanic = col("hispanic")?
            .as_any()
            .downcast_ref::<arrow_array::BooleanArray>()
            .ok_or("hispanic")?;
        let share = col("share")?
            .as_any()
            .downcast_ref::<Float64Array>()
            .ok_or("share")?;
        for r in 0..batch.num_rows() {
            rows.entry(code.value(r) as u32)
                .or_default()
                .push(serde_json::json!([
                    (share.value(r) * 1e6).round() / 1e6,
                    origin.value(r),
                    origin2.value(r),
                    hispanic.value(r) as u8
                ]));
        }
    }
    Ok(rows
        .into_iter()
        .map(|(code, r)| (code, serde_json::Value::Array(r)))
        .collect())
}

/// murders.parquet's rates, by row; empty where there's no such file.
fn read_murders() -> Result<Vec<f32>, String> {
    let url = format!("{}/us-2020/murders.parquet", root());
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
        let col = batch
            .column_by_name("murders")
            .and_then(|c| c.as_any().downcast_ref::<arrow_array::Float32Array>())
            .ok_or(format!("{url}: no murders"))?;
        out.extend_from_slice(col.values());
    }
    Ok(out)
}

/// block-groups.parquet's counts (GROUPS'), by row; empty where there's no such file.
fn read_counts() -> Result<Vec<Counted>, String> {
    let url = format!("{}/us-2020/block-groups.parquet", root());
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
        let cols: Vec<&UInt32Array> = GROUPS
            .iter()
            .map(|name| {
                batch
                    .column_by_name(name)
                    .and_then(|c| c.as_any().downcast_ref::<UInt32Array>())
                    .ok_or(format!("{url}: no {name}"))
            })
            .collect::<Result<_, _>>()?;
        let geoid = batch
            .column_by_name("geoid")
            .and_then(|c| c.as_any().downcast_ref::<StringArray>())
            .ok_or(format!("{url}: no geoid"))?;
        let land = batch
            .column_by_name("land")
            .and_then(|c| c.as_any().downcast_ref::<arrow_array::Float64Array>())
            .ok_or(format!("{url}: no land"))?;
        for r in 0..batch.num_rows() {
            let tract = geoid
                .value(r)
                .get(..11)
                .and_then(|t| t.parse().ok())
                .unwrap_or(0);
            out.push((
                std::array::from_fn(|k| cols[k].value(r)),
                tract,
                land.value(r) as f32,
            ));
        }
    }
    Ok(out)
}

/// Each of `tracts`' splits (us-acs-2024/splits.parquet: acs.rs), as a block group's mix has them: {group: [[weight,
/// ancestry, ancestry]]}; none for a tract without, or where there's no such file. Reads only the row groups that
/// might hold them.
fn tract_splits(tracts: &[u64]) -> Result<HashMap<u64, serde_json::Value>, String> {
    let (Some(&lo), Some(&hi)) = (tracts.iter().min(), tracts.iter().max()) else {
        return Ok(HashMap::new());
    };
    let url = format!("{}/us-acs-2024/splits.parquet", root());
    let stat = |rg: &parquet::file::metadata::RowGroupMetaData| {
        let c = rg
            .columns()
            .iter()
            .find(|c| c.column_path().string() == "tract")?;
        match c.statistics()? {
            parquet::file::statistics::Statistics::Int64(s) => {
                Some((*s.min_opt()? as u64, *s.max_opt()? as u64))
            }
            _ => None,
        }
    };
    let batches = crate::local::read_pruned(&url, |rg| {
        stat(rg).is_none_or(|(min, max)| min <= hi && max >= lo)
    })
    .map_err(|e| e.to_string())?
    .unwrap_or_default();
    let wanted: std::collections::HashSet<u64> = tracts.iter().copied().collect();
    let mut out: HashMap<u64, serde_json::Map<String, serde_json::Value>> = HashMap::new();
    for b in &batches {
        let col = |name: &str| b.column_by_name(name).ok_or(format!("{url}: no {name}"));
        let tract = col("tract")?
            .as_any()
            .downcast_ref::<UInt64Array>()
            .ok_or("tract")?;
        let group = col("group")?
            .as_any()
            .downcast_ref::<StringArray>()
            .ok_or("group")?;
        let origin = col("origin")?
            .as_any()
            .downcast_ref::<StringArray>()
            .ok_or("origin")?;
        let origin2 = col("origin2")?
            .as_any()
            .downcast_ref::<StringArray>()
            .ok_or("origin2")?;
        let weight = col("weight")?
            .as_any()
            .downcast_ref::<arrow_array::Float32Array>()
            .ok_or("weight")?;
        for r in 0..b.num_rows() {
            if !wanted.contains(&tract.value(r)) {
                continue;
            }
            let rows = out
                .entry(tract.value(r))
                .or_default()
                .entry(group.value(r))
                .or_insert_with(|| serde_json::Value::Array(Vec::new()));
            if let serde_json::Value::Array(rows) = rows {
                rows.push(serde_json::json!([
                    (weight.value(r) as f64 * 1e4).round() / 1e4,
                    origin.value(r),
                    origin2.value(r)
                ]));
            }
        }
    }
    Ok(out
        .into_iter()
        .map(|(t, m)| (t, serde_json::Value::Object(m)))
        .collect())
}
