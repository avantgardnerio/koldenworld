"""NHTS 2017 from the byu-transpolab/nhts2017 mirror (nhts.ornl.gov hangs) to Parquet plus value-label CSVs.

From data/nhts, fetch the .rda files and convert them:
    for f in nhts_vehicles nhts_households nhts_persons; do
        curl -sSfLO https://raw.githubusercontent.com/byu-transpolab/nhts2017/HEAD/data/$f.rda; done
    python3 -m venv .venv && .venv/bin/pip install rdata pandas pyarrow duckdb numpy scipy
    .venv/bin/python -I -W ignore ../../tools/cars/nhts_import.py
Writes nhts_{vehicles,households,persons}.parquet and {vehicle,household}_labels.csv (column, code, label: the
haven value labels, e.g. make 49 = Toyota, model 49040 = Camry).
"""
import csv

import pandas as pd
import rdata

TABLES = {'nhts_vehicles': 'vehicle_labels.csv', 'nhts_households': 'household_labels.csv', 'nhts_persons': None}


def main():
    for name, labels in TABLES.items():
        to_parquet(name)
        if labels:
            write_labels(f'{name}.rda', labels)


def to_parquet(name):
    df = pd.DataFrame(rdata.read_rda(f'{name}.rda')[name])
    for c in df.columns:
        if isinstance(df[c].dtype, pd.CategoricalDtype):
            df[c] = df[c].astype(str)
    df.to_parquet(f'{name}.parquet')
    print(name, df.shape)


def write_labels(rda, out):
    # rdata's conversion drops haven's labels, so walk the parsed R objects for each column's 'labels' attribute.
    df = rdata.parser.parse_file(rda).object.value[0]
    with open(out, 'w') as f:
        w = csv.writer(f)
        w.writerow(['column', 'code', 'label'])
        for name, col in zip(strs(attr(df, 'names')), df.value):
            lab = attr(col, 'labels')
            if lab is None:
                continue
            codes = strs(lab) if lab.info.type == rdata.parser.RObjectType.STR else list(lab.value)
            for c, l in zip(codes, strs(attr(lab, 'names'))):
                w.writerow([name, c, l])


def attr(obj, key):
    a = obj.attributes
    while a is not None:
        if a.tag is not None and tag_name(a.tag) == key:
            return a.value[0]
        a = a.value[1] if a.value is not None and len(a.value) > 1 else None
    return None


def tag_name(t):
    while getattr(t, 'referenced_object', None) is not None:
        t = t.referenced_object
    v = t.value
    return v.value.decode() if hasattr(v, 'value') else v.decode()


def strs(o):
    return [x.value.decode() if x.value is not None else None for x in o.value]


if __name__ == '__main__':
    main()
