# F1 Driver Evaluation

Rates every Formula 1 driver against the car they drove, season by season (2006 onwards, the current qualifying format). A driver who
finishes 6th in the 4th-fastest car did better than one who finishes 4th in the fastest, and the ratings
here reflect that.

## How it works

1. **Car pace.** For each race, the team's faster driver's qualifying laps, as a gap to the fastest car. Cars
   are only compared in a session both ran, so a rubbered-in or drying track doesn't skew it. The lap is corrected
   to what an average driver would have done, using each driver's gaps to teammates across their career, so a
   star's teammate isn't measured against the star. That ranks the cars.
2. **Expected result.** From the other seasons: how often a rival finishes ahead, by how much faster their car
   was. Summed over the field, that gives the expected qualifying position, finish, points, podiums, wins and
   poles, so a car well clear of the rest expects more than one only just ahead.
3. **Over / under.** What the driver actually did minus what the car was expected to do. Positive means the
   driver beat the car.
4. **Rating.** Three parts: qualifying vs car (35%), results vs car (40%) and the qualifying gap to the
   teammate (25%). They are combined per season and scaled so the season's best driver gets 100 and the
   lowest-rated regular gets 60 (drivers with fewer than 5 starts don't set the scale and can fall below). A career rating is the starts-weighted mean of a driver's season ratings.

Ratings rank drivers within one season; they are not a fixed skill score across years. It uses race results
only (no lap data), so race pace is judged through results, not lap times. The in-app Methodology page has
the full details and caveats.

## Pages

- **Season overview:** every driver's stats beside the same stats measured against their car, with a
  P1 · P2 · P3 medal tally and poles.
- **Over / under:** each driver as a team-coloured dot, actual vs expected.
- **Teammate battles:** head-to-head in qualifying and races.
- **Rating builder:** move the weights and watch the ranking re-sort.
- **Driver page:** season and career ratings, race-by-race table and charts.
- **All-time:** every driver ranked by career rating, with best season and career medals.
- **Team page:** a team's car pace by season and which of its drivers got the most out of it. Renamed teams are
  joined (Toro Rosso, AlphaTauri and RB are one page), and mid-season moves count for each team.
- **Compare:** any driver-seasons side by side.

The search box in the header finds any driver or team by name.

## Run it locally

Needs [uv](https://docs.astral.sh/uv/) and Node.js.

```bash
uv sync
cd web && npm install && cd ..
```

Load results (from the [Jolpica](https://github.com/jolpica/jolpica-f1) F1 API) and compute the ratings:

```bash
uv run python -m pipeline.ingest --season $(seq 2026 -1 2006)
uv run python -m pipeline.compute
```

Jolpica allows about 200 calls an hour and a season takes about a dozen, so a full load runs into the limit; ingest
waits and retries on its own, so just leave it running.
Responses are cached in `cache/`. Rerun `compute` after pulling new code.

Then start the API and the site, each in its own terminal:

```bash
uv run uvicorn api.main:app --port 8000
```

```bash
cd web && npm run dev
```

Open http://localhost:5173.

## Keep it up to date

`scripts/update.sh` pulls this season's results and recomputes the ratings. To run it every Monday at 09:00 on a
Mac (or at the next wake, if it was asleep):

```bash
./scripts/install-weekly-update.sh
```

The log is at `~/Library/Logs/f1drivereval-update.log`. To remove it:

```bash
launchctl bootout gui/$(id -u)/com.f1drivereval.update && rm ~/Library/LaunchAgents/com.f1drivereval.update.plist
```

## Tests

```bash
uv run pytest
cd web && npm test && npm run typecheck
```

## Built with

Python (pandas, scikit-learn, FastAPI, SQLite) for the data and API; React, TypeScript, Vite, TanStack Table
and Recharts for the site. Results come from Jolpica via FastF1's Ergast client.
