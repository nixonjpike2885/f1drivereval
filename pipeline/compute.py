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
MIN_STARTS = 5  # fewer: low confidence, and left out when setting the season's rating scale. Same in web/src/rating.ts
RATING_FLOOR = 60  # the season's lowest-rated regular; the best is 100 (game-style scale). Keep in sync with web/src/rating.ts
SESSIONS = ["q1", "q2", "q3"]
RACE_FUEL_Q3_UNTIL = 2009  # refuelling was banned from 2010, so Q3 has been low-fuel since
SKILL_SMOOTH = 10  # how firmly a driver's pace is tied to their previous season's (per square root of years apart)
SKILL_PRIOR = 0.3  # pull towards an average driver: sets the scale's zero and keeps rarely-seen drivers near average
POOLED_RANK = 6  # pace ranks from here down share one points / podium / win / pole curve
ADV_GRID = np.round(np.arange(-3, 3.001, 0.1), 1)  # rival car advantages (%) the stored curves are shown at


def load(engine):
    q = lambda sql: pd.read_sql(sql, engine)  # noqa: E731
    races = q("SELECT race_id, season, round, name FROM races")
    entries = q("SELECT * FROM entries").merge(races, on="race_id")
    for col in ("started", "classified"):
        entries[col] = entries[col].astype(bool)
    return entries, q("SELECT * FROM quali_laps"), q("SELECT * FROM teams"), q("SELECT * FROM drivers")


def driver_pace(entries, quali):
    """Entries plus each driver's Q1/Q2/Q3 laps. Q3 ran on race fuel until 2009, so it shows fuel loads, not pace: dropped."""
    df = entries.merge(quali, how="left", on=["race_id", "driver_id"])
    df.loc[df["season"] <= RACE_FUEL_Q3_UNTIL, "q3"] = np.nan
    return df


def driver_skill(dp):
    """Each driver-season's qualifying pace against an average driver, in % (negative = faster), from teammate gaps.

    Teammates share a car, so their gap is all driver, and drivers moving teams link every pairing into one scale:
    if Albon matches his Williams teammates, his gap to Verstappen says Verstappen is fast, not that Albon is slow.
    Least squares over each pairing's median gap per season (weighted by races), with every driver's pace tied to
    their previous season's. A season's values are fitted without that season's own gaps, so no driver's season sets
    their own car's pace; a driver seen in one season only stays average.
    """
    t = add_teammates(dp)
    g = (t[t["driver_id"] < t["teammate_id"]].groupby(["season", "driver_id", "teammate_id"], as_index=False)
         .agg(gap=("tm_quali_gap_pct", "median"), n=("tm_quali_gap_pct", "count")))
    g = g[(g["n"] > 0) & (g["gap"].abs() < 3)]  # a median gap past 3% is a freak (a wet lap, a crash), not pace
    mates = g[["season", "teammate_id"]].set_axis(["season", "driver_id"], axis=1)
    ds = pd.concat([g[["season", "driver_id"]], mates]).drop_duplicates().sort_values(["driver_id", "season"])
    col = pd.Series(np.arange(len(ds)), index=pd.MultiIndex.from_frame(ds))
    me = col.reindex(pd.MultiIndex.from_frame(g[["season", "driver_id"]])).to_numpy()
    mate = col.reindex(pd.MultiIndex.from_frame(mates)).to_numpy()
    nxt = np.flatnonzero(ds["driver_id"].eq(ds["driver_id"].shift()).to_numpy())  # a driver's next season raced
    years = ds["season"].to_numpy()[nxt] - ds["season"].to_numpy()[nxt - 1]
    k, n_obs, n_link = len(ds), len(g), len(nxt)
    m, w, link = np.zeros((n_obs + n_link + k, k)), np.sqrt(g["n"].clip(upper=25).to_numpy()), SKILL_SMOOTH / np.sqrt(years)
    m[np.arange(n_obs), me] = w
    m[np.arange(n_obs), mate] = -w
    m[n_obs + np.arange(n_link), nxt] = link
    m[n_obs + np.arange(n_link), nxt - 1] = -link
    m[n_obs + n_link + np.arange(k), np.arange(k)] = SKILL_PRIOR
    y = np.concatenate([w * g["gap"].to_numpy(), np.zeros(n_link + k)])
    out = pd.Series(np.nan, index=col.index, name="skill")
    for season in ds["season"].unique():
        keep = np.concatenate([g["season"].to_numpy() != season, np.ones(n_link + k, bool)])
        here = (ds["season"] == season).to_numpy()
        out.iloc[np.flatnonzero(here)] = np.linalg.lstsq(m[keep], y[keep], rcond=None)[0][here]
    return out


def car_pace(dp, skill=None):
    """Team pace per race as a % gap to the fastest car, as an average driver would have driven it (spec step 1).

    A team's lap in a session is its faster driver's, corrected by that driver's pace (driver_skill): an average
    driver in Verstappen's car would have been slower than him. (Not the better of both corrected laps: a teammate
    beating their usual level would then set the car's pace and count against the other driver.)
    """
    s = 0 if skill is None else skill.reindex(pd.MultiIndex.from_frame(dp[["season", "driver_id"]])).fillna(0).to_numpy()
    t = dp[["race_id", "team_id"]].drop_duplicates()
    for q in SESSIONS:
        faster = dp[dp[q].notna()].assign(lap=dp[q] * (1 - s / 100)).sort_values(q).drop_duplicates(["race_id", "team_id"])
        t = t.merge(faster[["race_id", "team_id", "lap"]].rename(columns={"lap": q}), on=["race_id", "team_id"], how="left")
    gaps = [chain_gaps(times) for _, times in t.groupby("race_id")[SESSIONS]]  # apply() turns one race into columns
    t["quali_gap_pct"] = pd.concat(gaps) if gaps else np.nan
    t["pace_rank"] = t.groupby("race_id")["quali_gap_pct"].rank(method="first").astype("Int64")
    t["season"] = t["race_id"] // 100
    return t.drop(columns=SESSIONS)


def chain_gaps(times):
    """Gaps for one race, comparing teams only in a session both ran, so the track and weather are the same.

    Teams in the last session are timed against each other there. A team knocked out earlier is timed against the
    slowest team that went through, in the session both ran, on top of that team's own gap. On uncorrected laps that
    keeps knockout order.
    """
    ran = times.notna()
    last = ran.iloc[:, ::-1].idxmax(axis=1).where(ran.any(axis=1))  # each team's last session with a lap
    held = [s for s in SESSIONS if ran[s].any()]
    gap = pd.Series(np.nan, index=times.index)
    for i in reversed(range(len(held))):
        s, here = held[i], last == held[i]
        went_on = last.isin(held[i + 1:]) & ran[s]
        ref = gap[went_on].idxmax() if went_on.any() else times.loc[here, s].idxmin()  # in the last session: the fastest
        base = gap[ref] if went_on.any() else (gap.max() if gap.notna().any() else 0.0)
        gap[here] = base + 100 * (times.loc[here, s] - times.at[ref, s]) / times.at[ref, s]
    return gap - gap.min()


def build_base(dp, cp):
    """Every driver-race of every season with its car's pace and the outcomes the expectations are fitted on."""
    d = dp.merge(cp[["race_id", "team_id", "pace_rank", "quali_gap_pct"]], on=["race_id", "team_id"], how="left")
    d["counted"] = d["started"] & (d["dnf_cause"] != "mechanical")
    d["podium"] = d["classified"] & (d["finish_pos"] <= 3)
    d["win"] = d["classified"] & (d["finish_pos"] == 1)
    d["pole"] = d["quali_pos"] == 1
    return d


def rivals(base):
    """Every ordered pair of drivers in rated cars at the same race; adv = how much faster the rival's car was, in %."""
    cols = ["race_id", "season", "driver_id", "quali_gap_pct", "quali_pos", "finish_pos", "classified", "started", "counted"]
    r = base.loc[base["quali_gap_pct"].notna(), cols]
    p = r.merge(r.drop(columns="season"), on="race_id", suffixes=("", "_r"))
    p = p[p["driver_id"] != p["driver_id_r"]].reset_index(drop=True)
    p["adv"] = p["quali_gap_pct"] - p["quali_gap_pct_r"]
    p["in_quali"], p["in_race"] = p["quali_pos_r"].notna(), p["started_r"]
    p["ahead_q"] = (p["quali_pos_r"] < p["quali_pos"]).astype(float).where(p["quali_pos"].notna() & p["in_quali"])
    # the finish curve is for a driver who was classified without a breakdown: what the expected finish position means
    p["ahead_f"] = (p["classified_r"] & (p["finish_pos_r"] < p["finish_pos"])).astype(float).where(
        p["counted"] & p["classified"] & p["in_race"])
    return p


def isotonic(x, y, increasing):
    keep = y.notna().to_numpy()
    iso = IsotonicRegression(increasing=increasing, out_of_bounds="clip")
    return iso.fit(x.to_numpy(dtype=float)[keep], y.to_numpy(dtype=float)[keep])


def fit_expectations(base, pairs, season):
    """Expected outcomes for each driver-race of `season`, fitted on every other season (spec step 2).

    1. Rival curves: how often a rival qualified, or finished, ahead, by how much faster their car was.
    2. Summed over that race's field, they give how many drivers to expect ahead: expected position is that plus one.
    3. Points, podiums, wins and poles: per pace rank (6th and slower pooled), what drivers scored by that number.
       Ranking first keeps each rank right on average (a sum over the field alone underrates the fastest car);
       the number then sets a clear-fastest car above a narrowly-fastest one.
    Returns (expected values per driver-race of `season`, the rival curves to store).
    """
    fit = set(base["season"]) - {season} or {season}  # only one season ingested: fit on itself (fit_seasons shows it)
    train = pairs["season"].isin(fit)
    q_curve = isotonic(pairs.loc[train, "adv"], pairs.loc[train, "ahead_q"], True)
    f_curve = isotonic(pairs.loc[train, "adv"], pairs.loc[train, "ahead_f"], True)
    used = pairs[pairs["season"].isin(fit | {season})]
    ahead = used[["race_id", "driver_id"]].assign(
        ahead_q=q_curve.predict(used["adv"]) * used["in_quali"], ahead_f=f_curve.predict(used["adv"]) * used["in_race"],
    ).groupby(["race_id", "driver_id"], as_index=False).sum()
    d = base.merge(ahead, on=["race_id", "driver_id"])
    fitted, target = d[d["season"].isin(fit)], d[d["season"] == season]

    def by_ahead(rows, col, y):
        out = pd.Series(np.nan, index=target.index)
        for rank, there in target.groupby(target["pace_rank"].clip(upper=POOLED_RANK)).groups.items():
            same = rows[rows["pace_rank"].clip(upper=POOLED_RANK) == rank]
            out[there] = isotonic(same[col], same[y].astype(float), False).predict(target.loc[there, col])
        return out

    counted, qualified = fitted[fitted["counted"]], fitted[fitted["quali_pos"].notna()]
    exp = pd.DataFrame({
        "race_id": target["race_id"], "driver_id": target["driver_id"],
        "exp_quali_pos": 1 + target["ahead_q"], "exp_finish_pos": 1 + target["ahead_f"],
        "exp_points": by_ahead(counted, "ahead_f", "points_std"),
        "p_podium": by_ahead(counted, "ahead_f", "podium"),
        "p_win": by_ahead(counted, "ahead_f", "win"),
        "p_pole": by_ahead(qualified, "ahead_q", "pole"),
    })
    curves = pd.DataFrame({"season": season, "adv_pct": ADV_GRID, "p_quali_ahead": q_curve.predict(ADV_GRID),
                           "p_finish_ahead": f_curve.predict(ADV_GRID), "fit_seasons": ",".join(map(str, sorted(fit)))})
    return exp, curves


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
    d = base[base["season"] == season].merge(exp, on=["race_id", "driver_id"], how="left")
    d["d_quali"] = d["exp_quali_pos"] - d["quali_pos"]
    d["d_finish"] = (d["exp_finish_pos"] - d["finish_pos"]).where(d["counted"])
    d["d_points"] = (d["points_std"] - d["exp_points"]).where(d["counted"])
    d["race_name"] = d["name"]
    return add_teammates(d)


def rate(comps: pd.DataFrame, weights=RATING_WEIGHTS) -> pd.Series:
    """Weighted sum of z-scores, rescaled so the season's regulars span RATING_FLOOR-100. Missing component = average.

    Regulars (MIN_STARTS or more starts; early in a season, everyone with the most starts so far) set the mean, spread
    and scale, so a stand-in's one bad weekend can't set the floor. Stand-ins can land outside RATING_FLOOR-100.
    """
    regular = comps["starts"] >= min(MIN_STARTS, comps["starts"].max())
    c = comps[list(weights)]
    ref = c[regular]
    z = ((c - ref.mean()) / ref.std(ddof=0).replace(0, np.nan)).fillna(0)
    score = sum(w * z[k] for k, w in weights.items())
    lo, hi = score[regular].min(), score[regular].max()
    return RATING_FLOOR + (100 - RATING_FLOOR) * (score - lo) / (hi - lo) if hi > lo else score * 0 + (RATING_FLOOR + 100) / 2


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
    cp = car_pace(dp, driver_skill(dp))
    base = build_base(dp, cp)
    pairs = rivals(base)
    db.metadata.drop_all(engine, tables=DERIVED)
    db.metadata.create_all(engine, tables=DERIVED)
    with engine.begin() as conn:
        db.replace_rows(conn, db.car_pace, cp)
    for season in map(int, sorted(entries["season"].unique())):  # numpy ints bind to SQLite as blobs
        exp, curves = fit_expectations(base, pairs, season)
        d = driver_races(base, exp, season)
        tables = {db.expectations: curves, db.driver_race: d, db.driver_season: driver_seasons(d, teams, drivers, season),
                  db.teammates: teammate_pairs(d, season)}
        with engine.begin() as conn:
            for table, df in tables.items():
                db.replace_rows(conn, table, df, table.c.season == season)
        log.info("%s: %d driver-races rated, curves fitted on %s", season, len(d), curves["fit_seasons"].iloc[0])


def main():
    ap = argparse.ArgumentParser(description="Rebuild derived tables in data/f1.db")
    ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s", datefmt="%H:%M:%S")
    run(db.get_engine())


if __name__ == "__main__":
    main()
