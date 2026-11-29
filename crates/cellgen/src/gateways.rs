//! The world's ways in: airfields (OurAirports) and sea ports (NGA's World Port Index), one small table for the whole
//! globe, gateways.arrow, kept in S3 at <WORLD_S3>/gateways-v<VERSION>.arrow (gzipped). The viewer fetches it once, at
//! /world/: CloudFront reads it straight from the bucket (deploy/app.yml); for local dev the server answers it from
//! there (serve.rs). `cellgen gateways` builds it afresh from the sources and writes it.
//!
//!   kind     uint8                      KINDS: what it is
//!   name     utf8                       "Stellenbosch Airfield", "Port of Cape Town"
//!   country  dictionary<uint16, utf8>   ISO 3166-1 alpha-2
//!   lat, lon float64                    degrees
//!
//! OurAirports (public domain) is read from its published CSV; closed fields, heliports and balloon ports are left out.
//! The World Port Index (public domain, US NGA) is read from a public ArcGIS copy of it (NGA's own download turns
//! scripts away), its names (all capitals there) title-cased.

use arrow_array::types::UInt16Type;
use arrow_array::{
    ArrayRef, DictionaryArray, Float64Array, RecordBatch, StringArray, UInt8Array, UInt16Array,
};
use arrow_ipc::writer::FileWriter;
use arrow_schema::{Field, Schema};
use std::collections::HashMap;
use std::io::Write;
use std::sync::Arc;

/// Where world tables are kept, unless CELLGEN_WORLD_S3 says otherwise.
pub const WORLD_S3: &str = "s3://koldenworld-data-2/world";
/// The table's version: in its name, so a new one never meets an old one in a cache.
pub const VERSION: u32 = 1;
/// What a gateway is, by its `kind`.
pub const KINDS: [&str; 5] = [
    "small_airport",
    "medium_airport",
    "large_airport",
    "seaplane_base",
    "port",
];
const PORT: u8 = 4;

const AIRPORTS_CSV: &str = "https://davidmegginson.github.io/ourairports-data/airports.csv";
const PORTS_QUERY: &str = "https://services-eu1.arcgis.com/BuS9rtTsYEV5C0xh/ArcGIS/rest/services/World_Port_Index/FeatureServer/0/query";
/// Ports asked for at a time (the service's most).
const PORTS_PAGE: usize = 2000;

/// Where the world tables are (s3://…, no trailing slash).
pub fn world() -> String {
    std::env::var("CELLGEN_WORLD_S3")
        .unwrap_or_else(|_| WORLD_S3.into())
        .trim_end_matches('/')
        .into()
}

/// The table's file name.
pub fn file_name() -> String {
    format!("gateways-v{VERSION}.arrow")
}

/// The table as columns.
#[derive(Default)]
pub struct Table {
    pub kind: Vec<u8>,
    pub name: Vec<String>,
    pub country: Vec<String>,
    pub lat: Vec<f64>,
    pub lon: Vec<f64>,
}

/// Fetches both sources, builds the table and writes it to S3 (gzipped); says how it went through `log`.
pub async fn import(log: impl Fn(&str)) -> Result<(), String> {
    let http = reqwest::Client::builder()
        .user_agent("koldenworld-cellgen")
        .build()
        .map_err(|e| e.to_string())?;
    let mut t = Table::default();
    let csv = http
        .get(AIRPORTS_CSV)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| e.to_string())?;
    airports(&csv.text().await.map_err(|e| e.to_string())?, &mut t)?;
    log(&format!("{} airfields from OurAirports", t.kind.len()));
    let before = t.kind.len();
    ports(&http, &mut t).await?;
    log(&format!(
        "{} sea ports from the World Port Index",
        t.kind.len() - before
    ));
    let bytes = gzip(&arrow(&t)?)?;
    let url = format!("{}/{}", world(), file_name());
    log(&format!("{url}: {} KB gzipped", bytes.len() / 1024));
    crate::s3::put(
        &url,
        bytes,
        "application/vnd.apache.arrow.file",
        Some("gzip"),
        Some("public, max-age=86400"),
    )
    .await
}

/// OurAirports' airports.csv into the table: its open airfields (not heliports or balloon ports).
pub fn airports(csv: &str, t: &mut Table) -> Result<(), String> {
    let mut lines = csv.lines();
    let header = fields(lines.next().ok_or("airports.csv is empty")?);
    let col = |name: &str| {
        header
            .iter()
            .position(|h| h == name)
            .ok_or(format!("airports.csv has no {name}"))
    };
    let (kind, name, lat, lon, country) = (
        col("type")?,
        col("name")?,
        col("latitude_deg")?,
        col("longitude_deg")?,
        col("iso_country")?,
    );
    for line in lines {
        let f = fields(line);
        let Some(k) = f.get(kind).and_then(|k| KINDS.iter().position(|x| x == k)) else {
            continue;
        };
        let (Some(Ok(la)), Some(Ok(lo))) =
            (f.get(lat).map(|v| v.parse()), f.get(lon).map(|v| v.parse()))
        else {
            continue;
        };
        push(
            t,
            k as u8,
            f.get(name).cloned().unwrap_or_default(),
            f.get(country).cloned().unwrap_or_default(),
            la,
            lo,
        );
    }
    Ok(())
}

/// The World Port Index's ports into the table, a page at a time.
async fn ports(http: &reqwest::Client, t: &mut Table) -> Result<(), String> {
    for offset in (0..).step_by(PORTS_PAGE) {
        let url = format!(
            "{PORTS_QUERY}?where=1%3D1&outFields=PORT_NAME,COUNTRY,LATITUDE,LONGITUDE&returnGeometry=false\
             &orderByFields=OBJECTID&resultOffset={offset}&resultRecordCount={PORTS_PAGE}&f=json"
        );
        let page: serde_json::Value = http
            .get(url)
            .send()
            .await
            .and_then(|r| r.error_for_status())
            .map_err(|e| e.to_string())?
            .bytes()
            .await
            .map_err(|e| e.to_string())
            .and_then(|b| serde_json::from_slice(&b).map_err(|e| e.to_string()))?;
        let features = page["features"]
            .as_array()
            .ok_or(format!("the port index answered without features: {page}"))?;
        for f in features {
            let a = &f["attributes"];
            let (Some(name), Some(lat), Some(lon)) = (
                a["PORT_NAME"].as_str(),
                a["LATITUDE"].as_f64(),
                a["LONGITUDE"].as_f64(),
            ) else {
                continue;
            };
            push(
                t,
                PORT,
                format!("Port of {}", title_case(name)),
                a["COUNTRY"].as_str().unwrap_or_default().into(),
                lat,
                lon,
            );
        }
        if features.len() < PORTS_PAGE && page["exceededTransferLimit"].as_bool() != Some(true) {
            return Ok(());
        }
    }
    Ok(())
}

fn push(t: &mut Table, kind: u8, name: String, country: String, lat: f64, lon: f64) {
    t.kind.push(kind);
    t.name.push(name);
    t.country.push(country);
    t.lat.push(lat);
    t.lon.push(lon);
}

/// A CSV line's fields: quoted ones unquoted ("" inside them a quote). Quoted fields here never hold a line break.
pub fn fields(line: &str) -> Vec<String> {
    let (mut out, mut field, mut quoted, mut chars) =
        (Vec::new(), String::new(), false, line.chars().peekable());
    while let Some(c) = chars.next() {
        match c {
            '"' if quoted && chars.peek() == Some(&'"') => {
                field.push('"');
                chars.next();
            }
            '"' => quoted = !quoted,
            ',' if !quoted => out.push(std::mem::take(&mut field)),
            _ => field.push(c),
        }
    }
    out.push(field);
    out
}

/// "CAPE TOWN" → "Cape Town"; "PORT D'EHOALA" → "Port D'ehoala".
pub fn title_case(s: &str) -> String {
    s.split(' ')
        .map(|w| {
            let mut c = w.chars();
            c.next().map_or(String::new(), |f| {
                f.to_uppercase()
                    .chain(c.flat_map(char::to_lowercase))
                    .collect()
            })
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// The table as an Arrow IPC file.
pub fn arrow(t: &Table) -> Result<Vec<u8>, String> {
    let mut countries: Vec<&str> = Vec::new();
    let mut index: HashMap<&str, u16> = HashMap::new();
    let keys: Vec<u16> = t
        .country
        .iter()
        .map(|c| {
            *index.entry(c).or_insert_with(|| {
                countries.push(c);
                (countries.len() - 1) as u16
            })
        })
        .collect();
    let country = DictionaryArray::<UInt16Type>::try_new(
        UInt16Array::from(keys),
        Arc::new(StringArray::from(countries)),
    )
    .map_err(|e| e.to_string())?;
    let columns: Vec<ArrayRef> = vec![
        Arc::new(UInt8Array::from(t.kind.clone())),
        Arc::new(StringArray::from(t.name.clone())),
        Arc::new(country),
        Arc::new(Float64Array::from(t.lat.clone())),
        Arc::new(Float64Array::from(t.lon.clone())),
    ];
    let schema = Arc::new(Schema::new(
        columns
            .iter()
            .zip(["kind", "name", "country", "lat", "lon"])
            .map(|(c, n)| Field::new(n, c.data_type().clone(), false))
            .collect::<Vec<_>>(),
    ));
    let batch = RecordBatch::try_new(schema.clone(), columns).map_err(|e| e.to_string())?;
    let mut w = FileWriter::try_new(Vec::new(), &schema).map_err(|e| e.to_string())?;
    w.write(&batch).map_err(|e| e.to_string())?;
    w.into_inner().map_err(|e| e.to_string())
}

fn gzip(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let mut z = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::best());
    z.write_all(bytes).map_err(|e| e.to_string())?;
    z.finish().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_open_airfields_only() {
        let csv = "\"id\",\"type\",\"name\",\"latitude_deg\",\"longitude_deg\",\"iso_country\"\n\
                   1,\"small_airport\",\"Fisantekraal, \"\"Delta\"\" Strip\",-33.77,18.74,\"ZA\"\n\
                   2,\"heliport\",\"Hospital Pad\",-33.9,18.4,\"ZA\"\n\
                   3,\"closed\",\"Old Field\",-33.9,18.4,\"ZA\"\n\
                   4,\"large_airport\",\"Cape Town International Airport\",-33.9648,18.6017,\"ZA\"\n";
        let mut t = Table::default();
        airports(csv, &mut t).unwrap();
        assert_eq!(
            t.name,
            [
                "Fisantekraal, \"Delta\" Strip",
                "Cape Town International Airport"
            ]
        );
        assert_eq!(t.kind, [0, 2]);
        assert_eq!(t.country, ["ZA", "ZA"]);
        assert!((t.lat[1] + 33.9648).abs() < 1e-9);
    }

    #[test]
    fn title_cases_port_names() {
        assert_eq!(title_case("CAPE TOWN"), "Cape Town");
        assert_eq!(title_case("SALDANHA BAY"), "Saldanha Bay");
    }

    #[test]
    fn writes_a_readable_table() {
        let mut t = Table::default();
        push(
            &mut t,
            PORT,
            "Port of Cape Town".into(),
            "ZA".into(),
            -33.9,
            18.43,
        );
        push(
            &mut t,
            0,
            "Stellenbosch Airfield".into(),
            "ZA".into(),
            -33.98,
            18.82,
        );
        let bytes = arrow(&t).unwrap();
        let mut r =
            arrow_ipc::reader::FileReader::try_new(std::io::Cursor::new(bytes), None).unwrap();
        let batch = r.next().unwrap().unwrap();
        assert_eq!(batch.num_rows(), 2);
        assert_eq!(batch.schema().field(1).name(), "name");
    }
}
