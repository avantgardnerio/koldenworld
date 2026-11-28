"""The sea, for cellgen: osmdata.openstreetmap.de's water polygons (the OSM coastline, assembled and repaired by
osmcoastline, split into a grid with slight overlap) as one Parquet file in areas.parquet's layout, so cellgen loads
the sea as it loads multipolygons: each polygon a piece of one relation (id -1) tagged as sea water, its rings as
ring_ends / outer / lons / lats. Rows in Hilbert order of their bbox centers, 64 to a row group, so a cell's box reads
a few small row groups by their bbox statistics.

    curl -O https://osmdata.openstreetmap.de/download/water-polygons-split-4326.zip && unzip it
    python deploy/sea-polygons.py water-polygons-split-4326/water_polygons.shp sea-<date>.parquet

Needs pyogrio, shapely, pyarrow and numpy (a venv). Upload the file to s3://koldenworld-data-2/sea/.
"""

import json
import sys

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq
import pyogrio.raw
import shapely

ROW_GROUP = 64
TAGS = json.dumps({"type": "multipolygon", "natural": "water", "water": "sea"}, separators=(",", ":"))
HILBERT_BITS = 16


def hilbert(x, y):
    """Hilbert index of integer cells (x, y) in [0, 2^HILBERT_BITS)², vectorized."""
    n = 1 << HILBERT_BITS
    d = np.zeros_like(x)
    s = n // 2
    while s > 0:
        rx = (x & s) > 0
        ry = (y & s) > 0
        d += s * s * ((3 * rx) ^ ry)
        flip = ~ry
        swap_x = np.where(flip & rx, s - 1 - x, x)
        swap_y = np.where(flip & rx, s - 1 - y, y)
        x, y = np.where(flip, swap_y, swap_x), np.where(flip, swap_x, swap_y)
        s //= 2
    return d


def main(shp, out):
    _, _, wkb, _ = pyogrio.raw.read(shp, columns=[])
    geoms = shapely.from_wkb(wkb)
    bounds = shapely.bounds(geoms)
    scale = (1 << HILBERT_BITS) - 1
    cx = (((bounds[:, 0] + bounds[:, 2]) / 2 + 180) / 360 * scale).astype(np.int64)
    cy = (((bounds[:, 1] + bounds[:, 3]) / 2 + 90) / 180 * scale).astype(np.int64)
    order = np.argsort(hilbert(cx, cy), kind="stable")

    ring_ends, outer, lons, lats = [], [], [], []
    for g in geoms[order]:
        polygons = g.geoms if g.geom_type == "MultiPolygon" else [g]
        ends, outs, xs, ys = [], [], [], []
        for p in polygons:
            for ring, is_outer in [(p.exterior, True)] + [(r, False) for r in p.interiors]:
                coords = np.asarray(ring.coords)
                xs.append(coords[:, 0])
                ys.append(coords[:, 1])
                ends.append(sum(len(c) for c in xs))
                outs.append(is_outer)
        ring_ends.append(ends)
        outer.append(outs)
        lons.append(np.concatenate(xs))
        lats.append(np.concatenate(ys))

    b = bounds[order]
    bbox = pa.StructArray.from_arrays(
        [pa.array(b[:, i]) for i in range(4)], names=["xmin", "ymin", "xmax", "ymax"]
    )
    rows = len(order)
    table = pa.table(
        {
            "id": pa.array(np.full(rows, -1), pa.int64()),
            "piece": pa.array(np.arange(rows), pa.uint32()),
            "bbox": bbox,
            "tags": pa.array([TAGS] * rows),
            "ring_ends": pa.array(ring_ends, pa.list_(pa.uint32())),
            "outer": pa.array(outer, pa.list_(pa.bool_())),
            "lons": pa.array(lons, pa.list_(pa.float64())),
            "lats": pa.array(lats, pa.list_(pa.float64())),
        }
    )
    pq.write_table(table, out, row_group_size=ROW_GROUP, compression="zstd")
    print(f"{rows} polygons, {sum(len(x) for x in lons)} points, {pq.ParquetFile(out).num_row_groups} row groups")


if __name__ == "__main__":
    main(*sys.argv[1:])
