"""Rebuild the derived tables: car pace, expected values, driver race and season stats, teammate battles, rating.

    uv run python -m pipeline.compute

Every run drops and recreates the derived tables, so a schema change in pipeline/db.py needs no migration.

Deltas are signed so that positive always means the driver beat their car.
"""
import argparse
import logging

import numpy as np
import pandas as pd
from sklearn.isotonic import IsotonicRegression

from pipeline import db

log = logging.getLogger("compute")
RATING_WEIGHTS = {"c_quali": 0.35, "c_results": 0.40, "c_teammate": 0.25}  # keep in sync with web/src/rating.ts
MIN_STARTS = 5
RATING_FLOOR = 60  # the season's lowest-rated driver; the best is 100 (game-style scale). Keep in sync with web/src/rating.ts


def load(engine):
    q = lambda sql: pd.read_sql(sql, engine)  # noqa: E731
    races = q("SELECT race_id, season, round, name FROM races")
    entries = q("SELECT * FROM entries").merge(races, on="race_id")
    for col in ("started", "classified"):
        entries[col] = entries[col].astype(bool)
    return entries, q("SELECT * FROM quali_laps"), q("SELECT * FROM teams"), q("SELECT * FROM drivers")


def driver_pace(entries, quali):
    """Entries plus q, the driver's best qualifying lap of the weekend."""
    df = entries.merge(quali, how="left", on=["race_id", "driver_id"])
    df["q"] = df[["q1", "q2", "q3"]].min(axis=1)
    return df


def car_pace(dp):
    """Team pace per race: its faster driver's best qualifying lap as a % gap to the fastest car (spec step 1)."""
    t = dp.groupby(["race_id", "team_id"], as_index=False).agg(q=("q", "min"))
    best = t.groupby("race_id")["q"].transform("min")
    t["quali_gap_pct"] = 100 * (t["q"] - best) / best
    t["pace_rank"] = t.groupby("race_id")["quali_gap_pct"].rank(method="first").astype("Int64")
    t["season"] = t["race_id"] // 100
    return t


def build_base(dp, cp):
    """Every driver-race of every season with its car's pace rank and the outcomes the curves are fitted on."""
    d = dp.merge(cp[["race_id", "team_id", "pace_rank"]], on=["race_id", "team_id"], how="left")
    by_race = d.groupby("race_id")
    field = by_race["driver_id"].transform("size")
    # positions as fractions of the field, so a 22-car season can expect P21 from a 20-car curve
    d["x"] = (d["pace_rank"].astype(float) - 0.5) / by_race["pace_rank"].transform("max").astype(float)
    d["quali_frac"] = (d["quali_pos"] - 0.5) / field
    d["finish_frac"] = (d["finish_pos"] - 0.5) / field
    d["counted"] = d["started"] & (d["dnf_cause"] != "mechanical")
    d["podium"] = d["classified"] & (d["finish_pos"] <= 3)
    d["win"] = d["classified"] & (d["finish_pos"] == 1)
    d["pole"] = d["quali_pos"] == 1
    return d


def fit_expectations(base, season):
    """Expected outcomes per pace rank for `season`, fitted on every other season (spec step 2)."""
    ranked = base[base["pace_rank"].notna()]
    train = ranked[ranked["season"] != season]
    if train.empty:  # only one season ingested: fit on itself (fit_seasons shows it)
        train = ranked[ranked["season"] == season]
    target = ranked[ranked["season"] == season]
    if target.empty:
        return pd.DataFrame(columns=[c.name for c in db.expectations.columns])
    n_teams = int(target["pace_rank"].max())
    field = target.groupby("race_id")["driver_id"].size().median()
    ranks = np.arange(1, n_teams + 1)

    def curve(rows, y, increasing, scaled=False):
        # positions scale with field size; points, podiums, wins and poles are a fixed supply, so they go by plain rank
        x, x_new = (train["x"], (ranks - 0.5) / n_teams) if scaled else (train["pace_rank"], ranks)
        keep = (rows & y.notna()).to_numpy()
        iso = IsotonicRegression(increasing=increasing, out_of_bounds="clip")
        return iso.fit(x.to_numpy(dtype=float)[keep], y.to_numpy(dtype=float)[keep]).predict(x_new)

    has_q, counted = train["quali_pos"].notna(), train["counted"]
    return pd.DataFrame({
        "season": season, "pace_rank": ranks,
        "exp_quali_pos": curve(has_q, train["quali_frac"], True, scaled=True) * field + 0.5,
        "exp_finish_pos": curve(counted & train["classified"], train["finish_frac"], True, scaled=True) * field + 0.5,
        "exp_points": curve(counted, train["points_std"], False),
        "p_podium": curve(counted, train["podium"].astype(float), False),
        "p_win": curve(counted, train["win"].astype(float), False),
        "p_pole": curve(has_q, train["pole"].astype(float), False),
        "fit_seasons": ",".join(str(s) for s in sorted(train["season"].unique())),
    })


def add_teammates(d):
    """Compare each driver with whoever shared the car that race; both must have started."""
    s = d.loc[d["started"], ["race_id", "team_id", "driver_id", "quali_pos", "q1", "q2", "q3", "finish_pos",
                             "classified", "dnf_cause"]]
    p = s.merge(s, on=["race_id", "team_id"], suffixes=("", "_tm"))
    p = p[p["driver_id"] != p["driver_id_tm"]].drop_duplicates(["race_id", "driver_id"])
    both = [(p[f"q{i}"].notna() & p[f"q{i}_tm"].notna()).to_numpy() for i in (3, 2, 1)]  # last session both reached
    mine = np.select(both, [p[f"q{i}"] for i in (3, 2, 1)], np.nan)
    theirs = np.select(both, [p[f"q{i}_tm"] for i in (3, 2, 1)], np.nan)
    race_valid = (p["dnf_cause"] != "mechanical") & (p["dnf_cause_tm"] != "mechanical") & (p["classified"] | p["classified_tm"])
    out = pd.DataFrame({
        "race_id": p["race_id"], "driver_id": p["driver_id"], "teammate_id": p["driver_id_tm"],
        "quali_ahead": (p["quali_pos"] < p["quali_pos_tm"]).astype(float).where(p["quali_pos"].notna() & p["quali_pos_tm"].notna()),
        "tm_quali_gap_pct": 100 * (mine - theirs) / np.minimum(mine, theirs),
        "race_ahead": (p["classified"] & (~p["classified_tm"] | (p["finish_pos"] < p["finish_pos_tm"]))).astype(float)
        .where(race_valid),
    })
    return d.merge(out, on=["race_id", "driver_id"], how="left")


def driver_races(base, exp, season):
    """One row per driver per race of `season`: expected vs actual and teammate comparison (spec step 3)."""
    d = base[base["season"] == season].merge(exp.drop(columns=["season", "fit_seasons"]), on="pace_rank", how="left")
    d["d_quali"] = d["exp_quali_pos"] - d["quali_pos"]
    d["d_finish"] = (d["exp_finish_pos"] - d["finish_pos"]).where(d["counted"])
    d["d_points"] = (d["points_std"] - d["exp_points"]).where(d["counted"])
    d["race_name"] = d["name"]
    return add_teammates(d)


def rate(comps: pd.DataFrame, weights=RATING_WEIGHTS) -> pd.Series:
    """Weighted sum of z-scores across the season's drivers, rescaled to RATING_FLOOR-100. Missing component = average."""
    c = comps[list(weights)]
    z = ((c - c.mean()) / c.std(ddof=0)).fillna(0)
    score = sum(w * z[k] for k, w in weights.items())
    span = score.max() - score.min()
    return RATING_FLOOR + (100 - RATING_FLOOR) * (score - score.min()) / span if span else score * 0 + (RATING_FLOOR + 100) / 2


def driver_seasons(d, teams, drivers, season):
    """Season totals per driver: raw stats, expected values, deltas, head-to-heads and rating."""
    st, cl = d["started"], d["classified"]
    on_q, on_c = d["d_quali"].notna(), d["d_points"].notna()  # races with an expectation
    g = d.assign(
        grid_st=d["grid"].where(st), finish_cl=d["finish_pos"].where(cl), gained=(d["grid"] - d["finish_pos"]).where(cl),
        second=cl & (d["finish_pos"] == 2), third=cl & (d["finish_pos"] == 3), top10=cl & (d["finish_pos"] <= 10), front_row=d["quali_pos"] <= 2, dnf=st & ~cl,
        dnf_d=st & ~cl & (d["dnf_cause"] == "driver"), dnf_m=st & ~cl & (d["dnf_cause"] == "mechanical"),
        dnf_o=st & ~cl & (d["dnf_cause"] == "other"),
        exp_quali_c=d["exp_quali_pos"].where(on_q), exp_finish_c=d["exp_finish_pos"].where(d["d_finish"].notna()),
        exp_points_c=d["exp_points"].where(on_c), exp_podiums_c=d["p_podium"].where(on_c),
        exp_wins_c=d["p_win"].where(on_c), exp_poles_c=d["p_pole"].where(on_q),
        d_podium=(d["podium"] - d["p_podium"]).where(on_c), d_win=(d["win"] - d["p_win"]).where(on_c),
        d_pole=(d["pole"] - d["p_pole"]).where(on_q),
    ).groupby("driver_id")
    s = g.agg(
        races=("race_id", "size"), starts=("started", "sum"), avg_quali=("quali_pos", "mean"),
        avg_grid=("grid_st", "mean"), avg_finish=("finish_cl", "mean"), points=("points", "sum"),
        points_std=("points_std", "sum"), wins=("win", "sum"), seconds=("second", "sum"),
        thirds=("third", "sum"), podiums=("podium", "sum"), poles=("pole", "sum"),
        front_rows=("front_row", "sum"), top10s=("top10", "sum"), positions_gained=("gained", "mean"),
        dnfs=("dnf", "sum"), dnf_driver=("dnf_d", "sum"), dnf_mech=("dnf_m", "sum"), dnf_other=("dnf_o", "sum"),
        exp_quali=("exp_quali_c", "mean"), d_quali=("d_quali", "mean"), exp_finish=("exp_finish_c", "mean"),
        d_finish=("d_finish", "mean"), exp_points=("exp_points_c", "sum"), d_points=("d_points", "sum"),
        d_points_per_race=("d_points", "mean"), exp_podiums=("exp_podiums_c", "sum"), d_podiums=("d_podium", "sum"),
        exp_wins=("exp_wins_c", "sum"), d_wins=("d_win", "sum"), exp_poles=("exp_poles_c", "sum"),
        d_poles=("d_pole", "sum"), quali_h2h_won=("quali_ahead", "sum"), quali_h2h_total=("quali_ahead", "count"),
        race_h2h_won=("race_ahead", "sum"), race_h2h_total=("race_ahead", "count"),
        tm_quali_gap_pct=("tm_quali_gap_pct", "median"), team_id=("team_id", lambda t: t.value_counts().index[0]),
        number=("number", lambda n: n.value_counts().index[0]),
    ).reset_index()
    starts = s["starts"].replace(0, np.nan)
    s["points_per_race"] = s["points"] / starts
    for count, rate_col in (("wins", "win_rate"), ("podiums", "podium_rate"), ("poles", "pole_rate"),
                            ("front_rows", "front_row_rate"), ("top10s", "top10_rate")):
        s[rate_col] = s[count] / starts
    s["c_quali"], s["c_results"] = s["d_quali"], s["d_points_per_race"]
    s["c_teammate"] = -s["tm_quali_gap_pct"]  # positive = faster than teammate
    s["rating"] = rate(s)
    s["low_confidence"] = s["starts"] < MIN_STARTS
    s["season"] = season
    s = s.merge(drivers[["driver_id", "code", "full_name"]], on="driver_id", how="left")
    team_info = teams.loc[teams["season"] == season, ["team_id", "name", "colour"]].rename(columns={"name": "team_name"})
    return s.merge(team_info, on="team_id", how="left").sort_values("points", ascending=False)


def teammate_pairs(d, season):
    """Head-to-head per driver pair that shared a car (both directions)."""
    p = d.dropna(subset=["teammate_id"]).groupby(["team_id", "driver_id", "teammate_id"], as_index=False).agg(
        races=("race_id", "size"), quali_won=("quali_ahead", "sum"), quali_total=("quali_ahead", "count"),
        race_won=("race_ahead", "sum"), race_total=("race_ahead", "count"),
        quali_gap_pct=("tm_quali_gap_pct", "median"))
    p["season"] = season
    return p


DERIVED = (db.car_pace, db.expectations, db.driver_race, db.driver_season, db.teammates)


def run(engine):
    entries, quali, teams, drivers = load(engine)
    dp = driver_pace(entries, quali)
    cp = car_pace(dp)
    base = build_base(dp, cp)
    db.metadata.drop_all(engine, tables=DERIVED)
    db.metadata.create_all(engine, tables=DERIVED)
    with engine.begin() as conn:
        db.replace_rows(conn, db.car_pace, cp)
    for season in map(int, sorted(entries["season"].unique())):  # numpy ints bind to SQLite as blobs
        exp = fit_expectations(base, season)
        d = driver_races(base, exp, season)
        tables = {db.expectations: exp, db.driver_race: d, db.driver_season: driver_seasons(d, teams, drivers, season),
                  db.teammates: teammate_pairs(d, season)}
        with engine.begin() as conn:
            for table, df in tables.items():
                db.replace_rows(conn, table, df, table.c.season == season)
        log.info("%s: %d driver-races rated, curve fitted on %s", season, len(d),
                 exp["fit_seasons"].iloc[0] if len(exp) else "nothing")


def main():
    ap = argparse.ArgumentParser(description="Rebuild derived tables in data/f1.db")
    ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s", datefmt="%H:%M:%S")
    run(db.get_engine())


if __name__ == "__main__":
    main()
