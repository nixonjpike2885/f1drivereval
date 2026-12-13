import pandas as pd
from fastapi.testclient import TestClient

import api.main as api
from pipeline import db


def row(table, **values):
    return pd.DataFrame([{c.name: None for c in table.columns} | values])


def test_api(tmp_path, monkeypatch):
    engine = db.get_engine(tmp_path / "test.db")
    with engine.begin() as conn:
        db.replace_rows(conn, db.driver_season, pd.concat([
            row(db.driver_season, season=2026, driver_id="ver", points=300.0, rating=90.0),
            row(db.driver_season, season=2025, driver_id="nor", points=400.0, rating=80.0)]))
    monkeypatch.setattr(api, "engine", engine)
    client = TestClient(api.app)
    assert client.get("/api/seasons").json() == [2026, 2025]
    got = client.get("/api/compare?d=ver:2026&d=NOR:2025").json()
    assert [r["driver_id"] for r in got] == ["ver", "nor"] and got[0]["rating"] == 90
    assert client.get("/api/compare?d=ver:2026").status_code == 422  # needs 2 or 3
    assert client.get("/api/compare?d=ver&d=nor:2025").status_code == 422
    assert client.get("/api/drivers/ham?season=2026").status_code == 404
    assert [r["season"] for r in client.get("/api/drivers/VER/seasons").json()] == [2026]
    assert [r["driver_id"] for r in client.get("/api/driver-seasons").json()] == ["nor", "ver"]
    assert client.get("/api/teams/ferrari").status_code == 404


def test_team_history_joins_renamed_teams_and_mid_season_switches(tmp_path, monkeypatch):
    engine = db.get_engine(tmp_path / "test.db")
    with engine.begin() as conn:
        db.replace_rows(conn, db.teams, pd.DataFrame([
            {"team_id": "toro_rosso", "season": 2019, "name": "Toro Rosso", "colour": "#111111"},
            {"team_id": "rb", "season": 2026, "name": "RB F1 Team", "colour": "#222222"},
            {"team_id": "red_bull", "season": 2019, "name": "Red Bull", "colour": "#333333"}]))
        db.replace_rows(conn, db.car_pace, pd.concat([
            row(db.car_pace, race_id=201901, team_id="toro_rosso", season=2019, pace_rank=2),
            row(db.car_pace, race_id=201902, team_id="toro_rosso", season=2019, pace_rank=4),
            row(db.car_pace, race_id=201901, team_id="red_bull", season=2019, pace_rank=1),
            row(db.car_pace, race_id=201902, team_id="red_bull", season=2019, pace_rank=5)]))
        # Albon: race 1 for Toro Rosso (P3), race 2 for Red Bull; his season row names Red Bull
        db.replace_rows(conn, db.driver_race, pd.concat([
            row(db.driver_race, race_id=201901, season=2019, driver_id="alb", team_id="toro_rosso", started=True,
                finish_pos=3, pole=False, d_points=5.0),
            row(db.driver_race, race_id=201902, season=2019, driver_id="alb", team_id="red_bull", started=True,
                finish_pos=1, pole=True, d_points=2.0)]))
        db.replace_rows(conn, db.driver_season, row(db.driver_season, season=2019, driver_id="alb", team_id="red_bull",
                                                    starts=2, wins=1, rating=80.0))
    monkeypatch.setattr(api, "engine", engine)
    client = TestClient(api.app)
    assert [(t["team_id"], t["name"], t["first"]) for t in client.get("/api/teams").json()] == [
        ("rb", "RB F1 Team", 2019), ("red_bull", "Red Bull", 2019)]
    t = client.get("/api/teams/toro_rosso").json()  # an old id finds the whole outfit
    assert (t["team_id"], t["name"], t["first"], t["last"]) == ("rb", "RB F1 Team", 2019, 2026)
    assert [(s["season"], s["name"], s["avg_pace_rank"], s["field"]) for s in t["seasons"]] == [
        (2019, "Toro Rosso", 3.0, 5), (2026, "RB F1 Team", None, None)]
    [alb] = t["drivers"]
    assert (alb["starts"], alb["wins"], alb["thirds"], alb["poles"], alb["d_points"], alb["rating"], alb["team_name"]) == (
        1, 0, 1, 0, 5.0, 80.0, "Toro Rosso")
    assert [d["starts"] for d in client.get("/api/teams/red_bull").json()["drivers"]] == [1]
    assert client.get("/api/teams/nobody").status_code == 404
