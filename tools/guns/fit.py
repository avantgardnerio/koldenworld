"""Who owns a gun, by who and where they are: a logistic fit on the General Social Survey (NORC, YEARS).

A respondent owns one if a gun is kept in their home and it's theirs (OWNGUN = 1, ROWNGUN = 1); not, if there's none
(OWNGUN = 2) or it's someone else's (ROWNGUN = 2); refusals and the unasked drop out. Weighted by WTSSPS. Predictors,
as the game knows a person: woman; Black, Hispanic, other (not Hispanic; else White, not Hispanic); rural (XNORCSIZ
8-10: towns under 10,000 and open country, as cellgen's block groups under 200 people per km^2); the census region
(Midwest, South, West; else the Northeast).

The game scales ownership to carrying (sim's carry.ts): the national daily carry rate over the national ownership
rate this fit gives, the same for every owner.

Run from /data/gss (the Stata file unzipped there, and a venv with pandas): .venv/bin/python -I
/workspace/game/tools/guns/fit.py; prints the coefficients and the weighted national rate, to paste into carry.ts.
"""
import numpy as np
import pandas as pd

FILE = 'GSS_stata/gss7224_r3a.dta'
# The survey years fit: since the 2020 surge in buyers (many first-time, disproportionately Black and women), as
# owners are now. Earlier years pooled in understate it.
YEARS = (2021, 2024)
COLUMNS = ['year', 'sex', 'race', 'hispanic', 'region', 'xnorcsiz', 'owngun', 'rowngun', 'wtssps']
NAMES = ['intercept', 'woman', 'black', 'hispanic', 'other', 'rural', 'midwest', 'south', 'west']


def main():
    d = pd.read_stata(FILE, columns=COLUMNS, convert_categoricals=False)
    d = d[(d.year >= YEARS[0]) & d.sex.notna() & d.race.notna() & d.hispanic.notna() & d.xnorcsiz.notna() & d.wtssps.notna()]
    owns = np.where(d.owngun == 2, 0.0, np.where((d.owngun == 1) & (d.rowngun == 1), 1.0,
                    np.where((d.owngun == 1) & (d.rowngun == 2), 0.0, np.nan)))
    d = d.assign(owns=owns).dropna(subset=['owns'])
    hisp = d.hispanic > 1
    x = np.column_stack([
        np.ones(len(d)),
        d.sex == 2,
        (d.race == 2) & ~hisp,
        hisp,
        (d.race == 3) & ~hisp,
        d.xnorcsiz >= 8,
        d.region == 2,
        d.region == 3,
        d.region == 4,
    ]).astype(float)
    y, w = d.owns.to_numpy(), d.wtssps.to_numpy()
    beta = irls(x, y, w)
    p = 1 / (1 + np.exp(-x @ beta))
    print(f'{len(d)} respondents, {int(d.year.min())}-{int(d.year.max())}')
    for name, b in zip(NAMES, beta):
        print(f'  {name:10s} {b:+.3f}')
    print(f'national ownership (weighted): survey {np.average(y, weights=w):.4f}, fit {np.average(p, weights=w):.4f}')


def irls(x, y, w, steps=50):
    """Weighted logistic regression by iteratively reweighted least squares."""
    beta = np.zeros(x.shape[1])
    for _ in range(steps):
        p = 1 / (1 + np.exp(-x @ beta))
        s = w * p * (1 - p)
        step = np.linalg.solve(x.T @ (x * s[:, None]), x.T @ (w * (y - p)))
        beta += step
        if np.max(np.abs(step)) < 1e-10:
            break
    return beta


if __name__ == '__main__':
    main()
