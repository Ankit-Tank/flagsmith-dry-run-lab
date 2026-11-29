"""Regression tests for review fixes: cohort cap, CSV validation, anomaly attribution."""

from __future__ import annotations

import pytest
from app.analytics import _build_flag_sankey
from app.config import Settings
from app.main import create_app
from app.schemas import EvalRow, MultivariateFlagSummary, VariationSummary
from app.snapshots import SnapshotCache
from fastapi.testclient import TestClient


def _client(**overrides: object) -> TestClient:
    cfg = Settings(
        ALLOWED_ORIGINS=["http://localhost:3000"],
        RATE_LIMIT_PER_MINUTE=1000,
        **overrides,  # type: ignore[arg-type]
    )
    return TestClient(create_app(settings=cfg, snapshot_cache=SnapshotCache()))


def _sync(client: TestClient) -> str:
    return str(client.post("/sync", json={"mode": "sandbox"}).json()["snapshot_id"])


def test_health_exposes_max_cohort_size() -> None:
    assert _client(MAX_COHORT_SIZE=5000).get("/health").json()["max_cohort_size"] == 5000


def test_simulate_and_diff_reject_cohort_above_server_limit() -> None:
    client = _client(MAX_COHORT_SIZE=500)
    sid = _sync(client)
    body = {"snapshot_id": sid, "cohort": {"size": 1000, "seed": 1}}
    sim = client.post("/simulate", json=body)
    assert sim.status_code == 422
    assert sim.json()["error"]["code"] == "cohort_too_large"
    assert client.post("/diff", json={**body, "draft": {}}).status_code == 422
    ok = client.post("/simulate", json={"snapshot_id": sid, "cohort": {"size": 500}})
    assert ok.status_code == 200


@pytest.mark.parametrize(
    "csv_body",
    [
        "identifier,country\nu1,123\n",
        "identifier,account_age_days\nu1,-5\n",
        "identifier,account_age_days\nu1,abc\n",
        "identifier,account_age_days\nu1,3.5\n",
        "identifier,plan\nu1,true\n",
    ],
)
def test_csv_upload_never_returns_500_for_type_conflicts(csv_body: str) -> None:
    client = _client()
    resp = client.post("/cohort/csv", content=csv_body.encode())
    assert resp.status_code in (200, 422), resp.text
    assert resp.status_code != 500


def test_csv_bad_age_is_422_with_row_number() -> None:
    resp = _client().post("/cohort/csv", content=b"identifier,account_age_days\nu1,4\nu2,-5\n")
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "csv_invalid_trait_value"
    assert "Row 3" in resp.json()["error"]["message"]


def test_csv_numeric_country_is_coerced_to_string_and_simulates() -> None:
    client = _client()
    up = client.post("/cohort/csv", content=b"identifier,country,plan\nu1,91,true\nu2,IN,pro\n")
    assert up.status_code == 200
    assert up.json()["size"] == 2


def _mv() -> MultivariateFlagSummary:
    return MultivariateFlagSummary(
        name="f",
        enabled=True,
        control_value="c",
        control_weight=50.0,
        variations=[VariationSummary(key="a", value="a", weight=50.0)],
        segment_overrides=["vip"],
    )


def _rows(spec: list[tuple[str | None, str, int]]) -> list[EvalRow]:
    rows: list[EvalRow] = []
    n = 0
    for seg, variant, count in spec:
        for _ in range(count):
            n += 1
            rows.append(
                EvalRow(
                    identifier=f"u{n}",
                    flag="f",
                    enabled=True,
                    variant_key=variant,
                    reason="x",
                    matched_segment=seg,
                )
            )
    return rows


def test_deviation_not_blamed_on_override_when_residual_users_also_deviate() -> None:
    # 10 override users (all 'a'); 90 others split 20 'a' / 70 control -> residual far from 50%.
    rows = _rows([("vip", "a", 10), (None, "a", 20), (None, "control", 70)])
    sankey = _build_flag_sankey(_mv(), rows, total_users=100)
    codes = {a.code for a in sankey.anomalies if a.variant == "a"}
    assert "DEVIATION_SAMPLE_NOISE" in codes
    assert "DEVIATION_EXPLAINED_BY_OVERRIDE" not in codes


def test_deviation_attributed_to_override_when_residual_matches_target() -> None:
    # override pushes 30 users to 'a'; remaining 70 split 35/35 (matches 50/50 target).
    rows = _rows([("vip", "a", 30), (None, "a", 35), (None, "control", 35)])
    sankey = _build_flag_sankey(_mv(), rows, total_users=100)
    codes = {a.code for a in sankey.anomalies if a.variant == "a"}
    assert "DEVIATION_EXPLAINED_BY_OVERRIDE" in codes
