# Collapse

The gameplay the world was missing (2026-12-21): civil order breaks down, in one of many ways, and every place on the
real map responds as its data says it would. Power structures (the sheriff, the police, the National Guard, gangs,
neighborhood watches) contest who supplies order, block by block. The player joins, builds, plays off or preys on
them.

Not a prepper simulator: the prep phase is boring and is skipped. The game starts when it breaks.

Status: direction agreed, nothing built. This doc is to argue over; numbers marked *verify* are from memory and need
a source before they're used.

## Why this

- "Copy GTA" was never a goal, and a life sim is The Sims. Collapse gives the crime sandbox stakes and a reason:
  order is scarce, and someone is going to supply it.
- It's extrapolation from the data the world already has: the same people (ancestry, carry, income, vehicles), the
  same places (murder rates, police), pushed off their normal lives. The interesting work is calibrating how each
  place responds, not scripting it.
- It's the stage for the Zentropy score (memory: zentropy-score-direction): a collapse is a spike in temperature;
  the score is who keeps their stored order, and at whose cost.

## Scenarios

Many, each with its own clock: what fails, in what order, how fast, and whether help comes. Calibrated on real
events.

| Scenario | What fails | Real cases to calibrate on |
|---|---|---|
| Police strike | The state, at once; everything else works | Montreal 1969 (looting within hours), Espírito Santo 2017 (140+ killed in about a week, *verify*), Boston 1919, Recife 1997 |
| Grid down | Power, then water pressure, fuel, phones, cold chain | NYC 1977 vs 2003 (same city, opposite outcomes), Texas 2021, Puerto Rico after Maria (about 11 months) |
| Outbreak | Workers, hospitals, trust; contact along daily routines | COVID (mobility data, panic buying, compliance by county), 1918 |
| Economic collapse | Money, supply, pay; slowly | Argentina 2001, Venezuela 2014– (barter, gangs, pranes) |
| Natural disaster | One region; help from outside, or not | Katrina, Kobe 1995 (the yakuza fed people), Cascadia (projected) |
| Riots | Order in parts of a city, for days | Los Angeles 1992 (Korean shopkeepers armed on their roofs) |
| Others | War, invasion, a dirty bomb, a solar storm (1859 scale) | each its own speed and winners |

What disaster research says, across them (Quarantelli; Solnit, *A Paradise Built in Hell*): panic and looting are
rarer than assumed at first; people mostly help each other early on. Breakdown grows with how long it lasts, the
baseline heat, and how little trust there was before. The model has to produce both outcomes, not assume chaos.

## The players

Each faction in a place has people, guns, organization (comms, leadership, supplies) and legitimacy (whether locals
cooperate). Starting values from data; the scenario and the contest change them.

| Faction | Starting capacity from | The question |
|---|---|---|
| Police and sheriff | Officers per person (FBI police employment, in S3 crime/us-srs/source pe), agency type, where officers live | Do they stay, or go home to their families? (Katrina: roughly 1 in 7 NOPD officers left, *verify*.) A rural sheriff who knows everyone may hold, or become the warlord. |
| National Guard | Each state's Guard strength (National Guard Bureau, *verify* source) against its population; deployment order: cities, critical sites, then the rest | Do they come, and when? (Katrina: about 5 days.) A small Guard in a big state leaves the countryside alone. |
| Gangs and cartels | Documented presence (DOJ/ICE cases, NGIC assessments, *verify* coverage), the place's baseline heat | Expand into taxing and protecting (Gambetta; PCC; cartels; the yakuza in Kobe). Tren de Aragua: real, documented US cases (Aurora, near the Denver test spot) but smaller than the political claims; use cases, not rhetoric. |
| Neighborhood watches, churches, militias | FCC amateur radio licenses by zip (comms when towers die), veterans by tract (ACS), gun ownership (sim carry.ts), social capital (Chetty's atlas: connectedness, civic groups), congregations per county | Organize: trade radios and food, form patrols, hold blocks. |
| Everyone else | People, households, vehicles, ages (ACS), electricity-dependent patients (HHS emPOWER by zip) | Stay or leave, help or prey, join someone. |

## The model

Two levels, so it can be built in that order.

**Places (first).** Per block group (or tract), each faction's control and capacity, stepped in game time:

- The scenario drains the state on its clock: power, fuel, pay, communications, then officers present.
- Heat (Zentropy temperature) rises where nobody supplies order: unprotected stores, empty patrols.
- Factions spread into neighboring block groups where they're stronger than what's there, with the cost of holding
  ground growing with distance from their base.
- Outcomes come out of the data: a rural county with a sheriff who stays and an armed, organized community stays
  cold; a city whose police live in the suburbs, with high baseline heat, splits into gang turf, watch blocks and
  Guard zones; Japan barely flickers.

This can be prototyped without individual routines, and shown on the map (who controls what, over days).

**People (then).** Once people have ages and daily routines (ATUS-fit semi-Markov activities, see simulation.md when
it's written), a scenario bends their transitions: stores close, so they stay home or go looking for water; fear and
heat change who goes out; factions recruit along real lines (memory: crime-orgs-real-not-sanitized). Outbreaks spread
along the same routines (who's in the same store, bus or church at the same hour).

## The player

- Join a faction, build one, play them off each other, or prey on the gaps.
- Trade a radio for food, run fuel to a besieged block, tax a street, guard a pharmacy.
- The score: stored order (Zentropy), not kills or money. A looter in a hot city is rich for a week.
- The globe is the difficulty: the same scenario in rural Japan, Nebraska and a hot US city are three different games.

## Path

1. Ages (ACS sex by age per block group): who's fragile, who fights, who carries.
2. Factions at the place level, one scenario (a police strike is the purest: only the state is removed), shown on the
   map over game days. Calibrated on Montreal 1969 and Espírito Santo 2017.
3. Grid down: darkness at night, traffic lights out (four-way stops: right-of-way rules), shops closing or looted by
   heat, fuel running out.
4. Routines (ATUS), then scenarios bending them; outbreaks on the contact network.
5. More scenarios, each a clock and a calibration.

## Open questions

- Which scenario first: a police strike (purest, fastest, best documented) or grid down (most visual)?
- Time scale: days of collapse in an hour of play? Skippable nights?
- Persistence: does a collapse run in one session, or does the world remember?
- How the player sees the contest: the phone's scanner (already a thing), a map of turf, rumors from people?
- How much of the Guard and federal response to model, and how far from the player it matters.
