import numpy as np
import pandas as pd
import pytest

from sqlalchemy import text

from pipeline import db
from pipeline.compute import (add_teammates, build_base, car_pace, driver_pace, driver_races, driver_seasons,
                              driver_skill, fit_expectations, rate, rivals, run, teammate_pairs)

POINTS = [25, 18, 15, 12]


def season(year, order=("f1", "f2", "s1", "s2"), races=4, gap=1.0):
    """Two teams of two. Team 'fast' is quicker in qualifying by `gap` seconds; finishing order follows `order`."""
    entries, quali = [], []
    for rnd in range(1, races + 1):
        rid = year * 100 + rnd
        for pos, d in enumerate(order, 1):
            team = "fast" if d.startswith("f") else "slow"
            entries.append(dict(race_id=rid, season=year, round=rnd, name=f"GP {rnd}", driver_id=d,
                                number=order.index(d) + 1, team_id=team, quali_pos=pos, grid=pos, finish_pos=pos, status="Finished",
                                points=POINTS[pos - 1], points_std=POINTS[pos - 1], classified=True, started=True,
                                dnf_cause="none"))
            q = (80.0 if team == "fast" else 80.0 + gap) + (0.1 if d.endswith("2") else 0)
            quali.append(dict(race_id=rid, driver_id=d, q1=q + 1, q2=q + 0.5, q3=q))
    return pd.DataFrame(entries), pd.DataFrame(quali)


def base_for(*seasons):
    entries, quali = (pd.concat(parts, ignore_index=True) for parts in zip(*seasons))
    dp = driver_pace(entries, quali)
    return build_base(dp, car_pace(dp))


def expected(base, season):
    exp, curves = fit_expectations(base, rivals(base), season)
    return exp.merge(base[["race_id", "driver_id", "pace_rank"]]), curves


def laps(**teams):
    """One race; each team's faster driver's Q1/Q2/Q3 laps (None = knocked out before that session)."""
    return pd.DataFrame([dict(race_id=1, team_id=t, q1=q[0], q2=q[1], q3=q[2]) for t, q in teams.items()])


def test_car_pace_uses_faster_driver():
    dp = pd.DataFrame({"race_id": [1] * 4, "team_id": ["a", "a", "b", "b"], "q1": [80.0, 81.0, 80.8, 80.4],
                       "q2": np.nan, "q3": np.nan})
    cp = car_pace(dp).set_index("team_id")
    assert cp.loc["a", "quali_gap_pct"] == 0 and cp.loc["b", "quali_gap_pct"] == pytest.approx(0.5)
    assert list(cp["pace_rank"]) == [1, 2]


def test_car_pace_compares_teams_in_the_last_session_both_ran():
    cp = car_pace(laps(a=(81.0, 80.0, None), b=(81.2, 80.4, None), c=(81.6, None, None))).set_index("team_id")
    assert cp.loc["b", "quali_gap_pct"] == pytest.approx(0.5)  # a and b in Q2
    # c went out in Q1: timed against b there, plus b's gap; not against a's rubbered-in Q2 lap (which would be 2%)
    assert cp.loc["c", "quali_gap_pct"] == pytest.approx(0.5 + 100 * 0.4 / 81.2)


def test_car_pace_is_not_thrown_by_a_track_that_dries_out():
    cp = car_pace(laps(a=(90.0, 80.0, None), b=(90.5, 80.4, None), c=(91.0, None, None))).set_index("team_id")
    # c only ran in the wet Q1: timed against b there, not against a's dry Q2 lap (which would make it 13.75% slower)
    assert list(cp.sort_values("pace_rank").index) == ["a", "b", "c"]
    assert cp.loc["c", "quali_gap_pct"] == pytest.approx(0.5 + 100 * 0.5 / 90.5)


def quali_dp(laps):
    """Qualifying-only driver-races, five a season: {season: [(team, driver, Q1 lap), ...]}."""
    return pd.DataFrame([dict(race_id=yr * 100 + r, season=yr, team_id=team, driver_id=d, q1=lap, q2=np.nan, q3=np.nan,
                              quali_pos=i, finish_pos=i, classified=True, started=True, dnf_cause="none")
                         for yr, rows in laps.items() for r in range(1, 6) for i, (team, d, lap) in enumerate(rows, 1)])


def test_a_stars_gap_is_put_on_the_star_when_the_teammate_matches_others_elsewhere():
    dp = quali_dp({2022: [("y", "v", 80.0), ("y", "u", 80.0)], 2023: [("x", "s", 80.0), ("x", "v", 80.4)],
                   2024: [("x", "s", 80.0), ("x", "t", 80.4)], 2025: [("y", "t", 80.0), ("y", "u", 80.0)]})
    skill = driver_skill(dp)
    # 2024 comes from the other seasons only: s was 0.5% quicker than v, who matched u, whom t matched
    assert skill[(2024, "s")] - skill[(2024, "t")] == pytest.approx(-0.5, abs=0.05)
    assert skill[(2024, "t")] == pytest.approx(skill[(2025, "u")], abs=0.05)


def test_car_pace_corrects_the_faster_drivers_lap_by_their_pace():
    dp = pd.DataFrame({"race_id": 1, "season": 2024, "team_id": ["a", "a", "b"], "driver_id": ["star", "mate", "avg"],
                       "q1": [80.0, 80.2, 80.2], "q2": np.nan, "q3": np.nan})
    cp = car_pace(dp, pd.Series({(2024, "star"): -0.5, (2024, "mate"): 0.3})).set_index("team_id")
    # an average driver would have been 0.5% slower than the star in car a (80.4), so car b was quicker. The mate's
    # corrected lap (80.2 * 0.997) doesn't count: they beat their usual level, which says nothing about the car
    assert list(cp.sort_values("pace_rank").index) == ["b", "a"]
    assert cp.loc["a", "quali_gap_pct"] == pytest.approx(100 * (80.0 * 1.005 - 80.2) / 80.2)


def test_race_fuel_q3_is_left_out():
    entries = pd.DataFrame({"race_id": [200901, 201001], "driver_id": "x", "season": [2009, 2010]})
    quali = pd.DataFrame({"race_id": [200901, 201001], "driver_id": "x", "q1": 80.0, "q2": 79.0, "q3": 82.0})
    assert driver_pace(entries, quali)["q3"].isna().tolist() == [True, False]


def test_expectations_leave_rated_season_out():
    base = base_for(season(2025), season(2026, order=("s1", "s2", "f1", "f2")))
    exp, curves = expected(base, 2026)
    exp = exp.groupby("pace_rank").mean(numeric_only=True)
    assert curves["fit_seasons"].iloc[0] == "2025"
    assert exp.loc[1, "exp_points"] == pytest.approx((25 + 18) / 2)  # from 2025 only
    assert exp.loc[2, "exp_points"] == pytest.approx((15 + 12) / 2)
    assert exp.loc[1, "exp_quali_pos"] == pytest.approx(1.5) and exp.loc[1, "p_win"] == pytest.approx(0.5)
    # the rival curves are monotone: a faster rival car is never less likely to be ahead
    assert curves["p_quali_ahead"].is_monotonic_increasing and curves["p_finish_ahead"].is_monotonic_increasing


def test_a_clear_fastest_car_expects_more_than_a_narrowly_fastest_one():
    # seasons 2025 and 2027: fast car 1s clear, finishes 1-2; 2024 and 2026: 0.01s clear, the slow car splits it
    base = base_for(season(2024, ("f1", "s1", "f2", "s2"), gap=0.01), season(2025), season(2026, ("f1", "s1", "f2", "s2"), gap=0.01),
                    season(2027))
    clear, narrow = (expected(base, y)[0].query("pace_rank == 1")["exp_points"].mean() for y in (2027, 2026))
    assert clear == pytest.approx((25 + 18) / 2) and narrow == pytest.approx((25 + 15) / 2) and clear > narrow


def test_deltas_are_positive_when_driver_beats_car():
    base = base_for(season(2025), season(2026, order=("s1", "s2", "f1", "f2")))
    d = driver_races(base, expected(base, 2026)[0].drop(columns="pace_rank"), 2026).set_index(["race_id", "driver_id"])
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
    d = driver_races(base, expected(base, 2026)[0].drop(columns="pace_rank"), 2026)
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
    comps = pd.DataFrame({"c_quali": [1.0, 0.0, -1.0], "c_results": [1.0, 0.0, -1.0], "c_teammate": [np.nan] * 3,
                          "starts": 10})
    assert rate(comps).round(9).tolist() == [100, 80, 60]


def test_rate_scale_is_set_by_regulars():
    # same case as 'a stand-in does not set the scale' in web/src/rating.test.ts
    comps = pd.DataFrame({"c_quali": [1.0, 0.0, -1.0, -3.0], "c_results": [1.0, 0.0, -1.0, -3.0],
                          "c_teammate": [np.nan] * 4, "starts": [10, 10, 10, 1]})
    assert rate(comps).round(9).tolist() == [100, 80, 60, 20]
