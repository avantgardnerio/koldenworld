"""Dry run: which cars a neighborhood's households get, from a national mix and the portable effects (fit.py).

P(model | household) = softmax(asc[model] + sum_k beta_k * trait_k * feature_k(model)). In the US asc comes from the
NHTS fit; for another country asc is that country's log share, raked so its whole population reproduces its mix.
Households are drawn from ACS 2023 5-year tract tables: income (B19001) ranked nationally, kids (B11005), householder
age (B25007). Traits are drawn independently of each other (a simplification; ACS has joint tables for later).

Run from data/nhts: .venv/bin/python -I ../../tools/cars/assign.py
"""
import csv
import os
import sys

import duckdb
import numpy as np
from scipy.stats import norm

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # python -I leaves the script's directory out
import fit

ACS = '../acs/acsdt5y2023-{}.dat'
TRACTS = {
    'Cherry Creek shops (tract 38.01)': '1400000US08031003801',
    "Denver's richest (tract 43.03)": '1400000US08031004303',
    'Sun Valley (tract 8)': '1400000US08031000800',
}
N = 20000
rng = np.random.default_rng(1)


def main():
    beta = np.array([float(r['beta']) for r in read_tsv('effects.tsv')])
    us = us_market()
    uk = uk_market(beta, us['reference'])
    national = {g: acs_row(t, '0100000US') for g, t in (('income', 'b19001'),)}
    for name, geo in TRACTS.items():
        hh = households(geo, national['income'])
        print(f'\n=== {name}: {describe(hh)}')
        show('US fleet', us, beta, hh)
        if 'richest' in name:
            show('same households, UK fleet', uk, beta, hh)


def us_market():
    asc = {(r['make'], r['model']): float(r['asc']) for r in read_tsv('asc.tsv')}
    rows = [r for r in read_tsv(f'{fit.HERE}/us_model_features.tsv') if (r['make'], r['model']) in asc]
    names = [f"{r['make'].split(' (')[0].split('/')[0]} {r['model']}" for r in rows]
    a = np.array([asc[(r['make'], r['model'])] for r in rows])
    # The reference population is the NHTS one; its mix is what asc reproduces.
    con = duckdb.connect()
    counts, cell_traits, models, feats = fit.load(con)
    reference = {'traits': cell_traits, 'weights': counts.sum(1) / counts.sum()}
    order = [models.index((r['make'], r['model'])) for r in rows]
    feats = {k: v[order] for k, v in feats.items()}
    share = market_share(a, feats, reference, np.array([float(b) for b in read_tsv('effects.tsv', 'beta')]))
    return {'names': names, 'asc': a, 'feats': feats, 'share': share, 'reference': reference}


def uk_market(beta, reference):
    con = duckdb.connect()
    mix = dict(con.execute("""select GenModel, sum(n) from '../dft/veh0120_2026q2_licensed.parquet'
                              where BodyType = 'Cars' group by 1""").fetchall())
    rows = list(read_tsv(f'{fit.HERE}/uk_model_features.tsv'))
    share = np.array([mix[r['genmodel']] for r in rows], dtype=float)
    share /= share.sum()
    feats = features(rows, share)
    # Rake asc so the UK population (the NHTS reference traits: a stand-in for now) reproduces the UK mix.
    asc = np.log(share)
    for _ in range(200):
        asc += np.log(share / market_share(asc, feats, reference, beta))
    names = [r['genmodel'].title() for r in rows]
    return {'names': names, 'asc': asc, 'feats': feats, 'share': share, 'reference': reference}


def features(rows, share):
    price = np.array([float(r['price']) for r in rows])
    o = np.argsort(price)
    median = price[o][np.searchsorted(np.cumsum(share[o]), 0.5)]
    return {
        'log_price': np.log(price / median),
        'log_seats': np.log(np.array([float(r['seats']) for r in rows]) / 5),
        'utility': np.array([float(r['utility']) for r in rows]),
        'sporty': np.array([float(r['sporty']) for r in rows]),
        'sedan': np.array([float(r['body'] == 'car' and r['sporty'] == '0') for r in rows]),
        'premium': np.array([float(fit.is_premium(r['genmodel'])) for r in rows]),
    }


def market_share(asc, feats, pop, beta):
    p = probabilities(asc, feats, pop['traits'], beta)
    return pop['weights'] @ p


def probabilities(asc, feats, traits, beta):
    X = np.stack([np.outer(traits[t], feats[ft]) for _, t, ft in fit.EFFECTS], axis=2)
    u = asc[None, :] + X @ beta
    p = np.exp(u - u.max(1, keepdims=True))
    return p / p.sum(1, keepdims=True)


def households(geo, us_income):
    inc = acs_row('b19001', geo)
    kids = acs_row('b11005', geo)
    age = acs_row('b25007', geo)
    # Income: bracket from the tract, then a uniform rank inside that bracket's span of the national distribution.
    us_cdf = np.concatenate([[0], np.cumsum(us_income[1:17])]) / us_income[0]
    b = rng.choice(16, N, p=inc[1:17] / inc[1:17].sum())
    rank = us_cdf[b] + rng.random(N) * (us_cdf[b + 1] - us_cdf[b])
    by_age = age[2:11] + age[12:21]  # 15-24, 25-34, 35-44, 45-54, 55-59, 60-64, 65-74, 75-84, 85+
    p_young = (by_age[0] + by_age[1] / 2) / by_age.sum()
    p_old = by_age[6:].sum() / by_age.sum()
    a = rng.random(N)
    return {
        'z_income': norm.ppf(np.clip(rank, 1e-4, 1 - 1e-4)),
        'kids': (rng.random(N) < kids[1] / kids[0]).astype(float),
        'young': (a < p_young).astype(float),
        'old': (a > 1 - p_old).astype(float),
        'rural': np.zeros(N),
    }


def describe(hh):
    return (f"median income rank {norm.cdf(np.median(hh['z_income'])):.0%}, "
            f"kids {hh['kids'].mean():.0%}, young {hh['young'].mean():.0%}, 65+ {hh['old'].mean():.0%}")


def show(label, market, beta, hh):
    share = probabilities(market['asc'], market['feats'], hh, beta).mean(0)
    lift = share / market['share']
    top = np.argsort(-share)[:8]
    sig = [i for i in np.argsort(-lift) if share[i] >= 0.002][:8]
    print(f'  {label}')
    print('    most common: ' + ', '.join(f"{market['names'][i]} {100 * share[i]:.1f}%" for i in top))
    print('    signature:   ' + ', '.join(f"{market['names'][i]} x{lift[i]:.1f} ({100 * share[i]:.1f}%)" for i in sig))


def acs_row(table, geo):
    path = ACS.format(table)
    with open(path) as f:
        header = f.readline().rstrip('\n').split('|')
        for line in f:
            if line.startswith(geo + '|'):
                v = line.rstrip('\n').split('|')
                return np.array([float(v[i]) for i, h in enumerate(header) if '_E' in h])
    raise KeyError(geo)


def read_tsv(path, column=None):
    with open(path) as f:
        rows = list(csv.DictReader(f, delimiter='\t'))
    return [r[column] for r in rows] if column else rows


if __name__ == '__main__':
    main()
