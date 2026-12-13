"""Read-only JSON API over data/f1.db. Run: uv run uvicorn api.main:app --reload  (docs at /docs)."""
from typing import Annotated

from fastapi import FastAPI, HTTPException, Query
from pydantic import BaseModel, create_model
from sqlalchemy import func, select

from pipeline import db

engine = db.get_engine()
app = FastAPI(title="F1 Driver Evaluation", description="Rates each F1 driver against the car they drove.")


def model(table, **extra):
    """Response model with one field per table column, so the schema lives in pipeline/db.py only."""
    fields = {c.name: (c.type.python_type | None, None) for c in table.columns}
    return create_model(table.name.title().replace("_", ""), **fields, **extra)


DriverSeason = model(db.driver_season)
DriverRace = model(db.driver_race)
Expectation = model(db.expectations)
CarPace = model(db.car_pace, round=(int, ...), race_name=(str, ...))
TeammatePair = model(db.teammates, team_name=(str | None, None), colour=(str | None, None))


class Team(BaseModel):
    team_id: str
    name: str
    colour: str
    drivers: list[str]
    avg_pace_rank: float | None


class TeamSummary(BaseModel):
    team_id: str
    name: str
    colour: str
    first: int
    last: int


class TeamSeason(BaseModel):
    season: int
    name: str
    colour: str
    avg_pace_rank: float | None
    field: int | None  # how many cars were ranked that season


class TeamHistory(TeamSummary):
    seasons: list[TeamSeason]
    drivers: list[DriverSeason]


def rows(stmt) -> list[dict]:
    with engine.connect() as conn:
        return [dict(r) for r in conn.execute(stmt).mappings()]


def in_season(col, year):
    return col.between(year * 100, year * 100 + 99)  # race_id is season * 100 + round


@app.get("/api/seasons")
def seasons() -> list[int]:
    ds = db.driver_season
    return [r["season"] for r in rows(select(ds.c.season).distinct().order_by(ds.c.season.desc()))]


@app.get("/api/seasons/{year}/drivers")
def season_drivers(year: int) -> list[DriverSeason]:
    ds = db.driver_season
    return rows(select(ds).where(ds.c.season == year).order_by(ds.c.points.desc()))


@app.get("/api/seasons/{year}/teams")
def season_teams(year: int) -> list[Team]:
    t, e, cp = db.teams, db.entries, db.car_pace
    pace = {r["team_id"]: r["avg"] for r in rows(
        select(cp.c.team_id, func.avg(cp.c.pace_rank).label("avg")).where(cp.c.season == year).group_by(cp.c.team_id))}
    drivers = rows(select(e.c.team_id, e.c.driver_id).distinct().where(in_season(e.c.race_id, year)))
    teams = [Team(**r, drivers=sorted(d["driver_id"] for d in drivers if d["team_id"] == r["team_id"]),
                  avg_pace_rank=pace.get(r["team_id"])) for r in rows(select(t).where(t.c.season == year))]
    return sorted(teams, key=lambda team: team.avg_pace_rank or 99)


@app.get("/api/seasons/{year}/teammates")
def season_teammates(year: int) -> list[TeammatePair]:
    tm, t = db.teammates, db.teams
    return rows(select(tm, t.c.name.label("team_name"), t.c.colour)
                .join(t, (t.c.team_id == tm.c.team_id) & (t.c.season == tm.c.season), isouter=True)
                .where(tm.c.season == year, tm.c.driver_id < tm.c.teammate_id)  # each pair once
                .order_by(tm.c.team_id, tm.c.races.desc()))


@app.get("/api/seasons/{year}/car-pace")
def season_car_pace(year: int) -> list[CarPace]:
    cp, r = db.car_pace, db.races
    return rows(select(cp, r.c.round, r.c.name.label("race_name")).join(r, r.c.race_id == cp.c.race_id)
                .where(cp.c.season == year).order_by(r.c.round, cp.c.pace_rank))


@app.get("/api/driver-seasons")
def all_driver_seasons() -> list[DriverSeason]:
    """Every driver-season, for the all-time leaderboard."""
    ds = db.driver_season
    return rows(select(ds).order_by(ds.c.season, ds.c.driver_id))


@app.get("/api/teams")
def teams() -> list[TeamSummary]:
    """Every team, under its latest name and colour."""
    out = {}
    for r in rows(select(db.teams).order_by(db.teams.c.season)):
        first = out.get(r["team_id"], {}).get("first", r["season"])
        out[r["team_id"]] = {**r, "first": first, "last": r["season"]}
    return sorted(out.values(), key=lambda t: t["name"])


@app.get("/api/teams/{team_id}")
def team(team_id: str) -> TeamHistory:
    t, cp, ds = db.teams, db.car_pace, db.driver_season
    names = rows(select(t).where(t.c.team_id == team_id).order_by(t.c.season))
    if not names:
        raise HTTPException(404, f"No team {team_id!r}")
    pace = {r["season"]: r["avg"] for r in rows(
        select(cp.c.season, func.avg(cp.c.pace_rank).label("avg")).where(cp.c.team_id == team_id).group_by(cp.c.season))}
    field = {r["season"]: r["n"] for r in rows(select(cp.c.season, func.max(cp.c.pace_rank).label("n")).group_by(cp.c.season))}
    seasons = [TeamSeason(**r, avg_pace_rank=pace.get(r["season"]), field=field.get(r["season"])) for r in names]
    drivers = rows(select(ds).where(ds.c.team_id == team_id).order_by(ds.c.season, ds.c.starts.desc()))
    return TeamHistory(**names[-1], first=names[0]["season"], last=names[-1]["season"], seasons=seasons, drivers=drivers)


@app.get("/api/drivers/{driver_id}")
def driver(driver_id: str, season: int) -> DriverSeason:
    ds = db.driver_season
    found = rows(select(ds).where(ds.c.driver_id == driver_id.lower(), ds.c.season == season))
    if not found:
        raise HTTPException(404, f"No data for driver {driver_id!r} in {season}")
    return found[0]


@app.get("/api/drivers/{driver_id}/seasons")
def driver_seasons(driver_id: str) -> list[DriverSeason]:
    ds = db.driver_season
    return rows(select(ds).where(ds.c.driver_id == driver_id.lower()).order_by(ds.c.season))


@app.get("/api/drivers/{driver_id}/races")
def driver_races(driver_id: str, season: int) -> list[DriverRace]:
    dr = db.driver_race
    return rows(select(dr).where(dr.c.driver_id == driver_id.lower(), dr.c.season == season).order_by(dr.c.round))


@app.get("/api/compare")
def compare(d: Annotated[list[str], Query(min_length=2, max_length=3, description="driver:season, e.g. ver:2026")]
            ) -> list[DriverSeason]:
    out = []
    for item in d:
        driver_id, _, year = item.partition(":")
        if not (driver_id and year.isdigit()):
            raise HTTPException(422, f"Bad driver-season {item!r}; use driver:season, e.g. ver:2026")
        out.append(driver(driver_id, int(year)))
    return out


@app.get("/api/expectations")
def expectations(season: int | None = None) -> list[Expectation]:
    """Expected values by pace rank, fitted with `season` left out (default: latest season)."""
    ex = db.expectations
    if season is None:
        season = rows(select(func.max(ex.c.season).label("s")))[0]["s"]
    return rows(select(ex).where(ex.c.season == season).order_by(ex.c.pace_rank))
