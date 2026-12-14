# F1 Driver Evaluation

Rates each F1 driver against their car, per season (2006 onwards), plus career and team histories. Full spec: `SPEC.md`.

## Stack

- Pipeline: Python 3.12, Jolpica results via FastF1's `fastf1.ergast` client (caching, rate limits), pandas, NumPy,
  scikit-learn (isotonic regression)
- Storage: SQLite at `data/f1.db`, schema in SQLAlchemy Core (`pipeline/db.py`, shared with the API)
- API: FastAPI + Pydantic (`api/main.py`; response models are generated from the table columns)
- Web: React + Vite + TypeScript, React Router, TanStack Table v9, Recharts (`web/`)
- Tools: uv, npm, pytest, Vitest

## Layout

```
pipeline/db.py       tables (raw + derived), engine, replace_rows()
pipeline/ingest.py   race, qualifying and sprint results from Jolpica -> raw tables
pipeline/compute.py  car pace, expectations, deltas, teammates, rating -> derived tables
api/main.py          read-only JSON endpoints under /api
web/src/pages/       one file per page; api.ts = types + fetch hook; rating.ts = rating and career maths
web/public/          tab icons (SVG + PNG; Safari needs the PNG)
scripts/             update.sh (ingest this season + compute); install-weekly-update.sh (launchd, Mondays 09:00)
tests/               pytest; web/src/*.test.ts = Vitest
cache/               FastF1 HTTP cache (gitignored)
```

## Commands

```bash
uv sync
uv run python -m pipeline.ingest --season 2026            # or several: --season 2024 2025 2026; --round 12
uv run python -m pipeline.compute                         # rebuilds all derived tables; rerun after pulling
uv run uvicorn api.main:app --reload                      # API on :8000
cd web && npm install && npm run dev                      # web on :5173, proxies /api to :8000
uv run pytest
cd web && npm test && npm run typecheck
```

## Things to know

- Results only, on purpose: no F1 TV account, so SPEC.md's lap-based parts (race pace, clean laps, wet flags)
  are not built. Car pace = the team's faster driver's quali laps, corrected to an average driver by
  `driver_skill` (career teammate gaps, each season fitted without itself), teams compared in the last session both
  ran (`chain_gaps`); expectations come from rival curves summed over the field; the rating has three parts.
- Rate limits: Jolpica allows ~200 calls/hour; a season is about a dozen calls. Ingest retries with backoff and
  falls back to FastF1's HTTP cache in `cache/` when Jolpica answers 429.
- Since 2023 Jolpica only reports "Retired", so most DNFs then are `dnf_cause = other` (counted, flagged).
- Deltas are signed so positive = driver beat the car, everywhere.
- Seasons from 2006 (Q1/Q2/Q3 qualifying); 2003-05 one-lap race-fuel qualifying would break car pace. Q3 in 2006-09
  ran on race fuel too, so `driver_pace` drops it (`RACE_FUEL_Q3_UNTIL`).
- `race_id = season * 100 + round`; `driver_id` = lowercase three-letter code; clashes (Michael vs Mick Schumacher)
  go in `DRIVER_ID_OVERRIDES` in `pipeline/ingest.py`, and ingest refuses a clash it doesn't know.
- Team pages join renamed teams (Toro Rosso -> RB etc.) through `TEAM_LINEAGE` in `api/main.py`; add new
  renames there.
- Rating weights live in two places: `RATING_WEIGHTS` in `pipeline/compute.py` and `COMPONENTS` in `web/src/rating.ts`.
- Cast numpy ints to `int` before using them in SQL filters (SQLite binds numpy int64 as a blob).
