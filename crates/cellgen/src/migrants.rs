//! Who lives where, the world over, a country at a time: first, who was born where. The UN's International Migrant
//! Stock 2024 (UN DESA, Population Division; CC BY 3.0 IGO) counts, for each of 235 countries and areas, the people
//! living there born in each other (at mid-2024), and its total population. `cellgen demographics world` fetches its
//! two workbooks (kept under data/demographics/world-2024/ and in S3 <DEMOGRAPHICS_S3>/world-2024/source/, as
//! fetched, as demographics.rs keeps the US's) and writes, to <DEMOGRAPHICS_S3>/world-2024/:
//!
//!   countries.parquet, one row per country or area, by code:
//!     code          uint16    its UN M49 code
//!     name          utf8      as the UN names it (without its footnote's *)
//!     people        uint64    its population
//!     migrants      uint64    those born elsewhere
//!
//!   migrants.parquet, one row per country and birthplace (those with anyone), by country:
//!     destination   uint16    where they live (M49)
//!     origin        uint16    where they were born (M49; OTHERS: not known)
//!     migrants      uint32    how many
//!
//! The workbooks give regions and income groups too (their codes from REGIONS up), left out: each is its countries
//! (but Southern Europe, 1.7 million more than its countries' people, without a row of their own: Kosovo's, likely).

use crate::cover;
use crate::demographics::{Outline, batch_parquet, cells_parquet, cover_all, fetched, root};
use arrow_array::{RecordBatch, StringArray, UInt16Array, UInt32Array, UInt64Array};
use arrow_schema::{DataType, Field, Schema};
use calamine::{Data, Reader, Xlsx};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

/// This dataset's folder, here and in S3.
const DATASET: &str = "world-2024";
const FILES: &str =
    "https://www.un.org/development/desa/pd/sites/www.un.org.development.desa.pd/files";
/// Migrants by destination and origin (Table 1), and the destinations' populations (Table 2, thousands).
const BY_ORIGIN: &str = "undesa_pd_2024_ims_stock_by_sex_destination_and_origin.xlsx";
const BY_DESTINATION: &str = "undesa_pd_2024_ims_stock_by_sex_and_destination.xlsx";
/// The year read (the first column headed so is both sexes').
const YEAR: &str = "2024";
/// Codes from here up are regions or groups of countries; the world is one, as an origin: all of them.
const REGIONS: u32 = 900;
const WORLD: u32 = 900;
/// Born somewhere not known.
const OTHERS: u32 = 2003;
/// The UN's geographic subregions (M49): each country is listed under one, in Table 1.
const SUBREGIONS: [u32; 22] = [
    910, 911, 912, 913, 914, 5500, 906, 5501, 920, 922, 923, 924, 925, 926, 915, 916, 931, 905,
    927, 928, 954, 957,
];
/// Who the people born in each place are (see its header).
const NATIVES: &str = include_str!("natives.csv");
/// A mix's rows smaller than this share are left out (the rest scaled up to make the whole).
const LEAST: f64 = 1e-5;
/// The countries' outlines: Natural Earth's map units (public domain; overseas departments and the like apart from
/// their country, as the UN counts them).
const OUTLINES: &str =
    "https://naciscdn.org/naturalearth/10m/cultural/ne_10m_admin_0_map_units.zip";
/// The finest cells the outlines are drawn with (about 1 km, along borders and coasts).
const LEVEL: u32 = 13;
/// Map units (by GEOUNIT or ADMIN) whose people are counted with a UN country's, or best drawn as one's: Kosovo's
/// (Albanian, mostly; the UN counts Kosovo in no country), Northern Cyprus's (Turkish), and units Natural Earth gives
/// no code or a wrong one.
const SAME_AS: [(&str, u16); 12] = [
    ("Kosovo", 8),
    ("Northern Cyprus", 792),
    ("Somaliland", 706),
    ("Siachen Glacier", 356),
    ("Baykonur Cosmodrome", 398),
    ("Antigua and Barbuda", 28),
    ("Cyprus No Mans Area", 196),
    ("Dhekelia Sovereign Base Area", 196),
    ("Akrotiri Sovereign Base Area", 196),
    ("US Naval Base Guantanamo Bay", 840),
    ("Korean Demilitarized Zone (south)", 410),
    ("Paracel Islands", 156),
];
/// Codes counted under another's: metropolitan France, Jersey and Guernsey (the UN's Channel Islands), Åland,
/// Svalbard, and Australia's islands (Norfolk, Christmas, Cocos).
const SAME_CODE: [(u16, u16); 8] = [
    (249, 250),
    (831, 830),
    (832, 830),
    (248, 246),
    (744, 578),
    (574, 36),
    (162, 36),
    (166, 36),
];

/// The countries, as columns, by code.
#[derive(Default)]
struct Countries {
    code: Vec<u16>,
    name: Vec<String>,
    /// Its UN subregion (SUBREGIONS).
    region: Vec<u16>,
    people: Vec<u64>,
    migrants: Vec<u64>,
}

/// A row of a mix: its ancestries (the viewer's ANCESTRY names; "us": the US's mix, sim/ancestry.ts US_2020), Hispanic
/// or not, and its share.
#[derive(Clone)]
pub struct Row {
    pub origin: String,
    pub origin2: String,
    pub hispanic: bool,
    pub share: f64,
}

/// Fetches the workbooks (or reads them, kept), reads their countries, and writes them to S3.
pub async fn import(log: impl Fn(&str)) -> Result<(), String> {
    let http = reqwest::Client::builder()
        .user_agent("koldenworld-cellgen")
        .build()
        .map_err(|e| e.to_string())?;
    let by_origin = fetched(&http, &format!("{FILES}/{BY_ORIGIN}"), DATASET, BY_ORIGIN).await?;
    let by_destination = fetched(
        &http,
        &format!("{FILES}/{BY_DESTINATION}"),
        DATASET,
        BY_DESTINATION,
    )
    .await?;
    let (mut countries, pairs) = read_migrants(&by_origin)?;
    let population = read_population(&by_destination)?;
    let mut unnamed = Vec::new();
    for name in &countries.name {
        match population.get(name) {
            Some(&n) => countries.people.push(n),
            None => {
                unnamed.push(name.clone());
                countries.people.push(0);
            }
        }
    }
    if !unnamed.is_empty() {
        return Err(format!("no population for {}", unnamed.join(", ")));
    }
    // Each country's birthplaces add up to its migrants (or say how far off).
    let mut born: HashMap<u16, u64> = HashMap::new();
    for (d, n) in pairs.0.iter().zip(&pairs.2) {
        *born.entry(*d).or_default() += *n as u64;
    }
    let off: Vec<String> = countries
        .code
        .iter()
        .zip(&countries.migrants)
        .zip(&countries.name)
        .filter(|((c, m), _)| born.get(c).copied().unwrap_or(0) != **m)
        .map(|((c, m), name)| format!("{name} ({m} vs {})", born.get(c).copied().unwrap_or(0)))
        .collect();
    let (people, migrants): (u64, u64) = (
        countries.people.iter().sum(),
        countries.migrants.iter().sum(),
    );
    log(&format!(
        "{} countries, {people} people, {migrants} born elsewhere ({} by birthplace); birthplaces don't add up for {}{}",
        countries.code.len(),
        pairs.0.len(),
        off.len(),
        if off.is_empty() {
            String::new()
        } else {
            format!(": {}", off.join(", "))
        }
    ));
    let url = format!("{}/{DATASET}/countries.parquet", root());
    let bytes = countries_parquet(&countries)?;
    log(&format!("{url}: {} KB", bytes.len() / 1024));
    crate::s3::put(&url, bytes, "application/vnd.apache.parquet", None, None).await?;
    let url = format!("{}/{DATASET}/migrants.parquet", root());
    let bytes = migrants_parquet(&pairs)?;
    log(&format!("{url}: {} KB", bytes.len() / 1024));
    crate::s3::put(&url, bytes, "application/vnd.apache.parquet", None, None).await?;
    // Each country's mix: its native-born, and its migrants each as their birthplace's.
    let natives = natives()?;
    let mixes = mixes(&countries, &pairs, &natives)?;
    for name in [
        "Japan",
        "Brazil",
        "Israel",
        "United Arab Emirates",
        "Germany",
        "Nigeria",
    ] {
        let Some(k) = countries.name.iter().position(|n| n == name) else {
            continue;
        };
        let mut rows = mixes[k].clone();
        rows.sort_by(|a, b| b.share.total_cmp(&a.share));
        let top: Vec<String> = rows
            .iter()
            .take(6)
            .map(|r| {
                let both = if r.origin2 == r.origin {
                    String::new()
                } else {
                    format!("+{}", r.origin2)
                };
                format!(
                    "{}{both}{} {:.1}",
                    r.origin,
                    if r.hispanic { " (H)" } else { "" },
                    100.0 * r.share
                )
            })
            .collect();
        log(&format!("{name}: {} rows; {}", rows.len(), top.join(", ")));
    }
    let url = format!("{}/{DATASET}/mixes.parquet", root());
    let bytes = mixes_parquet(&countries.code, &mixes)?;
    log(&format!("{url}: {} KB", bytes.len() / 1024));
    crate::s3::put(&url, bytes, "application/vnd.apache.parquet", None, None).await?;
    // Their outlines (Natural Earth's map units, 1:10,000,000), onto S2 cells.
    let zip = fetched(&http, OUTLINES, DATASET, "ne_10m_admin_0_map_units.zip").await?;
    let outlines = country_outlines(&zip, &countries.code, &log)?;
    let started = std::time::Instant::now();
    let (cells, twice) = cover::merged(cover_all(&outlines, cover::cover_large, LEVEL));
    log(&format!(
        "{} ranges of cells in {:.0} s; {twice} leaf cells claimed twice",
        cells.first.len(),
        started.elapsed().as_secs_f64()
    ));
    let bytes = cells_parquet(&cells, "country")?;
    let url = format!("{}/{DATASET}/cells.parquet", root());
    log(&format!("{url}: {} KB", bytes.len() / 1024));
    crate::s3::put(&url, bytes, "application/vnd.apache.parquet", None, None).await
}

/// The countries' outlines (from Natural Earth's zip, unpacked beside it), each by its UN code: the unit's UN_A3, else
/// its ISO_N3_EH (the same codes, filled in where Natural Earth left UN_A3 out), else SAME_AS's; those that are none of
/// the UN's countries (Antarctica, uninhabited islands) left out, and said.
fn country_outlines(
    zip: &PathBuf,
    codes: &[u16],
    log: &impl Fn(&str),
) -> Result<Vec<Outline>, String> {
    let dir = zip.with_extension("");
    let shp = dir.join("ne_10m_admin_0_map_units.shp");
    if !shp.exists() {
        let file = std::fs::File::open(zip).map_err(|e| e.to_string())?;
        zip::ZipArchive::new(file)
            .and_then(|mut a| a.extract(&dir))
            .map_err(|e| format!("{}: {e}", zip.display()))?;
    }
    let mut reader =
        shapefile::Reader::from_path(&shp).map_err(|e| format!("{}: {e}", shp.display()))?;
    let (mut out, mut left) = (Vec::new(), Vec::new());
    for shape in reader.iter_shapes_and_records() {
        let (shape, record) = shape.map_err(|e| e.to_string())?;
        let field = |name: &str| match record.get(name) {
            Some(shapefile::dbase::FieldValue::Character(Some(v))) => v.trim().to_string(),
            _ => String::new(),
        };
        let (unit, admin) = (field("GEOUNIT"), field("ADMIN"));
        let positive = |v: String| v.parse::<i32>().ok().filter(|&n| n > 0).map(|n| n as u16);
        let code = SAME_AS
            .iter()
            .find(|(name, _)| *name == unit || *name == admin)
            .map(|&(_, code)| code)
            .or_else(|| positive(field("UN_A3")))
            .or_else(|| positive(field("ISO_N3_EH")))
            .map(|c| {
                SAME_CODE
                    .iter()
                    .find(|(from, _)| *from == c)
                    .map_or(c, |&(_, to)| to)
            });
        let (Some(code), shapefile::Shape::Polygon(polygon)) =
            (code.filter(|c| codes.contains(c)), shape)
        else {
            left.push(unit);
            continue;
        };
        let rings = polygon
            .rings()
            .iter()
            .map(|r| r.points().iter().map(|p| [p.x, p.y]).collect())
            .collect();
        out.push((code as u32, rings));
    }
    let found: std::collections::HashSet<u32> = out.iter().map(|o| o.0).collect();
    let missing: Vec<u16> = codes
        .iter()
        .copied()
        .filter(|c| !found.contains(&(*c as u32)))
        .collect();
    log(&format!(
        "{} outlines; left out: {}; no outline: {missing:?}",
        out.len(),
        left.join(", ")
    ));
    Ok(out)
}

/// natives.csv, by code (a country's or a subregion's): its basis (true: total) and rows (shares adding up to 1).
pub fn natives() -> Result<HashMap<u16, (bool, Vec<Row>)>, String> {
    let mut out: HashMap<u16, (bool, Vec<Row>)> = HashMap::new();
    let lines = NATIVES
        .lines()
        .filter(|l| !l.starts_with('#') && !l.trim().is_empty());
    for line in lines.skip(1) {
        // The name may be quoted (with commas); the source, last, may have commas too.
        let bad = || format!("natives.csv: {line}");
        let (code, rest) = line.split_once(',').ok_or_else(bad)?;
        let rest = match rest.strip_prefix('"') {
            Some(quoted) => quoted.split_once("\",").ok_or_else(bad)?.1,
            None => rest.split_once(',').ok_or_else(bad)?.1,
        };
        let f: Vec<&str> = rest.splitn(6, ',').collect();
        let [basis, share, origin, origin2, hispanic, _] = f[..] else {
            return Err(bad());
        };
        let code: u16 = code
            .parse()
            .map_err(|e| format!("natives.csv: {line}: {e}"))?;
        let entry = out.entry(code).or_insert((basis == "total", Vec::new()));
        entry.1.push(Row {
            origin: origin.into(),
            origin2: if origin2.is_empty() {
                origin.into()
            } else {
                origin2.into()
            },
            hispanic: hispanic == "1",
            share: share
                .parse()
                .map_err(|e| format!("natives.csv: {line}: {e}"))?,
        });
    }
    for (code, (_, rows)) in &mut out {
        let total: f64 = rows.iter().map(|r| r.share).sum();
        if (total - 100.0).abs() > 1.0 {
            return Err(format!("natives.csv: {code}'s shares add up to {total}"));
        }
        for r in rows.iter_mut() {
            r.share /= total;
        }
    }
    Ok(out)
}

/// Each country's mix (by `countries`' order): a census of everyone's (natives.csv, total), or its native-born (its
/// natives.csv rows, else its subregion's) and its migrants, each as their birthplace's native-born (those born where
/// it isn't known left out).
fn mixes(
    countries: &Countries,
    pairs: &Pairs,
    natives: &HashMap<u16, (bool, Vec<Row>)>,
) -> Result<Vec<Vec<Row>>, String> {
    let region: HashMap<u16, u16> = countries
        .code
        .iter()
        .copied()
        .zip(countries.region.iter().copied())
        .collect();
    let native = |code: u16| -> Result<&Vec<Row>, String> {
        natives
            .get(&code)
            .or_else(|| natives.get(region.get(&code)?))
            .map(|(_, rows)| rows)
            .ok_or(format!("no natives for {code}"))
    };
    let mut out = Vec::new();
    for (k, &code) in countries.code.iter().enumerate() {
        if let Some((true, rows)) = natives.get(&code) {
            out.push(rows.clone());
            continue;
        }
        let mut sum: HashMap<(String, String, bool), f64> = HashMap::new();
        let mut add = |rows: &Vec<Row>, n: f64| {
            for r in rows {
                // A pair's order doesn't matter (the viewer blends them either way).
                let (a, b) = if r.origin <= r.origin2 {
                    (&r.origin, &r.origin2)
                } else {
                    (&r.origin2, &r.origin)
                };
                *sum.entry((a.clone(), b.clone(), r.hispanic)).or_default() += r.share * n;
            }
        };
        add(
            native(code)?,
            countries.people[k].saturating_sub(countries.migrants[k]) as f64,
        );
        let at = pairs.0.partition_point(|&d| d < code);
        for i in at..pairs.0.len() {
            if pairs.0[i] != code {
                break;
            }
            if pairs.1[i] as u32 != OTHERS {
                add(native(pairs.1[i])?, pairs.2[i] as f64);
            }
        }
        let total: f64 = sum.values().sum();
        let kept: f64 = sum.values().filter(|&&n| n / total >= LEAST).sum();
        let mut rows: Vec<Row> = sum
            .into_iter()
            .filter(|(_, n)| n / total >= LEAST)
            .map(|((origin, origin2, hispanic), n)| Row {
                origin,
                origin2,
                hispanic,
                share: n / kept,
            })
            .collect();
        rows.sort_by(|a, b| b.share.total_cmp(&a.share));
        out.push(rows);
    }
    Ok(out)
}

/// Migrants by destination and origin: (destination, origin, migrants) as columns.
type Pairs = (Vec<u16>, Vec<u16>, Vec<u32>);

/// Table 1's countries (codes, names, migrants: their row from the world; no population yet), and their migrants by
/// birthplace, both by code.
fn read_migrants(path: &PathBuf) -> Result<(Countries, Pairs), String> {
    let table = sheet(path, "Table 1")?;
    let (head, columns) = header(
        &table,
        &[
            "Region, development group, country or area of destination",
            "Location code of destination",
            "Location code of origin",
            YEAR,
        ],
    )
    .ok_or(format!("{}: Table 1 has no header", path.display()))?;
    let [name, destination, origin, year] = columns;
    let (mut countries, mut pairs) = (Countries::default(), Pairs::default());
    let mut rows: Vec<(u32, u32, String, u64)> = Vec::new();
    // Each country's subregion: the last one listed before it.
    let (mut region, mut regions) = (0u32, HashMap::new());
    for row in table.rows().skip(head + 1) {
        let (Some(d), Some(o)) = (number(&row[destination]), number(&row[origin])) else {
            continue;
        };
        let (d, o) = (d as u32, o as u32);
        if o == WORLD && SUBREGIONS.contains(&d) {
            region = d;
        } else if o == WORLD && d < REGIONS {
            regions.insert(d, region);
        }
        let n = number(&row[year]).unwrap_or(0.0);
        rows.push((d, o, named(&row[name]), n as u64));
    }
    rows.sort_by_key(|r| (r.0, r.1));
    for (d, o, name, n) in rows {
        if d >= REGIONS {
            continue;
        }
        if o == WORLD {
            let region = *regions
                .get(&d)
                .filter(|&&r| r != 0)
                .ok_or(format!("{name}: no subregion"))?;
            countries.code.push(d as u16);
            countries.name.push(name);
            countries.region.push(region as u16);
            countries.migrants.push(n);
        } else if (o < REGIONS || o == OTHERS) && n > 0 {
            pairs.0.push(d as u16);
            pairs.1.push(o as u16);
            pairs.2.push(n as u32);
        }
    }
    Ok((countries, pairs))
}

/// Table 2's populations (people, from thousands), by name.
fn read_population(path: &PathBuf) -> Result<HashMap<String, u64>, String> {
    let table = sheet(path, "Table 2")?;
    let (head, [name, year]) = header(
        &table,
        &["Region, development group, country or area", YEAR],
    )
    .ok_or(format!("{}: Table 2 has no header", path.display()))?;
    Ok(table
        .rows()
        .skip(head + 1)
        .filter_map(|row| {
            Some((
                named(&row[name]),
                (number(&row[year])? * 1000.0).round() as u64,
            ))
        })
        .collect())
}

/// A workbook's sheet, by name.
fn sheet(path: &PathBuf, name: &str) -> Result<calamine::Range<Data>, String> {
    let mut book: Xlsx<_> =
        calamine::open_workbook(path).map_err(|e| format!("{}: {e}", path.display()))?;
    book.worksheet_range(name)
        .map_err(|e| format!("{}: {name}: {e}", path.display()))
}

/// The header row (the first with all of `names`) and the column of each (its first).
fn header<const N: usize>(
    table: &calamine::Range<Data>,
    names: &[&str; N],
) -> Option<(usize, [usize; N])> {
    table.rows().enumerate().find_map(|(r, row)| {
        let at = |name: &str| row.iter().position(|c| text(c) == name);
        let columns: Vec<usize> = names.iter().filter_map(|n| at(n)).collect();
        Some((r, columns.try_into().ok()?))
    })
}

/// A cell's number (a code, a count), if it is one.
fn number(c: &Data) -> Option<f64> {
    match c {
        Data::Int(n) => Some(*n as f64),
        Data::Float(n) => Some(*n),
        Data::String(s) => s.trim().parse().ok(),
        _ => None,
    }
}

/// A cell's text (a name, a heading), trimmed; numbers as written.
fn text(c: &Data) -> String {
    match c {
        Data::String(s) => s.trim().into(),
        Data::Int(n) => n.to_string(),
        Data::Float(n) if n.fract() == 0.0 => (*n as i64).to_string(),
        Data::Float(n) => n.to_string(),
        _ => String::new(),
    }
}

/// A country's name, without the * that marks a footnote.
fn named(c: &Data) -> String {
    text(c).trim_end_matches('*').into()
}

/// The countries as Parquet.
fn countries_parquet(c: &Countries) -> Result<Vec<u8>, String> {
    let schema = Schema::new(vec![
        Field::new("code", DataType::UInt16, false),
        Field::new("name", DataType::Utf8, false),
        Field::new("region", DataType::UInt16, false),
        Field::new("people", DataType::UInt64, false),
        Field::new("migrants", DataType::UInt64, false),
    ]);
    let batch = RecordBatch::try_new(
        Arc::new(schema),
        vec![
            Arc::new(UInt16Array::from(c.code.clone())),
            Arc::new(StringArray::from(c.name.clone())),
            Arc::new(UInt16Array::from(c.region.clone())),
            Arc::new(UInt64Array::from(c.people.clone())),
            Arc::new(UInt64Array::from(c.migrants.clone())),
        ],
    )
    .map_err(|e| e.to_string())?;
    batch_parquet(&batch)
}

/// The countries' mixes as Parquet, a row per country and row of its mix.
fn mixes_parquet(codes: &[u16], mixes: &[Vec<Row>]) -> Result<Vec<u8>, String> {
    let rows = mixes
        .iter()
        .zip(codes)
        .flat_map(|(m, &c)| m.iter().map(move |r| (c, r)));
    let (mut code, mut origin, mut origin2, mut hispanic, mut share) =
        (Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new());
    for (c, r) in rows {
        code.push(c);
        origin.push(r.origin.clone());
        origin2.push(r.origin2.clone());
        hispanic.push(r.hispanic);
        share.push(r.share);
    }
    let schema = Schema::new(vec![
        Field::new("code", DataType::UInt16, false),
        Field::new("origin", DataType::Utf8, false),
        Field::new("origin2", DataType::Utf8, false),
        Field::new("hispanic", DataType::Boolean, false),
        Field::new("share", DataType::Float64, false),
    ]);
    let batch = RecordBatch::try_new(
        Arc::new(schema),
        vec![
            Arc::new(UInt16Array::from(code)),
            Arc::new(StringArray::from(origin)),
            Arc::new(StringArray::from(origin2)),
            Arc::new(arrow_array::BooleanArray::from(hispanic)),
            Arc::new(arrow_array::Float64Array::from(share)),
        ],
    )
    .map_err(|e| e.to_string())?;
    batch_parquet(&batch)
}

/// The migrants by birthplace as Parquet.
fn migrants_parquet(p: &Pairs) -> Result<Vec<u8>, String> {
    let schema = Schema::new(vec![
        Field::new("destination", DataType::UInt16, false),
        Field::new("origin", DataType::UInt16, false),
        Field::new("migrants", DataType::UInt32, false),
    ]);
    let batch = RecordBatch::try_new(
        Arc::new(schema),
        vec![
            Arc::new(UInt16Array::from(p.0.clone())),
            Arc::new(UInt16Array::from(p.1.clone())),
            Arc::new(UInt32Array::from(p.2.clone())),
        ],
    )
    .map_err(|e| e.to_string())?;
    batch_parquet(&batch)
}
