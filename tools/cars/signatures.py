"""Which car models stand out where: per-model lifts from NHTS 2017, combined per US block group.

A model's lift on a trait level is how much more common it is among households with that trait than among all
(weighted by the survey's household weights), shrunk toward 1 by sample size (K vehicles). Traits: income (NHTS's 11
brackets), race and Hispanic origin (Hispanic; else white, Black, Asian, other), the main driver's age (<35, 35-64,
65+), kids, rural, census division. For a block group the lifts are averaged over its households' distribution on each trait, taken as
independent (ACS 2023 5-year: B19001 income, B25007 householder age, B11005 kids; 2020 Census P2: race and Hispanic
origin; rural if under RURAL people per km²; the division its state is in) and multiplied: P(model | block group) ~ P(model) x prod_t E_t[lift].
Only vehicles of model year SINCE on count. The candidates are the models that read by their shape
(us_signature_models.tsv), summed into what we'd build (Tahoe and Suburban are one); a block group's signatures are
the ones at least MIN_LIFT over-represented, ranked by share^ALPHA x ln lift (between the KL contribution, which
favors the common, and lift, which favors the rare); the roster is which are signatures for the most people.

Run from data/nhts: .venv/bin/python -I ../../tools/cars/signatures.py; writes signatures.tsv (the roster) there,
and every model's lifts to crates/cellgen/src/car_lifts.tsv (LIFTS), which cellgen builds in to find each block
group's signature cars as it makes a cell (cars.rs): a row per model, its game body (us_signature_models.tsv's: empty
where we haven't built it), its survey count and national share, then its lift on each trait level (trait_level).
"""
import csv
import os
import sys

import duckdb
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # python -I leaves the script's directory out
from fit import HERE

K = 800             # vehicles: a trait level's share is shrunk toward the national one as if it had K more at it
SINCE = 2008        # model years counted: about what's still on the road
MIN_N = 60          # vehicles in the survey for a build to be a candidate (the Range Rover has 118)
RURAL = 200         # people per km²
TOP = 5             # signatures per block group
MIN_LIFT = 1.5      # how over-represented a signature must be at least
ALPHA = 0.5         # ranking: share^ALPHA x ln lift (1: the KL contribution, favoring the common; 0: lift alone)
ACS = '../acs/acsdt5y2023-{}.dat'
LIFTS = f'{HERE}/../../crates/cellgen/src/car_lifts.tsv'
BLOCK_GROUPS = '../demographics/us-2020/block-groups.parquet'

# Trait levels, in order; each block group gets a distribution over each trait's levels.
TRAITS = {
    'income': ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11'],
    'race': ['hispanic', 'white', 'black', 'asian', 'other'],
    'age': ['<35', '35-64', '65+'],
    'kids': ['no', 'yes'],
    'rural': ['no', 'yes'],
    'division': ['01', '02', '03', '04', '05', '06', '07', '08', '09'],
}
# Census divisions (NHTS census_d), by state FIPS: New England, Middle Atlantic, East North Central, West North Central,
# South Atlantic, East South Central, West South Central, Mountain, Pacific.
DIVISION_STATES = [
    [9, 23, 25, 33, 44, 50], [34, 36, 42], [17, 18, 26, 39, 55], [19, 20, 27, 29, 31, 38, 46],
    [10, 11, 12, 13, 24, 37, 45, 51, 54], [1, 21, 28, 47], [5, 22, 40, 48], [4, 8, 16, 30, 32, 35, 49, 56],
    [2, 6, 15, 41, 53],
]
# ACS B19001's 16 brackets onto NHTS's 11.
ACS_INCOME = [0, 1, 2, 2, 3, 3, 4, 4, 4, 5, 5, 6, 7, 8, 9, 10]
# Places to look at: (name, lat, lon); each the block group whose internal point is nearest.
SPOTS = [
    ('Cherry Creek, Denver', 39.7216, -104.9265), ('Sun Valley, Denver', 39.7358, -105.0211),
    ('Beverly Hills', 34.0736, -118.4004), ('Compton', 33.8958, -118.2201), ('Hialeah', 25.8576, -80.2781),
    ('Boulder', 40.0150, -105.2705), ('Fremont CA', 37.5485, -121.9886), ('SW Atlanta', 33.7000, -84.5000),
    ('rural Wyoming', 41.3100, -104.5000), ('Upper East Side', 40.7736, -73.9566),
]


def main():
    con = duckdb.connect()
    models, base, lifts, n = model_lifts(con)
    with open(f'{HERE}/us_signature_models.tsv') as f:
        listed = list(csv.DictReader(f, delimiter='\t'))
    write_lifts(models, base, lifts, n, {(r['make'], r['model']): r['body'] for r in listed})
    geoid, people, q, lat, lon = block_groups(con)
    # Each listed model into its build; the rest aren't candidates.
    build_of = {(r['make'], r['model']): r['build'] for r in listed}
    names = sorted(set(build_of.values()))
    A = np.zeros((len(models), len(names)), dtype=np.float32)
    for i, m in enumerate(models):
        if m in build_of:
            A[i, names.index(build_of[m])] = 1
    # E_t[lift] per block group and model, multiplied over traits; then normalized to shares and over national.
    score = np.ones((len(geoid), len(models)), dtype=np.float32)
    for t in TRAITS:
        score *= q[t] @ lifts[t].T
    share = score * base[None, :]
    share /= share.sum(1, keepdims=True)
    share, base, n = share @ A, base @ A, n @ A
    lift = share / base[None, :]
    lift[:, n < MIN_N] = 0
    characteristic = np.where(lift >= MIN_LIFT, share ** ALPHA * np.log(np.maximum(lift, 1)), 0)
    top = np.argsort(-characteristic, axis=1)[:, :TOP]
    valid = np.take_along_axis(characteristic, top, 1) > 0  # a block group may have fewer than TOP

    # The roster: people in the block groups where a model is a signature, and its median lift there.
    w = people.astype(float)
    reach = np.zeros(len(names))
    for k in range(TOP):
        np.add.at(reach, top[:, k], w * valid[:, k])
    rows = []
    for m in np.argsort(-reach):
        if reach[m] == 0:
            break
        at = ((top == m) & valid).any(1)
        rows.append((names[m], n[m], reach[m] / w.sum(), float(np.median(lift[at, m]))))
    with open('signatures.tsv', 'w') as f:
        f.write('model\tsurvey_n\tpeople_share\tmedian_lift\n')
        for r in rows:
            f.write(f'{r[0]}\t{r[1]}\t{r[2]:.4f}\t{r[3]:.2f}\n')
    print(f'{len(geoid)} block groups, {len(names)} builds ({(n >= MIN_N).sum()} candidates)\n')
    print('roster: model, % of Americans for whom it is a top-5 signature, median lift there')
    for r in rows[:40]:
        print(f'  {r[0][:48]:48s} {100 * r[2]:5.1f}%  x{r[3]:.1f}')
    print()
    for name, la, lo in SPOTS:
        i = int(np.argmin((lat - la) ** 2 + ((lon - lo) * np.cos(np.radians(la))) ** 2))
        sig = ', '.join(f'{names[m]} x{lift[i, m]:.1f} ({100 * share[i, m]:.1f}%)' for m in top[i] if characteristic[i, m] > 0)
        print(f'{name} ({geoid[i]}): {sig}')


def write_lifts(models, base, lifts, n, body_of):
    levels = [f'{t}_{level}' for t, ls in TRAITS.items() for level in ls]
    with open(LIFTS, 'w') as f:
        f.write('\t'.join(['model', 'body', 'n', 'base', *levels]) + '\n')
        for i, m in enumerate(models):
            row = [f'{m[0]} {m[1]}', body_of.get(m, ''), str(n[i]), f'{base[i]:.6g}']
            row += [f'{lifts[t][i, j]:.4f}' for t, ls in TRAITS.items() for j in range(len(ls))]
            f.write('\t'.join(row) + '\n')


def model_lifts(con):
    con.execute("create view lab as select * from read_csv('vehicle_labels.csv', all_varchar = true)")
    con.execute(f"create view cat as select * from read_csv('{HERE}/us_model_categories.tsv', delim = '\t', header = true, all_varchar = true)")
    rows = con.execute(f"""
        select c.make, c.model, h.wthhfin w,
            h.hhfaminc as income,
            case when h.hh_hisp = '01' then 'hispanic' when h.hh_race = '01' then 'white' when h.hh_race = '02' then 'black'
                 when h.hh_race in ('03', '05') then 'asian' when h.hh_race in ('04', '06', '97') then 'other' end as race,
            case when p.r_age < 0 or p.r_age is null then null when p.r_age < 35 then '<35' when p.r_age < 65 then '35-64'
                 else '65+' end as age,
            case when h.lif_cyc in ('03','04','05','06','07','08') then 'yes'
                 when h.lif_cyc in ('01','02','09','10') then 'no' end as kids,
            case h.urbrur when '01' then 'no' when '02' then 'yes' end as rural,
            h.census_d as division
        from 'nhts_vehicles.parquet' v
        join 'nhts_households.parquet' h using (houseid)
        left join 'nhts_persons.parquet' p on p.houseid = v.houseid and p.personid = v.whomain
        join lab mk on mk.column = 'make' and mk.code = v.make
        join lab md on md.column = 'model' and md.code = v.model
        join cat c on c.make = mk.label
            and (c.model = md.label or (c.model = 'Medium/Heavy Pickup' and md.label like 'Medium/Heavy Pickup%'))
        where v.vehyear >= {SINCE}
        """).fetchall()
    models = sorted({(r[0], r[1]) for r in rows})
    mi = {m: i for i, m in enumerate(models)}
    w = np.array([r[2] for r in rows])
    mod = np.array([mi[(r[0], r[1])] for r in rows])
    n = np.bincount(mod, minlength=len(models))
    base = np.bincount(mod, weights=w, minlength=len(models))
    base /= base.sum()
    lifts = {}
    for k, (t, levels) in enumerate(TRAITS.items()):
        col = [r[3 + k] for r in rows]
        lv = np.array([levels.index(c) if c in levels else -1 for c in col])
        ok = lv >= 0
        # Weighted share of each model within each level, against its share over all (where the trait is known).
        joint = np.zeros((len(models), len(levels)))
        np.add.at(joint, (mod[ok], lv[ok]), w[ok])
        counts = np.zeros((len(models), len(levels)))
        np.add.at(counts, (mod[ok], lv[ok]), 1)
        level_share = joint / joint.sum(0, keepdims=True)
        overall = joint.sum(1) / joint.sum()
        # Shrink: a model's share at a level as if K more of the level's vehicles were spread at the overall share.
        level_n = counts.sum(0, keepdims=True)
        shrunk = (level_share * level_n + overall[:, None] * K) / (level_n + K)
        lifts[t] = (shrunk / overall[:, None]).astype(np.float32)
    return models, base.astype(np.float32), lifts, n


def block_groups(con):
    bg = con.execute(f"""select geoid, lat, lon, land, people, hispanic, white, black, asian + nhpi + white_asian,
                             aian + other + white_black + white_aian + black_aian + multi
                         from '{BLOCK_GROUPS}' where people > 0 order by geoid""").fetchall()
    geoid = [r[0] for r in bg]
    gi = {g: i for i, g in enumerate(geoid)}
    lat = np.array([r[1] for r in bg])
    lon = np.array([r[2] for r in bg])
    people = np.array([r[4] for r in bg])
    nb = len(geoid)
    q = {}
    race = np.array([r[5:10] for r in bg], dtype=float)
    q['race'] = race / np.maximum(race.sum(1, keepdims=True), 1)
    density = people / np.maximum(np.array([r[3] for r in bg]) / 1e6, 1e-3)
    q['rural'] = np.stack([density >= RURAL, density < RURAL], 1).astype(float)
    division = {st: d for d, states in enumerate(DIVISION_STATES) for st in states}
    q['division'] = np.zeros((nb, 9))
    for i, g in enumerate(geoid):
        d = division.get(int(g[:2]))
        if d is None:  # Puerto Rico: no division; the nation's
            q['division'][i] = 1 / 9
        else:
            q['division'][i, d] = 1
    # ACS tables: national shares where a block group has no households counted.
    income = acs('b19001', gi, nb)
    inc = np.zeros((nb, 11))
    for j, k in enumerate(ACS_INCOME):
        inc[:, k] += income[:, 1 + j]
    q['income'] = normalized(inc)
    age = acs('b25007', gi, nb)
    by_age = age[:, 2:11] + age[:, 12:21]  # 15-24 ... 85+
    q['age'] = normalized(np.stack([by_age[:, :2].sum(1), by_age[:, 2:6].sum(1), by_age[:, 6:].sum(1)], 1))
    kids = acs('b11005', gi, nb)
    q['kids'] = normalized(np.stack([kids[:, 0] - kids[:, 1], kids[:, 1]], 1))
    q = {t: v.astype(np.float32) for t, v in q.items()}
    return geoid, people, q, lat, lon


def acs(table, gi, nb):
    with open(ACS.format(table)) as f:
        header = f.readline().rstrip('\n').split('|')
        cols = [i for i, h in enumerate(header) if '_E' in h]
        out = np.zeros((nb, len(cols)))
        for line in f:
            if line.startswith('1500000US'):
                v = line.rstrip('\n').split('|')
                i = gi.get(v[0][9:])
                if i is not None:
                    out[i] = [float(v[c]) if v[c] not in ('', 'null') else 0.0 for c in cols]
    return out


def normalized(a):
    total = a.sum(1, keepdims=True)
    national = a.sum(0) / a.sum()
    return np.where(total > 0, a / np.maximum(total, 1e-9), national[None, :])


if __name__ == '__main__':
    main()
