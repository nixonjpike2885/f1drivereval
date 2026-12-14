"""SQLite schema shared by the pipeline (writes) and the API (reads).

Raw tables are filled by `pipeline.ingest`; derived tables are rebuilt by `pipeline.compute`.
race_id is season * 100 + round, driver_id is the lower-case 3-letter code (ver, nor, ...).
"""
from pathlib import Path

from sqlalchemy import Boolean, Column, Float, Integer, MetaData, String, Table, create_engine

ROOT = Path(__file__).resolve().parent.parent
DB_PATH = ROOT / "data" / "f1.db"
metadata = MetaData()


def _cols(type_, names):
    return [Column(n, type_) for n in names.split()]


def _key(*cols):
    return [Column(n, t, primary_key=True) for n, t in cols]


RACE, DRIVER, SEASON = ("race_id", Integer), ("driver_id", String), ("season", Integer)

# --- raw ---
drivers = Table("drivers", metadata, *_key(DRIVER), *_cols(String, "code full_name nationality"))
teams = Table("teams", metadata, *_key(("team_id", String), SEASON), *_cols(String, "name colour"))
races = Table(
    "races", metadata, *_key(RACE), *_cols(Integer, "season round"), *_cols(String, "name circuit date"),
    Column("is_sprint_weekend", Boolean),
)
entries = Table(
    "entries", metadata, *_key(RACE, DRIVER),
    *_cols(String, "team_id status dnf_cause"),  # dnf_cause: driver / mechanical / other / none
    *_cols(Integer, "number quali_pos grid finish_pos sprint_pos"),  # number: car number that race
    *_cols(Float, "points points_std sprint_points"),  # points_std: current points system, for fair comparison
    *_cols(Boolean, "classified started"),
)
quali_laps = Table("quali_laps", metadata, *_key(RACE, DRIVER), *_cols(Float, "q1 q2 q3"))

# --- derived ---
car_pace = Table(
    "car_pace", metadata, *_key(RACE, ("team_id", String)), Column("season", Integer),
    Column("quali_gap_pct", Float), Column("pace_rank", Integer),
)
expectations = Table(  # rival curves per rated season, fitted with that season left out (see compute.fit_expectations)
    "expectations", metadata, *_key(SEASON, ("adv_pct", Float)),  # adv_pct: how much faster the rival's car was
    *_cols(Float, "p_quali_ahead p_finish_ahead"), Column("fit_seasons", String),
)
driver_race = Table(
    "driver_race", metadata, *_key(RACE, DRIVER),
    *_cols(Integer, "season round pace_rank quali_pos grid finish_pos"),
    *_cols(String, "race_name team_id teammate_id status dnf_cause"),
    *_cols(Boolean, "started classified counted quali_ahead race_ahead podium win pole"),
    *_cols(Float, "points points_std exp_quali_pos d_quali exp_finish_pos d_finish exp_points d_points "
                  "p_podium p_win p_pole tm_quali_gap_pct"),
)
driver_season = Table(
    "driver_season", metadata, *_key(SEASON, DRIVER),
    *_cols(String, "code full_name team_id team_name colour"),
    *_cols(Integer, "number races starts wins seconds thirds podiums poles front_rows top10s dnfs dnf_driver dnf_mech dnf_other "
                    "quali_h2h_won quali_h2h_total race_h2h_won race_h2h_total"),
    *_cols(Float, "avg_quali avg_grid avg_finish points points_per_race points_std win_rate podium_rate pole_rate "
                  "front_row_rate top10_rate positions_gained exp_quali d_quali exp_finish d_finish exp_points d_points "
                  "d_points_per_race exp_podiums d_podiums exp_wins d_wins exp_poles d_poles tm_quali_gap_pct "
                  "c_quali c_results c_teammate rating"),
    Column("low_confidence", Boolean),
)
teammates = Table(
    "teammates", metadata, *_key(SEASON, ("team_id", String), DRIVER, ("teammate_id", String)),
    *_cols(Integer, "races quali_won quali_total race_won race_total"), Column("quali_gap_pct", Float),
)


def get_engine(path=DB_PATH):
    path.parent.mkdir(parents=True, exist_ok=True)
    engine = create_engine(f"sqlite:///{path}")
    metadata.create_all(engine)
    return engine


def replace_rows(conn, table, df, where=None):
    """Delete the rows matching `where` (all rows if None), then insert df: re-runs replace, never duplicate."""
    stmt = table.delete()
    conn.execute(stmt if where is None else stmt.where(where))
    if len(df):
        df[[c.name for c in table.columns]].to_sql(table.name, conn, if_exists="append", index=False)
