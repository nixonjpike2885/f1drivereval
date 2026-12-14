# F1 Driver Evaluation: web app spec

Dec 13, 2026 · @Nixon

## Overview & goals

A web app that rates each F1 driver against the car they drove. It answers one question per season: who got more out of their car than expected, and who got less?

- Show raw season stats for every driver: average qualifying position, points, wins, podiums, poles, DNFs.
- Estimate each car's pace per race and turn it into expected results.
- Show actual minus expected for every stat, plus teammate head-to-heads.
- Combine these into a driver rating whose weights the user can adjust.
- Run locally on a laptop first; hosting is optional later.

Out of scope: live timing, predictions for future races, lap-by-lap data (it needs an F1 TV account), and seasons before 2006 (before the Q1/Q2/Q3 qualifying format, qualifying laps don't show true car pace).

## Architecture & tech stack

The pipeline is the only part that calls the results API, so every page loads from SQLite in milliseconds.

&#91;embedded content: architecture · offline pipeline, online app\]

| Layer | Choice | Why |
| --- | --- | --- |
| Data | FastF1 (its Jolpica client), pandas, NumPy, scikit-learn (isotonic regression) | FastF1 is Python, so the whole data side stays in one language |
| Storage | SQLite + SQLAlchemy | One file, no server; easy to swap for Postgres if hosted |
| API | FastAPI + Pydantic | Typed responses, automatic docs at `/docs` |
| Frontend | React, Vite, TypeScript, Recharts, TanStack Table, React Router | Fast dev server, good chart and table libraries |
| Tooling | uv (Python), npm, pytest, Vitest | Simple setup on a MacBook |
| Hosting (later) | Render or Fly.io for the API, Vercel for the frontend | Free tiers; v1 runs on localhost only |

## Data sources

Everything comes from Jolpica (the Ergast successor) through FastF1's client, so the project needs no scraping and no account.

| Source | Through | Gives | Used for |
| --- | --- | --- | --- |
| Jolpica | `fastf1.ergast.Ergast()` | Race, qualifying and sprint results: grid, finish position, status, points, Q1/Q2/Q3 times | Raw stats, car pace, DNF classification |

Turn on FastF1's disk cache before any load. Jolpica allows about 200 calls an hour and a season takes about a dozen; the cache also covers for rate-limit errors.

## Data pipeline

A command-line script does all the heavy work ahead of time; the web app only reads the database it writes.

```
python -m pipeline.ingest --season 2026          # whole season
python -m pipeline.ingest --season 2026 --round 12  # one race
python -m pipeline.compute                        # derived stats + expectations, all seasons
```

1. **Ingest:** for each round, store race, qualifying and sprint results, including Q1/Q2/Q3 times.
2. **Car pace:** compute each team's pace per race (see Car pace method).
3. **Expectations:** fit the rival curves and expected values from all ingested seasons.
4. **Derived stats:** raw stats, teammate head-to-heads, actual vs expected deltas.

Each step is idempotent: re-running a round replaces its rows, never duplicates them.

## Data model (SQLite tables)

One SQLite file (`data/f1.db`), accessed through SQLAlchemy. Raw tables are filled by ingest; derived tables are rebuilt by compute.

| Table | Key | Main columns | Kind |
| --- | --- | --- | --- |
| `drivers` | driver\_id | code, full name, nationality | Raw |
| `teams` | team\_id, season | name, colour | Raw |
| `races` | race\_id | season, round, name, circuit, date, is\_sprint\_weekend | Raw |
| `entries` | race\_id, driver\_id | team\_id, quali\_pos, grid, finish\_pos, status, points, classified, dnf\_cause (driver / mechanical / other / none) | Raw |
| `quali_laps` | race\_id, driver\_id | best Q1, Q2, Q3 time (s) | Raw |
| `car_pace` | race\_id, team\_id | quali\_gap\_pct, pace\_rank | Derived |
| `expectations` | season, adv\_pct | p\_quali\_ahead, p\_finish\_ahead (rival curves) | Derived |
| `driver_race` | race\_id, driver\_id | expected and actual values, deltas, teammate gaps | Derived |
| `driver_season` | season, driver\_id | all raw stats, all deltas, head-to-head counts | Derived |

Points are stored as awarded that season. A second column with points recalculated under one fixed system lets seasons be compared fairly.

## Metrics: raw stats and teammate head-to-heads

Raw stats are computed per driver per season and normalised per race started where it makes sense.

| Metric | Definition |
| --- | --- |
| Average qualifying position | Mean of quali\_pos over sessions entered |
| Average grid position | Mean of grid (includes penalties) |
| Average finish position | Mean of finish\_pos over classified finishes only |
| Points, points per race | Season total; total / races started |
| Wins, podiums, poles, front rows, top 10s | Counts, plus rate per race started |
| Positions gained | Mean of grid minus finish, classified finishes only |
| DNFs | Count, split by cause: driver, mechanical, other |

Teammate head-to-heads use only races both drivers started in the same car:

- **Qualifying head-to-head:** who qualified ahead; count and percentage.
- **Qualifying gap:** the gap in the last session both reached (Q3, else Q2, else Q1), as % of the faster lap. Season value = median.
- **Race head-to-head:** who finished ahead, leaving out races where either driver had a mechanical DNF.

## Car pace and expected-value method

Each car gets a pace gap to the fastest car for every race; the gaps to every other car set what a driver in that car should achieve, learned from past seasons.

**Step 1: team pace per race.** A team's lap in a session is its faster driver's, so a weak teammate does not drag the car down, corrected to what an average driver would have done (below). Two teams are only compared in a session both ran, so a lap on a rubbered-in or drying track is never set against one from earlier:

- teams in the last session: gap to the fastest lap there
- a team knocked out earlier: gap to the slowest team that went through, in the session both ran, plus that team's own gap

```latex
\text{quali\_gap}_t = \text{quali\_gap}_b + 100 \cdot \frac{q_{t,s} - q_{b,s}}{q_{b,s}}
```

Here s is team t's last session and b the slowest team that went further. Q3 ran on race fuel until 2009, so for those seasons it is left out. Sort teams by quali\_gap to get pace\_rank 1 to N. Race pace is judged only through results.

**Driver correction.** Without it a star makes the car look faster and the teammate is measured against the star (Verstappen's teammates rated last in 6 of 8 seasons, while rating mid-field or better elsewhere). Each driver-season gets a pace against an average driver, in %, by least squares over every pairing's median teammate gap per season (weighted by races), each driver's pace tied to their previous season's (more loosely across gap years) and pulled slightly towards average. Drivers moving teams link everyone into one scale. A season's values are fitted without that season's gaps, so no driver's own season sets their car's pace; a driver seen in one season only counts as average. The faster driver's lap is scaled by (1 - pace / 100) before the comparison above. Checks: hiding each season's teammate gaps, the other seasons predict which teammate is faster 77% of the time; ratings of drivers who change teams correlate 0.43 season to season, up from 0.18.

**Step 2: expected values.** Fitted on every season but the one being rated, so a driver's own results do not set their own expectations:

1. Rival curves: for every pair of drivers in a race, how often the rival qualified (or finished) ahead, by how much faster the rival's car was. The finish curve uses drivers who were classified with no breakdown.
2. Expected position = 1 + the sum of those chances over that race's field. A car far clear of the rest expects more than one only just ahead.
3. Points, podium, win and pole chances: per pace rank (6th and slower pooled), what drivers scored by that expected number ahead. Ranking first keeps each rank right on average; the number then splits a clear-fastest car from a narrowly-fastest one.

Every curve is isotonic, so expected results never improve as a car gets slower. Against the earlier rank-only curves this predicts every outcome better on held-out seasons (points, positions, podiums, wins and poles).

**Step 3: deltas.** Every stat gets an expected value: summed over races for counts (points, podiums, wins), averaged for positions. Delta is signed so that positive always means overperformance.

```latex
\Delta_{\text{points}} = \sum_r (\text{points}_r - E[\text{points} \mid \text{car}_r]) \qquad \Delta_{\text{quali}} = \overline{E[\text{qpos}]} - \overline{\text{qpos}}
```

## Combined driver rating

The rating is a weighted sum of three standardised components; the user sets the weights with sliders.

| Component | Input | Default weight |
| --- | --- | --- |
| Qualifying vs car | Δ average qualifying position | 35% |
| Results vs car | Δ points per race | 40% |
| Teammate | Median qualifying gap to teammate (%) | 25% |

Each component is turned into a z-score across that season's drivers, so different units can be added. Rating = sum of weight × z, rescaled so the season's best driver gets 100 and the lowest-rated regular 60. Regulars (5+ starts; early in a season, the most so far) set the z-score mean, spread and that scale, so a stand-in's one bad weekend cannot set the floor; drivers with fewer than 5 starts can rate below 60 and show in grey, marked as low confidence.

The frontend recalculates the rating from the components when sliders move, so no new API call is needed.

## API endpoints

FastAPI, read-only, JSON. Pydantic models define every response, so FastAPI's built-in docs at `/docs` describe the whole API.

| Method + path | Returns | Used by |
| --- | --- | --- |
| `GET /api/seasons` | Seasons in the database | Season picker |
| `GET /api/seasons/{year}/drivers` | One row per driver: raw stats, deltas, rating components | Season overview, rating builder |
| `GET /api/seasons/{year}/teams` | Teams, drivers, average pace rank | Teammate battles |
| `GET /api/seasons/{year}/teammates` | Head-to-head counts and gaps per team | Teammate battles |
| `GET /api/seasons/{year}/car-pace` | Pace rank per team per race | Car pace chart on driver page |
| `GET /api/driver-seasons` | Every driver-season | All-time leaderboard, search |
| `GET /api/teams` | Every team under its current name (renamed teams joined) | Search |
| `GET /api/teams/{id}` | A team's pace by season and each driver's stint there | Team page |
| `GET /api/drivers/{id}?season={year}` | Driver summary for one season | Driver page |
| `GET /api/drivers/{id}/races?season={year}` | Race-by-race expected vs actual | Driver page |
| `GET /api/drivers/{id}/seasons` | All of a driver's seasons | Career rating and rating-by-season chart |
| `GET /api/compare?d=ver:2026&d=nor:2026` | Side-by-side stats for 2–3 driver-seasons | Compare page |
| `GET /api/expectations?season={year}` | Rival curves, and the season's average expectations per pace rank | Methodology panel |

## Frontend pages

React + Vite + TypeScript, Recharts for charts, TanStack Table for tables, React Router for pages. Team colours come from the `teams` table.

1. **Season overview** (`/`): season picker; a sortable table of every driver, each stat with its delta in the same cell; deltas coloured teal (above car) or red (below car); a P1 · P2 · P3 medal tally and poles.
2. **Over/underperformance** (`/season/:year/chart`): scatter plot of each driver's expected vs actual season points, with a diagonal line where actual equals expected. A toggle switches the stat (points, quali position, podiums). Clicking a dot opens the driver page.
3. **Driver page** (`/driver/:id/:year`): season and career rating in the header; summary cards (points delta, qualifying delta, teammate head-to-head); rating by season as a line; a bar chart of delta per race, above and below zero; the car's pace rank per race as a line underneath.
4. **Teammate battles** (`/season/:year/teammates`): one card per team with quali and race head-to-head scores and median gaps.
5. **Rating builder** (`/season/:year/rating`): three weight sliders and a ranking that re-sorts live.
6. **Compare** (`/compare`): pick 2–3 driver-seasons from any year; stats and deltas side by side.
7. **Methodology** (`/about`): the rival curves, expectations by pace rank and the caveats below, so users know what the numbers mean.
8. **All-time** (`/leaderboard`): every driver by career rating (season ratings weighted by starts; under 5 starts unranked), sortable by seasons, starts, medals or poles.
9. **Team page** (`/team/:id`): car pace rank by season, drivers ranked by their rating at the team, season-by-season table. Renamed teams are one page; mid-season moves count for each team.

A search box in the header finds any driver or team by name.

## Edge cases and caveats

The biggest limit is circularity: car pace is measured through the drivers. The driver correction stops a star's teammate being judged against the star, but teammate gaps cannot tell a great driver from a car that only suits one driver; the Methodology page must say so.

**Results handling:**

- **Mechanical DNFs:** left out of finish-based expectations and deltas; shown separately.
- **Driver-caused DNFs:** counted (0 points, no finish position); position averages use finishes only, and DNF counts sit beside them.
- **Unclear causes** (collisions, accidents): counted, but flagged in the race list so the user can judge.
- **Grid penalties:** do not affect qualifying stats; they do affect positions gained.
- **Sprints:** stored, but kept out of the main stats in v1.
- **Mid-season driver changes:** each driver is compared only to whoever shared the car that race.
- **Small samples:** under 5 starts, ratings are shown as low confidence.

## Build milestones

Each milestone ends with something working in the browser; commit after each one.

1. **Skeleton:** repo layout (`pipeline/`, `api/`, `web/`), FastAPI hello endpoint, Vite app calling it. Done when the browser shows data from the API.
2. **Raw ingest:** `races`, `entries`, `drivers`, `teams` for one season. Done when the season overview lists every driver with points, wins and podiums.
3. **Full raw stats:** all metrics in the raw stats table, sortable. Check them against the official standings.
4. **Teammates:** teammate head-to-heads; Teammate battles page.
5. **Car pace:** `car_pace` table and pace rank per race; check the ranks look sensible for a known season.
6. **Expectations + deltas:** ingest 2006 onwards, fit the curves, show deltas on the overview.
7. **Charts + driver page:** scatter plot, per-race delta bars, car pace line.
8. **Rating builder + compare:** sliders, live re-ranking, compare page.
9. **Polish:** Methodology page, loading states, tests for the expectation fit.

Write unit tests (pytest) for the pipeline from milestone 2 onwards: the maths is where bugs hide, and they are easy to test on small hand-made data.

## Claude Code kickoff prompt

Save this doc as `SPEC.md` in the empty repo (export it as Markdown), then start Claude Code there with:

```
Read SPEC.md. It describes a web app that rates F1 drivers against their cars.
First, write a CLAUDE.md summarising the stack, folder layout and commands.
Then plan milestone 1 (Skeleton) and milestone 2 (Raw ingest) only, show me the
plan, and wait for my OK before writing code. Use Python 3.12, uv for Python
dependencies, FastAPI, SQLAlchemy + SQLite, FastF1 with caching enabled, and
React + Vite + TypeScript for the frontend. Add pytest tests for the pipeline.
```

After each milestone, ask Claude Code to run the tests and the app, then start the next milestone in a fresh session to save usage.
