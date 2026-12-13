import numpy as np
import pandas as pd
import pytest

from sqlalchemy import text

from pipeline import db
from pipeline.compute import (add_teammates, build_base, car_pace, driver_pace, driver_races, driver_seasons,
                              fit_expectations, rate, run, teammate_pairs)

POINTS = [25, 18, 15, 12]


def season(year, order=("f1", "f2", "s1", "s2"), races=4):
    """Two teams of two. Team 'fast' is quicker in qualifying; finishing order follows `order`."""
    entries, quali = [], []
    for rnd in range(1, races + 1):
        rid = year * 100 + rnd
        for pos, d in enumerate(order, 1):
            team = "fast" if d.startswith("f") else "slow"
            entries.append(dict(race_id=rid, season=year, round=rnd, name=f"GP {rnd}", driver_id=d,
                                number=order.index(d) + 1, team_id=team, quali_pos=pos, grid=pos, finish_pos=pos, status="Finished",
                                points=POINTS[pos - 1], points_std=POINTS[pos - 1], classified=True, started=True,
                                dnf_cause="none"))
            q = (80.0 if team == "fast" else 81.0) + (0.1 if d.endswith("2") else 0)
            quali.append(dict(race_id=rid, driver_id=d, q1=q + 1, q2=q + 0.5, q3=q))
    return pd.DataFrame(entries), pd.DataFrame(quali)


def base_for(*seasons):
    entries, quali = (pd.concat(parts, ignore_index=True) for parts in zip(*seasons))
    dp = driver_pace(entries, quali)
    return build_base(dp, car_pace(dp))


def test_car_pace_uses_faster_driver():
    dp = pd.DataFrame({"race_id": [1] * 4, "team_id": ["a", "a", "b", "b"], "q": [80.0, 81.0, 80.8, 80.4]})
    cp = car_pace(dp).set_index("team_id")
    assert cp.loc["a", "quali_gap_pct"] == 0 and cp.loc["b", "quali_gap_pct"] == pytest.approx(0.5)
    assert list(cp["pace_rank"]) == [1, 2]


def test_expectations_leave_rated_season_out():
    base = base_for(season(2025), season(2026, order=("s1", "s2", "f1", "f2")))
    exp = fit_expectations(base, 2026).set_index("pace_rank")
    assert exp["fit_seasons"].iloc[0] == "2025"
    assert exp.loc[1, "exp_points"] == pytest.approx((25 + 18) / 2)  # from 2025 only
    assert exp.loc[2, "exp_points"] == pytest.approx((15 + 12) / 2)
    assert exp.loc[1, "exp_quali_pos"] == pytest.approx(1.5) and exp.loc[1, "p_win"] == pytest.approx(0.5)
    # the curve is monotone: a slower car never expects more
    assert exp["exp_points"].is_monotonic_decreasing and exp["exp_finish_pos"].is_monotonic_increasing


def test_deltas_are_positive_when_driver_beats_car():
    base = base_for(season(2025), season(2026, order=("s1", "s2", "f1", "f2")))
    d = driver_races(base, fit_expectations(base, 2026), 2026).set_index(["race_id", "driver_id"])
    assert d.loc[(202601, "s1"), "d_points"] == pytest.approx(25 - 13.5)
    assert d.loc[(202601, "f2"), "d_points"] == pytest.approx(12 - 21.5)
    assert d.loc[(202601, "f2"), "d_finish"] == pytest.approx(1.5 - 4)


def test_teammates_skip_mechanical_dnfs_and_use_last_shared_session():
    base = base_for(season(2026)).astype({"finish_pos": float})
    dnf = (base["race_id"] == 202601) & (base["driver_id"] == "f2")
    base.loc[dnf, ["classified", "finish_pos", "dnf_cause", "q3"]] = [False, np.nan, "mechanical", np.nan]
    d = add_teammates(base).set_index(["race_id", "driver_id"])
    assert np.isnan(d.loc[(202601, "f1"), "race_ahead"])  # teammate's engine failed: no race H2H
    assert d.loc[(202602, "f1"), "race_ahead"] == 1
    # f2 missed Q3 in round 1, so the gap uses Q2: (80.5 - 80.6) / 80.5
    assert d.loc[(202601, "f1"), "tm_quali_gap_pct"] == pytest.approx(100 * (80.5 - 80.6) / 80.5)
    pairs = teammate_pairs(d.reset_index(), 2026).set_index(["driver_id", "teammate_id"])
    assert pairs.loc[("f1", "f2"), ["race_won", "race_total", "quali_won", "quali_total"]].tolist() == [3, 3, 4, 4]


def test_driver_seasons_and_rating():
    base = base_for(season(2025), season(2026, order=("s1", "s2", "f1", "f2")))
    d = driver_races(base, fit_expectations(base, 2026), 2026)
    teams = pd.DataFrame({"team_id": ["fast", "slow"], "season": 2026, "name": ["Fast", "Slow"], "colour": "#000"})
    drivers = pd.DataFrame({"driver_id": ["f1", "f2", "s1", "s2"], "code": ["F1", "F2", "S1", "S2"], "full_name": "x"})
    s = driver_seasons(d, teams, drivers, 2026).set_index("driver_id")
    assert s.loc["s1", "points"] == 100 and s.loc["s1", "wins"] == 4 and s.loc["s1", "win_rate"] == 1
    assert s.loc["s1", "d_points"] == pytest.approx(4 * (25 - 13.5))
    assert s.loc["s1", "quali_h2h_won"] == 4 and bool(s.loc["s1", "low_confidence"])  # 4 starts < 5
    assert s.loc["s1", "number"] == 1
    assert s.loc["s2", ["wins", "seconds", "thirds"]].tolist() == [0, 4, 0]
    assert s["rating"].max() == 100 and s["rating"].min() == 60 and s["rating"].idxmax() == "s1"


def test_run_rebuilds_derived_tables_with_an_old_schema(tmp_path):
    engine = db.get_engine(tmp_path / "f1.db")
    with engine.begin() as conn:  # a driver_season table from before a column was added
        conn.execute(text("DROP TABLE driver_season"))
        conn.execute(text("CREATE TABLE driver_season (season INTEGER, driver_id TEXT, rating FLOAT)"))
    entries, quali = (pd.concat(p, ignore_index=True) for p in zip(season(2025), season(2026)))
    raw = {db.entries: entries, db.quali_laps: quali, db.races: entries.drop_duplicates("race_id"),
           db.teams: pd.DataFrame({"team_id": ["fast", "slow"], "season": 2026, "name": "x", "colour": "#000000"}),
           db.drivers: pd.DataFrame({"driver_id": ["f1", "f2", "s1", "s2"], "code": "X", "full_name": "x"})}
    with engine.begin() as conn:
        for table, df in raw.items():
            df.reindex(columns=[c.name for c in table.columns]).to_sql(table.name, conn, if_exists="append", index=False)
    run(engine)
    got = pd.read_sql("SELECT season, driver_id, seconds FROM driver_season", engine)
    assert len(got) == 8 and set(got["season"]) == {2025, 2026}


def test_rate_treats_missing_component_as_average():
    comps = pd.DataFrame({"c_quali": [1.0, 0.0, -1.0], "c_results": [1.0, 0.0, -1.0], "c_teammate": [np.nan] * 3})
    assert rate(comps).round(9).tolist() == [100, 80, 60]
