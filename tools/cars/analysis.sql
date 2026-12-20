-- NHTS 2017 vehicles by category: which models' owners stand out from their category's.
-- Run from data/nhts: duckdb nhts.duckdb < ../../tools/cars/analysis.sql
-- Inputs: nhts_*.parquet and *_labels.csv (nhts_import.py), us_model_categories.tsv.

create or replace view lab as select * from read_csv('vehicle_labels.csv', all_varchar = true);
create or replace view cat as select * from read_csv('../../tools/cars/us_model_categories.tsv', delim = '\t', header = true, all_varchar = true);

create or replace table veh as
select
    c.category,
    c.make || ' ' || c.model as model,
    h.wthhfin as w,
    case when h.hhfaminc in ('01','02','03','04') then 'inc <35k'
         when h.hhfaminc in ('05','06') then 'inc 35-75k'
         when h.hhfaminc in ('07','08','09') then 'inc 75-150k'
         when h.hhfaminc in ('10','11') then 'inc 150k+' end as income,
    case when h.hh_race = '01' then 'white' when h.hh_race = '02' then 'black'
         when h.hh_race = '03' then 'asian' when h.hh_race in ('04','05','06','97') then 'other race' end as race,
    case when h.hh_hisp = '01' then 'hispanic' when h.hh_hisp = '02' then 'not hispanic' end as hisp,
    case when p.r_age < 0 or p.r_age is null then null when p.r_age < 30 then 'driver <30'
         when p.r_age < 45 then 'driver 30-44' when p.r_age < 65 then 'driver 45-64' else 'driver 65+' end as age,
    case when h.lif_cyc in ('03','04','05','06','07','08') then 'kids' when h.lif_cyc in ('01','02','09','10') then 'no kids' end as kids,
    case when h.urbrur = '01' then 'urban' when h.urbrur = '02' then 'rural' end as place,
    case h.census_r when '01' then 'northeast' when '02' then 'midwest' when '03' then 'south' when '04' then 'west' end as region
from 'nhts_vehicles.parquet' v
join 'nhts_households.parquet' h using (houseid)
left join 'nhts_persons.parquet' p on p.houseid = v.houseid and p.personid = v.whomain
join lab mk on mk.column = 'make' and mk.code = v.make
join lab md on md.column = 'model' and md.code = v.model
join cat c on c.make = mk.label
    and (c.model = md.label or (c.model = 'Medium/Heavy Pickup' and md.label like 'Medium/Heavy Pickup%'));

-- One row per vehicle and trait.
create or replace table trait as
unpivot veh on income, race, hisp, age, kids, place, region into name dim value level;

-- Shares within each model and within each category, per dimension (weighted, unknowns dropped).
create or replace table model_share as
select category, model, dim, level, sum(w) / sum(sum(w)) over (partition by model, dim) as share
from trait where level is not null group by category, model, dim, level;

create or replace table cat_share as
select category, dim, level, sum(w) / sum(sum(w)) over (partition by category, dim) as share
from trait where level is not null group by category, dim, level;

create or replace table all_share as
select dim, level, sum(w) / sum(sum(w)) over (partition by dim) as share
from trait where level is not null group by dim, level;

create or replace table model_n as
select category, model, count(*) as n, sum(w) as wsum from veh group by all;

create or replace table cat_n as
select category, count(*) as n, sum(w) / (select sum(w) from veh) as fleet_share from veh group by all;

-- Lift of each trait level in a model over its category; distinctiveness = KL(model || category) summed over dims.
create or replace table lift as
select m.category, m.model, m.dim, m.level, m.share, c.share as cat_share, m.share / c.share as lift
from model_share m join cat_share c using (category, dim, level);

create or replace table distinct_ as
select category, model, n, wsum / sum(wsum) over (partition by category) as cat_sales_share,
    sum(share * ln(share / cat_share)) as kl
from lift join model_n using (category, model)
where n >= 150 group by category, model, n, wsum;

-- Same, with each model's shares shrunk toward its category's by sample size (k = 400 vehicles), so a small
-- model needs a strong, consistent difference to rank: survey weights vary a lot and a few households can swing it.
create or replace table lift_shrunk as
select l.category, l.model, l.dim, l.level, n,
    (n * l.share + 400 * l.cat_share) / (n + 400) as share, l.cat_share,
    (n * l.share + 400 * l.cat_share) / (n + 400) / l.cat_share as lift
from lift l join model_n using (category, model);

create or replace table distinct_shrunk as
select category, model, n, wsum / sum(wsum) over (partition by category) as cat_sales_share,
    sum(share * ln(share / cat_share)) as kl
from lift_shrunk join model_n using (category, model, n)
where n >= 150 group by category, model, n, wsum;
