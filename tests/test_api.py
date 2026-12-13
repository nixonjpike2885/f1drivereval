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


def test_team_history(tmp_path, monkeypatch):
    engine = db.get_engine(tmp_path / "test.db")
    with engine.begin() as conn:
        db.replace_rows(conn, db.teams, pd.DataFrame([
            {"team_id": "rb", "season": 2025, "name": "Racing Bulls", "colour": "#111111"},
            {"team_id": "rb", "season": 2026, "name": "RB F1 Team", "colour": "#222222"},
            {"team_id": "aaa", "season": 2026, "name": "Alpha", "colour": "#333333"}]))
        db.replace_rows(conn, db.car_pace, pd.concat([
            row(db.car_pace, race_id=202601, team_id="rb", season=2026, pace_rank=2),
            row(db.car_pace, race_id=202602, team_id="rb", season=2026, pace_rank=4),
            row(db.car_pace, race_id=202601, team_id="aaa", season=2026, pace_rank=1),
            row(db.car_pace, race_id=202602, team_id="aaa", season=2026, pace_rank=5)]))
        db.replace_rows(conn, db.driver_season, pd.concat([
            row(db.driver_season, season=2026, driver_id="law", team_id="rb", starts=2),
            row(db.driver_season, season=2026, driver_id="xyz", team_id="aaa", starts=2)]))
    monkeypatch.setattr(api, "engine", engine)
    client = TestClient(api.app)
    assert [(t["team_id"], t["name"], t["first"]) for t in client.get("/api/teams").json()] == [
        ("aaa", "Alpha", 2026), ("rb", "RB F1 Team", 2025)]
    t = client.get("/api/teams/rb").json()
    assert (t["name"], t["first"], t["last"]) == ("RB F1 Team", 2025, 2026)
    assert [(s["season"], s["avg_pace_rank"], s["field"]) for s in t["seasons"]] == [(2025, None, None), (2026, 3.0, 5)]
    assert [d["driver_id"] for d in t["drivers"]] == ["law"]
