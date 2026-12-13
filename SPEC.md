# F1 driver vs car performance web app spec

Dec 13, 2026 · @Nixon

## Overview & goals

A web app that rates each F1 driver against the car they drove. It answers one question per season: who got more out of their car than expected, and who got less?

- Show raw season stats for every driver: average qualifying position, points, wins, podiums, poles, DNFs.
- Estimate each car's pace per race and turn it into expected results.
- Show actual minus expected for every stat, plus teammate head-to-heads.
- Combine these into a driver rating whose weights the user can adjust.
- Run locally on a laptop first; hosting is optional later.

Out of scope for v1: live timing, predictions for future races, and seasons before 2018 (FastF1 lap data starts in 2018).

## Architecture & tech stack

The pipeline is the only part that calls FastF1, so every page loads from SQLite in milliseconds instead of waiting 10–30 seconds per session.

&#91;embedded content: architecture · offline pipeline, online app\]

| Layer | Choice | Why |
| --- | --- | --- |
| Data | FastF1, pandas, NumPy, scikit-learn (isotonic regression) | FastF1 is Python, so the whole data side stays in one language |
| Storage | SQLite + SQLAlchemy | One file, no server; easy to swap for Postgres if hosted |
| API | FastAPI + Pydantic | Typed responses, automatic docs at `/docs` |
| Frontend | React, Vite, TypeScript, Recharts, TanStack Table, React Router | Fast dev server, good chart and table libraries |
| Tooling | uv (Python), npm, pytest, Vitest | Simple setup on a MacBook |
| Hosting (later) | Render or Fly.io for the API, Vercel for the frontend | Free tiers; v1 runs on localhost only |

## Data sources

Everything comes through the FastF1 Python library, so the project needs no scraping.

| Source | Through | Gives | Used for |
| --- | --- | --- | --- |
| F1 live timing archive | `fastf1.get_session(...).load()` | Laps, sectors, tyre compound, stint, track status (SC/VSC), pit in/out | Race pace, qualifying gaps, clean-lap filtering |
| Session results | `session.results` | Grid, finish position, status (Finished, +1 Lap, Engine, Collision…), points, Q1/Q2/Q3 times | Raw stats, DNF classification |
| Jolpica (Ergast successor) | `fastf1.ergast.Ergast()` | Race and qualifying results, standings, sprints | Historical results, cross-checks, pre-2018 results if wanted later |

Turn on FastF1's disk cache (`fastf1.Cache.enable_cache('cache/')`) before any load. The first download of a full season takes a long time; later runs read from the cache.

## Data pipeline

A command-line script does all the heavy work ahead of time; the web app only reads the database it writes.

```
python -m pipeline.ingest --season 2026          # whole season
python -m pipeline.ingest --season 2026 --round 12  # one race
python -m pipeline.compute --season 2026          # derived stats + expectations
```

1. **Ingest:** for each round, load qualifying and race sessions; store results and laps.
2. **Clean laps:** mark each lap clean or not (rules in Edge cases).
3. **Car pace:** compute each team's pace per race (see Car pace method).
4. **Expectations:** fit the expected-value tables from all ingested seasons.
5. **Derived stats:** raw stats, teammate head-to-heads, actual vs expected deltas.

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
| `race_laps` | race\_id, driver\_id, lap | time (s), compound, tyre\_life, stint, pit\_in, pit\_out, track\_status, is\_clean | Raw |
| `car_pace` | race\_id, team\_id | quali\_gap\_pct, race\_pace\_gap\_pct, pace\_rank | Derived |
| `expectations` | pace\_rank | exp\_quali\_pos, exp\_finish\_pos, exp\_points, p\_podium, p\_win | Derived |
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
- **Race pace gap:** median clean-lap time of each driver, as %. Season value = median across races.

## Car pace and expected-value method

Each car gets a pace rank for every race; the rank sets what a driver in that car should achieve, learned from past seasons.

**Step 1: team pace per race.** Use the team's faster driver in each measure, so a weak teammate does not drag the car down.

```latex
\text{quali\_gap}_t = 100 \cdot \frac{\min_{d \in t} q_d - q_{\text{pole}}}{q_{\text{pole}}}
```

```latex
\text{race\_gap}_t = 100 \cdot \frac{\min_{d \in t} m_d - \min_{\text{all}} m}{\min_{\text{all}} m}
```

Here q is a driver's best qualifying lap and m is their median clean race lap. Combined pace = w × quali\_gap + (1 − w) × race\_gap, with w = 0.5 by default. Sort teams by combined pace to get pace\_rank 1 to N.

**Step 2: expected values per pace rank.** Over all ingested seasons, group every driver-race by its car's pace\_rank and average the outcomes:

- expected qualifying position, finish position and points
- probability of a podium, a win and a pole

Smooth each curve with isotonic regression so expected results never improve as the car gets slower. Leave the season being rated out of the fit, so a driver's own results do not set their own expectations.

**Step 3: deltas.** Every stat gets an expected value: summed over races for counts (points, podiums, wins), averaged for positions. Delta is signed so that positive always means overperformance.

```latex
\Delta_{\text{points}} = \sum_r (\text{points}_r - E[\text{points} \mid \text{rank}_r]) \qquad \Delta_{\text{quali}} = \overline{E[\text{qpos}]} - \overline{\text{qpos}}
```

## Combined driver rating

The rating is a weighted sum of four standardised components; the user sets the weights with sliders.

| Component | Input | Default weight |
| --- | --- | --- |
| Qualifying vs car | Δ average qualifying position | 25% |
| Race pace vs car | Driver's median clean-lap gap minus their car's race\_gap | 25% |
| Results vs car | Δ points per race | 30% |
| Teammate | Mean of qualifying and race pace gap to teammate (%) | 20% |

Each component is turned into a z-score across that season's drivers, so different units can be added. Rating = sum of weight × z, rescaled to 0–100 for display. Drivers with fewer than 5 starts show the rating in grey, marked as low confidence.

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
| `GET /api/drivers/{id}?season={year}` | Driver summary for one season | Driver page |
| `GET /api/drivers/{id}/races?season={year}` | Race-by-race expected vs actual | Driver page |
| `GET /api/compare?d=ver:2026&d=nor:2026` | Side-by-side stats for 2–3 driver-seasons | Compare page |
| `GET /api/expectations` | The expected-value curves by pace rank | Methodology panel |

## Frontend pages

React + Vite + TypeScript, Recharts for charts, TanStack Table for tables, React Router for pages. Team colours come from the `teams` table.

1. **Season overview** (`/`): season picker; a sortable table of every driver with raw stats and deltas side by side; deltas coloured green (above car) or red (below car).
2. **Over/underperformance** (`/season/:year/chart`): scatter plot of each driver's expected vs actual season points, with a diagonal line where actual equals expected. A toggle switches the stat (points, quali position, podiums). Clicking a dot opens the driver page.
3. **Driver page** (`/driver/:id/:year`): summary cards (rating, points delta, teammate head-to-head); a bar chart of delta per race, above and below zero; the car's pace rank per race as a line underneath.
4. **Teammate battles** (`/season/:year/teammates`): one card per team with quali and race head-to-head scores and median gaps.
5. **Rating builder** (`/season/:year/rating`): four weight sliders and a ranking that re-sorts live.
6. **Compare** (`/compare`): pick 2–3 driver-seasons from any year; stats and deltas side by side.
7. **Methodology** (`/about`): the expected-value curves and the caveats below, so users know what the numbers mean.

## Edge cases and caveats

The biggest limit is circularity: car pace is measured through the drivers, so a great driver makes their car look faster and their teammate look worse. Using the team's faster driver reduces this but cannot remove it; the Methodology page must say so.

**A lap is clean only if all of these hold:**

- track status is green (no SC, VSC or red flag)
- not a pit in-lap or out-lap, and not lap 1
- within 107% of the driver's median for that stint (removes traffic and incidents)
- the driver has at least 5 clean laps in the race; otherwise no race pace that race

**Results handling:**

- **Mechanical DNFs:** left out of finish-based expectations and deltas; shown separately.
- **Driver-caused DNFs:** counted (0 points, no finish position); position averages use finishes only, and DNF counts sit beside them.
- **Unclear causes** (collisions, accidents): counted, but flagged in the race list so the user can judge.
- **Grid penalties:** do not affect qualifying stats; they do affect positions gained.
- **Wet or mixed sessions:** flagged; pace from them is used, but the driver page marks those races.
- **Sprints:** stored, but kept out of the main stats in v1.
- **Mid-season driver changes:** each driver is compared only to whoever shared the car that race.
- **Small samples:** under 5 starts, ratings are shown as low confidence.

## Build milestones

Each milestone ends with something working in the browser; commit after each one.

1. **Skeleton:** repo layout (`pipeline/`, `api/`, `web/`), FastAPI hello endpoint, Vite app calling it. Done when the browser shows data from the API.
2. **Raw ingest:** `races`, `entries`, `drivers`, `teams` for one season. Done when the season overview lists every driver with points, wins and podiums.
3. **Full raw stats:** all metrics in the raw stats table, sortable. Check them against the official standings.
4. **Laps + teammates:** `race_laps`, clean-lap rules, teammate head-to-heads; Teammate battles page.
5. **Car pace:** `car_pace` table and pace rank per race; check the ranks look sensible for a known season.
6. **Expectations + deltas:** ingest 2018 onwards, fit the curves, show deltas on the overview.
7. **Charts + driver page:** scatter plot, per-race delta bars, car pace line.
8. **Rating builder + compare:** sliders, live re-ranking, compare page.
9. **Polish:** Methodology page, loading states, tests for the clean-lap rules and the expectation fit.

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
