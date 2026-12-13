from datetime import datetime, timedelta

import pandas as pd
import pytest

from pipeline import ingest
from pipeline.ingest import build_results, dnf_cause


def test_dnf_cause():
    assert dnf_cause("Finished", True, True) == "none"
    assert dnf_cause("Did not start", False, False) == "none"
    assert dnf_cause("Spun off", False, True) == "driver"
    for status in ("Engine", "Power Unit", "Hydraulics", "Wheel nut", "Water pressure"):
        assert dnf_cause(status, False, True) == "mechanical", status
    for status in ("Collision", "Accident", "Retired", "Disqualified", "Puncture"):
        assert dnf_cause(status, False, True) == "other", status


def person(code):
    return {"driverId": code + "_id", "code": code.upper(), "givenName": "A", "familyName": code, "nationality": "X"}


def result(code, position_text, status, grid, points, position=None):
    return {"Driver": person(code), "Constructor": {"constructorId": "mclaren", "name": "McLaren"}, "number": len(code),
            "positionText": position_text, "position": position, "status": status, "grid": grid, "points": points}


def test_build_results():
    race = {"round": 3, "raceName": "Test GP", "Circuit": {"circuitName": "Track"}, "date": datetime(2026, 4, 5),
            "Results": [result("nor", "1", "Finished", 0, 25.0, 1), result("pia", "R", "Engine", 1, 0.0, 2)]}
    quali = {3: {"QualifyingResults": [{"Driver": person("pia"), "position": 1, "Q1": timedelta(seconds=80.5)}]}}
    sprint = {3: {"SprintResults": [{"Driver": person("nor"), "positionText": "2", "position": 2, "points": 7.0}]}}
    rows = build_results(2026, {3: race}, quali, sprint)
    e = rows["entries"].set_index("driver_id")
    assert rows["races"].loc[0, "race_id"] == 202603 and bool(rows["races"].loc[0, "is_sprint_weekend"])
    assert e.loc["nor", "grid"] == 2  # pit-lane start counts as last of the 2 cars
    assert e.loc["nor", "points_std"] == 25 and e.loc["nor", "sprint_pos"] == 2 and e.loc["nor", "number"] == 3
    assert e.loc["pia", "dnf_cause"] == "mechanical" and pd.isna(e.loc["pia", "finish_pos"])
    assert e.loc["pia", "quali_pos"] == 1 and pd.isna(e.loc["nor", "quali_pos"])
    q = rows["quali_laps"].iloc[0]
    assert q["driver_id"] == "pia" and q["q1"] == 80.5 and pd.isna(q["q3"])


def test_build_results_refuses_two_drivers_on_one_id():
    a, b = result("nor", "1", "Finished", 1, 25.0, 1), result("nor", "2", "Finished", 2, 18.0, 2)
    b["Driver"] = {**b["Driver"], "driverId": "someone_else"}
    race = {"round": 1, "raceName": "GP", "Circuit": {"circuitName": "T"}, "date": datetime(2026, 4, 5), "Results": [a, b]}
    with pytest.raises(ValueError, match="both map to 'nor'"):
        build_results(2026, {1: race}, {}, {})


class Page(list):
    def __init__(self, races, total, nxt=None):
        super().__init__(races)
        self.total_results, self.nxt = total, nxt

    def get_next_result_page(self):
        return self.nxt


def test_jolpica_merges_a_race_split_across_pages(monkeypatch):
    page2 = Page([{"round": 1, "Results": ["c"]}, {"round": 2, "Results": ["d"]}], total=4)
    page1 = Page([{"round": 1, "Results": ["a", "b"]}], total=4, nxt=page2)
    monkeypatch.setattr(ingest.ergast, "get_race_results", lambda **_: page1, raising=False)
    races = ingest.jolpica("get_race_results", 2026)
    assert races[1]["Results"] == ["a", "b", "c"] and races[2]["Results"] == ["d"]
