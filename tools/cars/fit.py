"""Fit the portable household-trait x car-feature effects on NHTS 2017.

Conditional logit: P(model | household) = softmax over models of
    asc[model] + sum_k beta_k * trait_k(household) * feature_k(model)
asc is each model's own popularity (in another country it is replaced by that country's mix, raked to its totals);
beta is what we carry across countries. Households are binned into cells (income bracket x kids x age x rural),
weighted by the survey's household weight, so the fit runs on a cells x models count matrix.

Run from data/nhts: .venv/bin/python -I ../../tools/cars/fit.py; writes effects.tsv and asc.tsv there.
"""
import os

import duckdb
import numpy as np
from scipy.optimize import minimize
from scipy.stats import norm

HERE = os.path.dirname(os.path.abspath(__file__))  # the hand-made tables live next to this script

# (name, trait, feature); traits and features are defined in cells() and features() below.
EFFECTS = [
    ('rich x price', 'z_income', 'log_price'),
    ('rich x utility', 'z_income', 'utility'),
    ('rich x sporty', 'z_income', 'sporty'),
    ('rich x premium', 'z_income', 'premium'),
    ('old x premium', 'old', 'premium'),
    ('kids x seats', 'kids', 'log_seats'),
    ('kids x sporty', 'kids', 'sporty'),
    ('young x price', 'young', 'log_price'),
    ('young x sporty', 'young', 'sporty'),
    ('old x price', 'old', 'log_price'),
    ('old x sedan', 'old', 'sedan'),
    ('old x sporty', 'old', 'sporty'),
    ('old x utility', 'old', 'utility'),
    ('rural x utility', 'rural', 'utility'),
    ('rural x price', 'rural', 'log_price'),
]

# Premium brands, matched as a prefix of the make (NHTS labels, DfT upper-case generic models).
PREMIUM = ('ACURA', 'AUDI', 'BMW', 'CADILLAC', 'INFINITI', 'JAGUAR', 'LAND ROVER', 'LEXUS', 'LINCOLN',
           'MERCEDES', 'PORSCHE', 'TESLA', 'VOLVO')


def is_premium(make):
    return make.upper().startswith(PREMIUM)


def main():
    con = duckdb.connect()
    counts, cell_traits, models, feats = load(con)
    X = design(cell_traits, feats)  # cells x models x effects
    beta, asc = fit(counts, X)
    report(beta, counts, X, asc)
    with open('effects.tsv', 'w') as f:
        f.write('effect\ttrait\tfeature\tbeta\n')
        for (name, t, ft), b in zip(EFFECTS, beta):
            f.write(f'{name}\t{t}\t{ft}\t{b:.4f}\n')
    with open('asc.tsv', 'w') as f:
        f.write('make\tmodel\tasc\n')
        for (mk, md), a in zip(models, asc):
            f.write(f'{mk}\t{md}\t{a:.4f}\n')


def load(con):
    con.execute("create view lab as select * from read_csv('vehicle_labels.csv', all_varchar = true)")
    con.execute(f"create view feat as select * from read_csv('{HERE}/us_model_features.tsv', delim = '\t', header = true)")
    # Income rank: midpoint of each bracket in the weighted distribution of households.
    rank = dict(con.execute("""
        with b as (select hhfaminc, sum(wthhfin) w from 'nhts_households.parquet'
                   where hhfaminc between '01' and '11' group by 1)
        select hhfaminc, (sum(w) over (order by hhfaminc) - w / 2) / sum(w) over () from b""").fetchall())
    rows = con.execute("""
        select f.make, f.model, h.hhfaminc,
            h.lif_cyc in ('03','04','05','06','07','08') as kids,
            coalesce(p.r_age between 0 and 29, false) as young, coalesce(p.r_age >= 65, false) as old,
            h.urbrur = '02' as rural, sum(h.wthhfin) as w, count(*) as n
        from 'nhts_vehicles.parquet' v
        join 'nhts_households.parquet' h using (houseid)
        left join 'nhts_persons.parquet' p on p.houseid = v.houseid and p.personid = v.whomain
        join lab mk on mk.column = 'make' and mk.code = v.make
        join lab md on md.column = 'model' and md.code = v.model
        join feat f on f.make = mk.label
            and (f.model = md.label or (f.model = 'Medium/Heavy Pickup' and md.label like 'Medium/Heavy Pickup%'))
        where h.hhfaminc between '01' and '11'
        group by all""").fetchall()
    models = sorted({(r[0], r[1]) for r in rows})
    mi = {m: i for i, m in enumerate(models)}
    cells = sorted({r[2:7] for r in rows})
    ci = {c: i for i, c in enumerate(cells)}
    counts = np.zeros((len(cells), len(models)))
    for r in rows:
        counts[ci[r[2:7]], mi[(r[0], r[1])]] += r[7]
    counts *= sum(r[8] for r in rows) / counts.sum()  # weights rescaled to the sample size
    cell_traits = {
        'z_income': np.array([norm.ppf(rank[c[0]]) for c in cells]),
        'kids': np.array([float(c[1]) for c in cells]),
        'young': np.array([float(c[2]) for c in cells]),
        'old': np.array([float(c[3]) for c in cells]),
        'rural': np.array([float(c[4]) for c in cells]),
    }
    f = {(r[0], r[1]): r for r in con.execute('select make, model, price, seats, body, utility, sporty from feat').fetchall()}
    share = counts.sum(0) / counts.sum()
    price = np.array([f[m][2] for m in models], dtype=float)
    median_price = price[np.argsort(price)][np.searchsorted(np.cumsum(share[np.argsort(price)]), 0.5)]
    feats = {
        'log_price': np.log(price / median_price),
        'log_seats': np.log(np.array([f[m][3] for m in models], dtype=float) / 5),
        'utility': np.array([float(f[m][5]) for m in models]),
        'sporty': np.array([float(f[m][6]) for m in models]),
        'sedan': np.array([float(f[m][4] == 'car' and not f[m][6]) for m in models]),
        'premium': np.array([float(is_premium(m[0])) for m in models]),
    }
    print(f'{len(cells)} cells, {len(models)} models, median price ${median_price:,.0f}')
    return counts, cell_traits, models, feats


def design(cell_traits, feats):
    return np.stack([np.outer(cell_traits[t], feats[ft]) for _, t, ft in EFFECTS], axis=2)


def fit(counts, X):
    n_cells, n_models, k = X.shape
    row_n = counts.sum(1)

    def nll(theta):
        asc, beta = np.concatenate([[0.0], theta[:n_models - 1]]), theta[n_models - 1:]
        u = asc[None, :] + X @ beta
        u -= u.max(1, keepdims=True)
        p = np.exp(u)
        p /= p.sum(1, keepdims=True)
        ll = (counts * np.log(p)).sum()
        resid = counts - row_n[:, None] * p
        return -ll, -np.concatenate([resid.sum(0)[1:], np.einsum('cm,cmk->k', resid, X)])

    theta0 = np.zeros(n_models - 1 + k)
    res = minimize(nll, theta0, jac=True, method='L-BFGS-B', options={'maxiter': 2000})
    print('converged' if res.success else f'NOT converged: {res.message}', f'nll {res.fun:.1f}')
    asc = np.concatenate([[0.0], res.x[:n_models - 1]])
    return res.x[n_models - 1:], asc


def report(beta, counts, X, asc):
    # Standard errors from the observed information of beta (asc profiled out), as if weights were counts.
    n_cells, n_models, k = X.shape
    u = asc[None, :] + X @ beta
    p = np.exp(u - u.max(1, keepdims=True))
    p /= p.sum(1, keepdims=True)
    info = np.zeros((k, k))
    for c in range(n_cells):
        xc = X[c] - (p[c] @ X[c])[None, :]
        info += counts[c].sum() * (xc.T * p[c]) @ xc
    se = np.sqrt(np.diag(np.linalg.inv(info)))
    for (name, _, _), b, s in zip(EFFECTS, beta, se):
        print(f'{name:18s} {b:+.3f}  (se {s:.3f}, x{np.exp(b):.2f} per unit)')


if __name__ == '__main__':
    main()
