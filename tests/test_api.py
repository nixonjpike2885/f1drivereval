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
