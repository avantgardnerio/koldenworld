//! Who lives where in the US, finer: within each census group, where its people's families are from, by tract (a few
//! thousand people), from the American Community Survey's 5-year estimates (2020–2024, public domain). The 2020
//! Census (demographics.rs) says how many of a block group are Hispanic, Asian, ...; this says which: Mexican or
//! Cuban, Chinese or Indian or Filipino, Irish or Italian or Polish, Somali or Haitian. `cellgen demographics acs`
//! fetches the tables (kept under data/demographics/us-acs-2024/ and in S3 <DEMOGRAPHICS_S3>/us-acs-2024/source/, as
//! fetched) and writes each tract's split of each group, as the viewer's ancestries, to
//! <DEMOGRAPHICS_S3>/us-acs-2024/splits.parquet, sorted by tract:
//!
//!   tract       uint64    its GEOID (state, county, tract: 11 digits), as a number
//!   group       utf8      the census group split (GROUPS: P2's names, as demographics.rs has them)
//!   origin      utf8      the ancestries (sim/ancestry.ts ANCESTRY names; the same twice, if one)
//!   origin2     utf8
//!   weight      float32   its share of the group (a tract's group's add up to 1)
//!
//! The tables: B03001 (Hispanic or Latino by specific origin), B02015 (Asian alone by group), B02016 (Native Hawaiian
//! and Other Pacific Islander alone by group), B04006 (people reporting each ancestry: the white group's, by their
//! European and Middle Eastern ancestries; the Black group's African and West Indian ones, the rest African American).
//! An origin that's a country is drawn as that country's native-born are (natives.csv: migrants.rs), so a Mexican
//! American is drawn as a Mexican, a Chinese American as a Chinese. Origins not said ("Spanish", "Other Asian, not
//! specified", "American") are left out: the said ones stand for them.

use crate::demographics::{fetched, root};
use crate::migrants::{Row, natives};
use arrow_array::{Float32Array, RecordBatch, StringArray, UInt32Array, UInt64Array};
use arrow_schema::{DataType, Field, Schema};
use std::collections::HashMap;
use std::sync::Arc;

/// This dataset's folder, here and in S3.
const DATASET: &str = "us-acs-2024";
const ROOT: &str =
    "https://www2.census.gov/programs-surveys/acs/summary_file/2024/table-based-SF/data/5YRData";
/// A tract's GEO_ID: summary level 140, then its 11 digits.
const TRACT: &str = "1400000US";
/// Rows read at a time (by tract: a cell's few tracts are a row group or two).
const ROW_GROUP: usize = 65_536;

/// Where an origin's people are drawn from: a country (or subregion: natives.csv's code), or ancestries.
#[derive(Clone, Copy)]
enum Source {
    Country(u16),
    Pair(&'static str, &'static str),
}
use Source::{Country as C, Pair as P};
const NW: &str = "northwestEuropean";
const EE: &str = "eastEuropean";
const SE: &str = "southEuropean";
const WA: &str = "westAsian";
const WAF: &str = "westAfrican";

/// A table's origins (its column numbers: _E004 is 4) for a group.
struct Split {
    table: &'static str,
    group: &'static str,
    origins: &'static [(u32, Source)],
}

const SPLITS: [Split; 5] = [
    Split {
        table: "b03001",
        group: "hispanic",
        origins: &[
            (4, C(484)), // Mexican
            (5, C(630)), // Puerto Rican
            (6, C(192)), // Cuban
            (7, C(214)), // Dominican
            (9, C(188)), // Costa Rican
            (10, C(320)),
            (11, C(340)),
            (12, C(558)),
            (13, C(591)),
            (14, C(222)),
            (15, C(916)), // other Central American
            (17, C(32)),  // Argentinean
            (18, C(68)),
            (19, C(152)),
            (20, C(170)),
            (21, C(218)),
            (22, C(600)),
            (23, C(604)),
            (24, C(858)),
            (25, C(862)),
            (26, C(931)),    // other South American
            (28, P(SE, SE)), // Spaniard
        ],
    },
    Split {
        table: "b02015",
        group: "asian",
        origins: &[
            (2, C(156)),                                // Chinese
            (3, P("northeastAsian", "southeastAsian")), // Hmong
            (4, C(906)), // Japanese (Eastern Asia's: Japan has no row of its own)
            (5, C(906)), // Korean
            (6, C(496)),
            (7, C(906)), // Okinawan
            (8, C(158)), // Taiwanese
            (9, C(906)),
            (10, C(104)), // Burmese
            (11, C(920)), // Cambodian
            (12, C(608)), // Filipino
            (13, C(360)),
            (14, C(920)), // Laotian
            (15, C(458)),
            (16, P("northeastAsian", "southeastAsian")), // Mien
            (17, C(702)),
            (18, C(764)),
            (19, C(704)), // Vietnamese
            (20, C(920)),
            (21, C(356)), // Asian Indian
            (22, C(50)),
            (23, C(524)), // Bhutanese (in the US: Lhotshampa, Nepali-speaking)
            (24, C(524)),
            (25, C(586)),
            (26, P("northSouthAsian", "northSouthAsian")), // Sikh
            (27, C(144)),
            (28, C(5501)),
            (29, C(4)), // Afghan
            (30, C(398)),
            (31, C(860)),
            (32, C(5500)),
        ],
    },
    Split {
        table: "b02016",
        group: "nhpi",
        origins: &[
            (2, P("polynesian", "polynesian")), // Native Hawaiian
            (3, P("polynesian", "polynesian")), // Samoan
            (4, P("polynesian", "polynesian")), // Tongan
            (5, P("polynesian", "polynesian")),
            (6, P("austronesian", "polynesian")), // Chamorro
            (7, C(954)),                          // Chuukese
            (8, P("austronesian", "polynesian")), // Guamanian
            (9, C(954)),                          // Marshallese
            (10, C(954)),
            (11, C(242)), // Fijian
            (12, C(928)),
        ],
    },
    Split {
        table: "b04006",
        group: "white",
        origins: &[
            (3, P(SE, SE)),                          // Albanian
            (4, P(NW, NW)),                          // Alsatian
            (7, P("northAfrican", "northAfrican")),  // Egyptian
            (8, P(WA, WA)),                          // Iraqi
            (9, P(WA, WA)),                          // Jordanian
            (10, P(WA, WA)),                         // Lebanese
            (11, P("northAfrican", "northAfrican")), // Moroccan
            (12, P(WA, WA)),                         // Palestinian
            (13, P(WA, WA)),                         // Syrian
            (14, P(WA, WA)),                         // Arab
            (15, P(WA, WA)),
            (16, P(WA, WA)),             // Armenian
            (17, P(WA, WA)),             // Assyrian/Chaldean/Syriac
            (18, P(NW, NW)),             // Australian
            (19, P(NW, EE)),             // Austrian
            (20, P(SE, SE)),             // Basque
            (21, P(NW, NW)),             // Belgian
            (22, P(SE, SE)),             // Brazilian
            (23, P(NW, NW)),             // British
            (24, P(EE, SE)),             // Bulgarian
            (25, P(NW, NW)),             // Cajun
            (26, P(NW, NW)),             // Canadian
            (27, P(EE, EE)),             // Carpatho Rusyn
            (28, P("gaelic", "gaelic")), // Celtic
            (29, P(EE, SE)),             // Croatian
            (30, P(SE, SE)),             // Cypriot
            (31, P(EE, EE)),             // Czech
            (32, P(EE, EE)),
            (33, P("nordic", "nordic")), // Danish
            (34, P(NW, NW)),             // Dutch
            (35, P(EE, EE)),             // Eastern European
            (36, P(NW, NW)),             // English
            (37, P("nordic", "nordic")), // Estonian
            (38, P(NW, NW)),             // European
            (39, P("nordic", "nordic")), // Finnish
            (40, P(NW, NW)),             // French
            (41, P(NW, NW)),             // French Canadian
            (42, P(NW, NW)),             // German
            (43, P(NW, NW)),             // German Russian
            (44, P(SE, SE)),             // Greek
            (46, P(EE, EE)),             // Hungarian
            (47, P("nordic", "nordic")), // Icelander
            (48, P(WA, WA)),             // Iranian
            (49, P("gaelic", "gaelic")), // Irish
            (50, P(EE, WA)),             // Israeli
            (51, P(SE, SE)),             // Italian
            (52, P("nordic", "nordic")), // Latvian
            (53, P("nordic", "nordic")), // Lithuanian
            (54, P(NW, NW)),             // Luxembourger
            (55, P(SE, SE)),             // Macedonian
            (56, P(SE, SE)),             // Maltese
            (57, P(NW, NW)),             // New Zealander
            (58, P(NW, NW)),             // Northern European
            (59, P("nordic", "nordic")), // Norwegian
            (60, P(NW, NW)),             // Pennsylvania German
            (61, P(EE, EE)),             // Polish
            (62, P(SE, SE)),             // Portuguese
            (63, P(EE, SE)),             // Romanian
            (64, P(EE, EE)),             // Russian
            (65, P("nordic", "nordic")), // Scandinavian
            (66, P("gaelic", "gaelic")), // Scotch-Irish
            (67, P("gaelic", "gaelic")), // Scottish
            (68, P(EE, SE)),             // Serbian
            (69, P(EE, EE)),             // Slavic
            (70, P(EE, EE)),             // Slovak
            (71, P(EE, EE)),             // Slovene
            (72, P(EE, EE)),             // Soviet Union
            (83, P(NW, NW)),             // South African (in the US, mostly white)
            (89, P("nordic", "nordic")), // Swedish
            (90, P(NW, NW)),             // Swiss
            (91, P(WA, WA)),             // Turkish
            (92, P(EE, EE)),             // Ukrainian
            (93, P("gaelic", "gaelic")), // Welsh
            (107, P(EE, SE)),            // Yugoslavian
        ],
    },
    Split {
        table: "b04006",
        group: "black",
        origins: &[
            (74, P(WAF, SE)),                      // Cape Verdean
            (75, P("hornAfrican", "hornAfrican")), // Ethiopian
            (76, P(WAF, WAF)),                     // Ghanaian
            (77, P("bantu", "nilotic")),           // Kenyan
            (78, P(WAF, WAF)),                     // Liberian
            (79, P(WAF, WAF)),                     // Nigerian
            (80, P(WAF, WAF)),                     // Senegalese
            (81, P(WAF, WAF)),                     // Sierra Leonean
            (82, P("hornAfrican", "hornAfrican")), // Somali
            (84, P("northAfrican", "nilotic")),    // Sudanese
            (85, P("bantu", "bantu")),             // Ugandan
            (86, P("bantu", "bantu")),             // Zimbabwean
            (95, P(WAF, WAF)),                     // Bahamian
            (96, P(WAF, WAF)),                     // Barbadian
            (97, P(WAF, NW)),                      // Belizean
            (98, P(WAF, WAF)),                     // Bermudan
            (99, P(WAF, WAF)),                     // British West Indian
            (100, P(WAF, NW)),                     // Dutch West Indian
            (101, P(WAF, WAF)),                    // Haitian
            (102, P(WAF, WAF)),                    // Jamaican
            (103, P(WAF, WAF)),                    // Trinidadian and Tobagonian
            (104, P(WAF, WAF)),                    // U.S. Virgin Islander
            (105, P(WAF, WAF)),                    // West Indian
            (106, P(WAF, WAF)),
        ],
    },
];
/// The Black group's people not of a said African or West Indian origin: African American (West African, a fifth of
/// them with European ancestry, as sim/ancestry.ts US_GROUPS has it).
const AFRICAN_AMERICAN: [(f64, &str, &str); 2] = [(0.78, WAF, WAF), (0.22, WAF, NW)];

/// A tract's group's people by ancestries: (origin, origin2) → how many.
type Peoples = HashMap<(String, String), f64>;

/// A tract's split rows: (tract, group, origin, origin2, weight).
type Rows = (
    Vec<u64>,
    Vec<&'static str>,
    Vec<String>,
    Vec<String>,
    Vec<f32>,
);

/// Fetches the tables (or reads them, kept), splits each tract's groups, and writes them to S3.
pub async fn import(log: impl Fn(&str)) -> Result<(), String> {
    let http = reqwest::Client::builder()
        .user_agent("koldenworld-cellgen")
        .build()
        .map_err(|e| e.to_string())?;
    let natives = natives()?;
    let black = tract_black().await?;
    log(&format!(
        "{} tracts' Black people (the 2020 Census)",
        black.len()
    ));
    // (tract, group) → (origin, origin2) → people.
    let mut split: HashMap<(u64, &'static str), Peoples> = HashMap::new();
    let mut read: HashMap<&str, HashMap<u64, Vec<f64>>> = HashMap::new();
    for s in &SPLITS {
        if !read.contains_key(s.table) {
            let name = format!("acsdt5y2024-{}.dat", s.table);
            let path = fetched(&http, &format!("{ROOT}/{name}"), DATASET, &name).await?;
            let tracts = read_table(&path)?;
            log(&format!("{name}: {} tracts", tracts.len()));
            read.insert(s.table, tracts);
        }
        for (&tract, values) in &read[s.table] {
            let mut said = 0.0;
            let rows = split.entry((tract, s.group)).or_default();
            for &(column, from) in s.origins {
                let n = values.get(column as usize).copied().unwrap_or(0.0);
                if n <= 0.0 {
                    continue;
                }
                said += n;
                for (origin, origin2, share) in drawn(from, &natives)? {
                    *rows.entry((origin, origin2)).or_default() += n * share;
                }
            }
            if s.group == "black" {
                let rest = (black.get(&tract).copied().unwrap_or(0.0) - said).max(0.0);
                for (share, a, b) in AFRICAN_AMERICAN {
                    *rows.entry((a.into(), b.into())).or_default() += rest * share;
                }
            }
        }
    }
    let mut tracts: Vec<(u64, &'static str)> = split.keys().copied().collect();
    tracts.sort();
    let mut out = Rows::default();
    for key in tracts {
        let rows = &split[&key];
        let total: f64 = rows.values().sum();
        if total <= 0.0 {
            continue;
        }
        let mut rows: Vec<(&(String, String), &f64)> = rows.iter().collect();
        rows.sort_by(|a, b| b.1.total_cmp(a.1));
        for ((a, b), n) in rows {
            if n / total < 1e-3 {
                continue;
            }
            out.0.push(key.0);
            out.1.push(key.1);
            out.2.push(a.clone());
            out.3.push(b.clone());
            out.4.push((n / total) as f32);
        }
    }
    log(&format!("{} rows", out.0.len()));
    let bytes = splits_parquet(&out)?;
    let url = format!("{}/{DATASET}/splits.parquet", root());
    log(&format!("{url}: {} KB", bytes.len() / 1024));
    crate::s3::put(&url, bytes, "application/vnd.apache.parquet", None, None).await
}

/// Where an origin's people are drawn from, as rows (origin, origin2, share): a country's native-born (natives.csv;
/// an error if it hasn't a row), or a pair.
fn drawn(
    from: Source,
    natives: &HashMap<u16, (bool, Vec<Row>)>,
) -> Result<Vec<(String, String, f64)>, String> {
    Ok(match from {
        Source::Pair(a, b) => vec![(a.into(), b.into(), 1.0)],
        Source::Country(code) => natives
            .get(&code)
            .ok_or(format!("natives.csv has no {code}"))?
            .1
            .iter()
            .filter(|r| r.origin != "us")
            .map(|r| (r.origin.clone(), r.origin2.clone(), r.share))
            .collect(),
    })
}

/// A table's tracts: each one's estimates by column number (E001 at 1), from its pipe-separated file.
fn read_table(path: &std::path::Path) -> Result<HashMap<u64, Vec<f64>>, String> {
    let text = std::fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let mut lines = text.lines();
    let head: Vec<&str> = lines
        .next()
        .ok_or(format!("{}: empty", path.display()))?
        .split('|')
        .collect();
    // Each estimate's column, by its number (B03001_E004: 4).
    let estimates: Vec<(usize, usize)> = head
        .iter()
        .enumerate()
        .filter_map(|(k, h)| Some((k, h.split_once("_E")?.1.parse().ok()?)))
        .collect();
    let most = estimates.iter().map(|e| e.1).max().unwrap_or(0);
    let mut out = HashMap::new();
    for line in lines {
        let Some(geoid) = line.strip_prefix(TRACT) else {
            continue;
        };
        let f: Vec<&str> = line.split('|').collect();
        let Ok(tract) = geoid.split('|').next().unwrap_or("").parse::<u64>() else {
            continue;
        };
        let mut values = vec![0.0; most + 1];
        for &(k, n) in &estimates {
            values[n] = f.get(k).and_then(|v| v.parse().ok()).unwrap_or(0.0);
        }
        out.insert(tract, values);
    }
    Ok(out)
}

/// Each tract's Black people (not Hispanic, Black alone: P2's `black`), summed from its block groups
/// (us-2020/block-groups.parquet).
async fn tract_black() -> Result<HashMap<u64, f64>, String> {
    let url = format!("{}/us-2020/block-groups.parquet", root());
    let bytes = crate::s3::get(&url)
        .await?
        .ok_or(format!("{url}: none (run cellgen demographics first)"))?;
    let reader = parquet::arrow::arrow_reader::ParquetRecordBatchReaderBuilder::try_new(
        bytes::Bytes::from(bytes),
    )
    .and_then(|b| b.build())
    .map_err(|e| format!("{url}: {e}"))?;
    let mut out: HashMap<u64, f64> = HashMap::new();
    for batch in reader {
        let batch = batch.map_err(|e| format!("{url}: {e}"))?;
        let geoid = batch
            .column_by_name("geoid")
            .and_then(|c| c.as_any().downcast_ref::<StringArray>().cloned());
        let black = batch
            .column_by_name("black")
            .and_then(|c| c.as_any().downcast_ref::<UInt32Array>().cloned());
        let (Some(geoid), Some(black)) = (geoid, black) else {
            return Err(format!("{url}: no geoid or black"));
        };
        for r in 0..batch.num_rows() {
            if let Ok(tract) = geoid.value(r)[..11].parse::<u64>() {
                *out.entry(tract).or_default() += black.value(r) as f64;
            }
        }
    }
    Ok(out)
}

/// The splits as Parquet (sorted by tract, in row groups of ROW_GROUP: their stats find a cell's).
fn splits_parquet(r: &Rows) -> Result<Vec<u8>, String> {
    let schema = Arc::new(Schema::new(vec![
        Field::new("tract", DataType::UInt64, false),
        Field::new("group", DataType::Utf8, false),
        Field::new("origin", DataType::Utf8, false),
        Field::new("origin2", DataType::Utf8, false),
        Field::new("weight", DataType::Float32, false),
    ]));
    let mut out = Vec::new();
    for at in (0..r.0.len()).step_by(ROW_GROUP) {
        let end = (at + ROW_GROUP).min(r.0.len());
        let batch = RecordBatch::try_new(
            schema.clone(),
            vec![
                Arc::new(UInt64Array::from(r.0[at..end].to_vec())),
                Arc::new(StringArray::from(r.1[at..end].to_vec())),
                Arc::new(StringArray::from(r.2[at..end].to_vec())),
                Arc::new(StringArray::from(r.3[at..end].to_vec())),
                Arc::new(Float32Array::from(r.4[at..end].to_vec())),
            ],
        )
        .map_err(|e| e.to_string())?;
        out.push(batch);
    }
    batches_parquet(&schema, &out)
}

/// Batches as one Parquet file (zstd), a row group each.
fn batches_parquet(schema: &Arc<Schema>, batches: &[RecordBatch]) -> Result<Vec<u8>, String> {
    let props = parquet::file::properties::WriterProperties::builder()
        .set_compression(parquet::basic::Compression::ZSTD(
            parquet::basic::ZstdLevel::try_new(9).map_err(|e| e.to_string())?,
        ))
        .set_max_row_group_row_count(Some(ROW_GROUP))
        .build();
    let mut out = Vec::new();
    let mut w = parquet::arrow::ArrowWriter::try_new(&mut out, schema.clone(), Some(props))
        .map_err(|e| e.to_string())?;
    for b in batches {
        w.write(b).map_err(|e| e.to_string())?;
        w.flush().map_err(|e| e.to_string())?;
    }
    w.close().map_err(|e| e.to_string())?;
    Ok(out)
}
