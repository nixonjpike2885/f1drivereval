"""Load race, qualifying and sprint results into data/f1.db.

Results come from Jolpica (the Ergast successor) through fastf1.ergast: free, a dozen calls per season.

    uv run python -m pipeline.ingest --season 2026
    uv run python -m pipeline.ingest --season 2026 --round 12
    uv run python -m pipeline.ingest --season 2026 2025 2024     # one process shares FastF1's rate limiter
"""
import argparse
import logging
import time

import fastf1
import pandas as pd
import requests
from fastf1.ergast import Ergast
from fastf1.exceptions import ErgastInvalidRequestError, RateLimitExceededError

from pipeline import db

log = logging.getLogger("ingest")
STD_POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1]  # fixed system for points_std (no fastest-lap point)
NOT_STARTED = {"Did not start", "Withdrew", "Did not qualify", "Did not prequalify"}
DRIVER_FAULT = {"spun off"}
MECHANICAL = ("engine", "gearbox", "transmission", "clutch", "hydraulic", "electr", "brake", "suspension", "power",
              "turbo", "battery", "overheat", "leak", "pressure", "fuel", "exhaust", "wheel", "shaft", "steering",
              "radiator", "cooling", "pump", "throttle", "vibration", "mechanical", "technical", "differential",
              "undertray", "mgu", "spark", "pneumatic", "drivetrain")
TEAM_COLOURS = {
    "mercedes": "#00d7b6", "ferrari": "#ed1131", "red_bull": "#4781d7", "mclaren": "#f47600",
    "aston_martin": "#229971", "alpine": "#00a1e8", "williams": "#1868db", "rb": "#6c98ff", "haas": "#9c9fa2",
    "sauber": "#01c00e", "audi": "#8e1b2b", "cadillac": "#2b2b2b", "alphatauri": "#2b4562",
    "toro_rosso": "#469bff", "alfa": "#900000", "renault": "#d4b800", "racing_point": "#f596c8",
    "force_india": "#ff80c7",
    # 2006-2017 teams
    "toyota": "#f0f0f0", "honda": "#c8c8c8", "brawn": "#d6f000", "bmw_sauber": "#6e8fb8", "super_aguri": "#d9534f",
    "midland": "#9e6b2f", "mf1": "#9e6b2f", "spyker": "#9e6b2f", "spyker_mf1": "#9e6b2f",
    "lotus_racing": "#1e6b3a", "team_lotus": "#1e6b3a", "caterham": "#0d5c2c", "lotus_f1": "#c9a227",
    "virgin": "#8c1c13", "marussia": "#6b0f1a", "manor": "#3466b0", "hrt": "#a6936b",
}
# Ergast driverId -> driver_id where two drivers share a three-letter code; the more recent driver keeps it
DRIVER_ID_OVERRIDES = {"michael_schumacher": "mis", "albers": "abe", "doornbos": "dor", "haryanto": "hry", "vergne": "jev"}
ergast = Ergast(result_type="raw", auto_cast=True, limit=100)


def dnf_cause(status: str, classified: bool, started: bool) -> str:
    """driver / mechanical / other / none. Since 2023 Jolpica only says 'Retired', which lands in other."""
    if classified or not started:
        return "none"
    s = status.lower()
    if s in DRIVER_FAULT:
        return "driver"
    if s == "ers" or any(k in s for k in MECHANICAL):
        return "mechanical"
    return "other"


def jolpica(method: str, season: int, rnd: int | None = None) -> dict:
    """{round: race} from a paged Jolpica endpoint; a race split across pages gets its rows merged."""
    races, seen, resp = {}, 0, getattr(ergast, method)(season=season, round=rnd)
    while True:
        for race in resp:
            key = next(k for k in race if k.endswith("Results"))
            races.setdefault(race["round"], {**race, key: []})[key].extend(race[key])
            seen += len(race[key])
        if seen >= resp.total_results:
            return races
        resp = resp.get_next_result_page()


def _secs(td):
    return td.total_seconds() if td is not None and not pd.isna(td) else None


def build_results(season: int, race_res: dict, quali_res: dict, sprint_res: dict) -> dict[str, pd.DataFrame]:
    races, drivers, teams, entries, quali, ergast_ids = [], {}, {}, [], [], {}
    for rnd, race in sorted(race_res.items()):
        rid = season * 100 + rnd
        races.append(dict(race_id=rid, season=season, round=rnd, name=race["raceName"],
                          circuit=race["Circuit"]["circuitName"], date=str(race["date"])[:10],
                          is_sprint_weekend=rnd in sprint_res))
        qres = {q["Driver"]["driverId"]: q for q in quali_res.get(rnd, {}).get("QualifyingResults", [])}
        sres = {s["Driver"]["driverId"]: s for s in sprint_res.get(rnd, {}).get("SprintResults", [])}
        field = len(race["Results"])
        for res in race["Results"]:
            d, team = res["Driver"], res["Constructor"]["constructorId"]
            did = DRIVER_ID_OVERRIDES.get(d["driverId"]) or (d.get("code") or d["driverId"][:3]).lower()
            if ergast_ids.setdefault(did, d["driverId"]) != d["driverId"]:
                raise ValueError(f"{d['driverId']} and {ergast_ids[did]} both map to {did!r}: add DRIVER_ID_OVERRIDES")
            drivers[did] = dict(driver_id=did, code=did.upper(), full_name=f"{d['givenName']} {d['familyName']}",
                                nationality=d.get("nationality"))
            teams[team] = dict(team_id=team, season=season, name=res["Constructor"]["name"],
                               colour=TEAM_COLOURS.get(team, "#888888"))
            classified, started = str(res["positionText"]).isdigit(), res["status"] not in NOT_STARTED
            pos = res["position"] if classified else None
            q, s = qres.get(d["driverId"]), sres.get(d["driverId"], {})
            entries.append(dict(
                race_id=rid, driver_id=did, team_id=team, number=res.get("number"), status=res["status"],
                dnf_cause=dnf_cause(res["status"], classified, started),
                quali_pos=q["position"] if q else None,
                grid=res["grid"] or field,  # grid 0 is a pit-lane start: count it as last
                finish_pos=pos, points=res["points"], points_std=STD_POINTS[pos - 1] if pos and pos <= 10 else 0.0,
                sprint_pos=s["position"] if str(s.get("positionText")).isdigit() else None,
                sprint_points=s.get("points"), classified=classified, started=started,
            ))
            if q:
                quali.append(dict(race_id=rid, driver_id=did, **{f"q{i}": _secs(q.get(f"Q{i}")) for i in (1, 2, 3)}))
    return {"races": pd.DataFrame(races), "drivers": pd.DataFrame(drivers.values()),
            "teams": pd.DataFrame(teams.values()), "entries": pd.DataFrame(entries),
            "quali_laps": pd.DataFrame(quali, columns=["race_id", "driver_id", "q1", "q2", "q3"])}


def write_results(engine, season: int, rows: dict[str, pd.DataFrame]):
    rids = rows["races"]["race_id"].tolist()
    known = dict(pd.read_sql(db.drivers.select(), engine)[["driver_id", "full_name"]].values)
    for did, name in rows["drivers"][["driver_id", "full_name"]].values:
        if known.get(did, name) != name:  # another driver, from another season, already has this id
            raise ValueError(f"{name} and {known[did]} both map to {did!r}: add DRIVER_ID_OVERRIDES")
    with engine.begin() as conn:
        db.replace_rows(conn, db.drivers, rows["drivers"], db.drivers.c.driver_id.in_(rows["drivers"]["driver_id"].tolist()))
        db.replace_rows(conn, db.teams, rows["teams"],
                        (db.teams.c.season == season) & db.teams.c.team_id.in_(rows["teams"]["team_id"].tolist()))
        for table in (db.races, db.entries, db.quali_laps):
            db.replace_rows(conn, table, rows[table.name], table.c.race_id.in_(rids))


def with_retry(fn, *args, tries=8):
    """Retry on FastF1's hourly limiter, Jolpica 429s and dropped connections; cached pages are not re-fetched."""
    for attempt in range(tries):
        try:
            return fn(*args)
        except (RateLimitExceededError, ErgastInvalidRequestError, requests.ConnectionError) as exc:
            if isinstance(exc, ErgastInvalidRequestError) and "Too Many Requests" not in str(exc):
                raise
            wait = 600 if isinstance(exc, RateLimitExceededError) else 30 * 2 ** attempt
            log.warning("%s; waiting %d s", str(exc).splitlines()[-1], wait)
            time.sleep(wait)
    raise RuntimeError(f"Rate limit still exceeded after {tries} tries")


def ingest(engine, season: int, rnd: int | None = None):
    race_res = with_retry(jolpica, "get_race_results", season, rnd)
    if not race_res:
        log.warning("%s: no results found", season)
        return
    rows = build_results(season, race_res, with_retry(jolpica, "get_qualifying_results", season, rnd),
                         with_retry(jolpica, "get_sprint_results", season, rnd))
    write_results(engine, season, rows)
    log.info("%s: results for %d rounds", season, len(race_res))


def main():
    ap = argparse.ArgumentParser(description="Load F1 results into data/f1.db")
    ap.add_argument("--season", type=int, nargs="+", required=True)
    ap.add_argument("--round", type=int)
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s", datefmt="%H:%M:%S")
    fastf1.set_log_level("WARNING")
    (db.ROOT / "cache").mkdir(exist_ok=True)
    fastf1.Cache.configure(cache_dir=str(db.ROOT / "cache"))
    engine = db.get_engine()
    for season in args.season:
        ingest(engine, season, args.round)


if __name__ == "__main__":
    main()
