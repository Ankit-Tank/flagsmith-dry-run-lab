"""Integration tests for /simulate, /diff, /export-md, 409 snapshots, 429 limits, and 25k run."""

from __future__ import annotations

from app.config import Settings
from app.main import create_app
from app.snapshots import SnapshotCache
from fastapi.testclient import TestClient


def test_simulate_diff_and_export_md_end_to_end(sandbox_client: TestClient) -> None:
    sync_res = sandbox_client.post("/sync", json={"mode": "sandbox"})
    assert sync_res.status_code == 200
    snapshot_id = sync_res.json()["snapshot_id"]

    sim_res = sandbox_client.post(
        "/simulate",
        json={
            "snapshot_id": snapshot_id,
            "cohort": {"size": 1000, "seed": 42, "profile": "default"},
            "overlap_threshold": 15.0,
        },
    )
    assert sim_res.status_code == 200
    sim_body = sim_res.json()
    assert sim_body["snapshot_id"] == snapshot_id
    assert sim_body["timing_ms"] >= 0.0
    assert sim_body["cohort_summary"]["size"] == 1000
    assert set(sim_body["sankey"].keys()) == {
        "checkout_flow",
        "pricing_layout",
        "onboarding_tour",
    }
    assert sim_body["overlap"]["flags"] == [
        "checkout_flow",
        "pricing_layout",
        "onboarding_tour",
    ]
    assert any(f["code"] == "OVERRIDE_DOMINATES_TRAFFIC" for f in sim_body["lint"])

    diff_payload = {
        "snapshot_id": snapshot_id,
        "cohort": {"size": 1000, "seed": 42, "profile": "default"},
        "draft": {
            "checkout_flow": {
                "segment_overrides": {"enterprise_users": False},
                "variation_weights": {"variant_a": 40.0, "variant_b": 20.0},
            }
        },
    }
    diff_res = sandbox_client.post("/diff", json=diff_payload)
    assert diff_res.status_code == 200
    diff_body = diff_res.json()
    assert diff_body["impacted_users"] > 0
    assert diff_body["severity"] in {"Low", "Moderate", "High"}
    assert diff_body["migrations"]
    assert "from" in diff_body["migrations"][0]
    assert "to" in diff_body["migrations"][0]

    export_a = sandbox_client.post("/export-md", json=diff_payload)
    export_b = sandbox_client.post("/export-md", json=diff_payload)
    assert export_a.status_code == 200
    assert export_a.json()["markdown"] == export_b.json()["markdown"]
    assert "# Flagsmith Dry-Run Lab" in export_a.json()["markdown"]


def test_phase6_demo_draft_sandbox_blast_radius_and_deterministic_export(
    sandbox_client: TestClient,
) -> None:
    sync_res = sandbox_client.post("/sync", json={"mode": "sandbox"})
    assert sync_res.status_code == 200
    snapshot_id = sync_res.json()["snapshot_id"]

    demo_payload = {
        "snapshot_id": snapshot_id,
        "cohort": {"size": 10000, "seed": 42, "profile": "default"},
        "draft": {
            "checkout_flow": {
                "variation_weights": {"variant_a": 10.0, "variant_b": 10.0},
                "segment_overrides": {"enterprise_users": False},
            }
        },
        "overlap_threshold": 15.0,
    }

    diff_res = sandbox_client.post("/diff", json=demo_payload)
    assert diff_res.status_code == 200
    diff_body = diff_res.json()
    assert diff_body["impacted_users"] > 0
    assert diff_body["impacted_pct"] > 0.0
    assert diff_body["severity"] in {"Low", "Moderate", "High"}

    before_pair = diff_body["overlap_before"]["cells"]["checkout_flow"]["pricing_layout"]
    after_pair = diff_body["overlap_after"]["cells"]["checkout_flow"]["pricing_layout"]
    assert after_pair["pct"] < before_pair["pct"]

    md_first = sandbox_client.post("/export-md", json=demo_payload)
    md_second = sandbox_client.post("/export-md", json=demo_payload)
    assert md_first.status_code == 200
    assert md_second.status_code == 200
    assert md_first.json()["markdown"] == md_second.json()["markdown"]
    print(
        f"\n[phase6 demo diff] impacted_users={diff_body['impacted_users']} "
        f"({diff_body['impacted_pct']}% {diff_body['severity']}), "
        f"overlap={before_pair['pct']}%->{after_pair['pct']}%, "
        f"timing_ms={diff_body['timing_ms']}"
    )


def test_unknown_snapshot_returns_409_with_fresh_snapshot_id(
    sandbox_client: TestClient,
) -> None:
    res = sandbox_client.post(
        "/simulate",
        json={
            "snapshot_id": "missing-snapshot-id",
            "cohort": {"size": 100, "seed": 42, "profile": "default"},
        },
    )
    assert res.status_code == 409
    err = res.json()["error"]
    assert err["code"] == "snapshot_expired"
    fresh_id = err["details"]["fresh_snapshot_id"]
    assert isinstance(fresh_id, str) and len(fresh_id) == 16

    retry = sandbox_client.post(
        "/simulate",
        json={
            "snapshot_id": fresh_id,
            "cohort": {"size": 100, "seed": 42, "profile": "default"},
        },
    )
    assert retry.status_code == 200


def test_rate_limit_applies_to_simulate_diff_and_export_md() -> None:
    cfg = Settings(
        ALLOWED_ORIGINS=["http://localhost:3000"],
        RATE_LIMIT_PER_MINUTE=3,
    )
    client = TestClient(create_app(settings=cfg, snapshot_cache=SnapshotCache()))
    sid = client.post("/sync", json={"mode": "sandbox"}).json()["snapshot_id"]

    assert (
        client.post(
            "/simulate",
            json={"snapshot_id": sid, "cohort": {"size": 100, "seed": 1}},
        ).status_code
        == 200
    )
    assert (
        client.post(
            "/diff",
            json={"snapshot_id": sid, "cohort": {"size": 100, "seed": 1}, "draft": {}},
        ).status_code
        == 200
    )
    blocked = client.post(
        "/export-md",
        json={"snapshot_id": sid, "cohort": {"size": 100, "seed": 1}, "draft": {}},
    )
    assert blocked.status_code == 429
    assert blocked.json()["error"]["code"] == "rate_limit_exceeded"


def test_simulate_25000_users_completes_within_ceiling(
    sandbox_client: TestClient,
) -> None:
    sid = sandbox_client.post("/sync", json={"mode": "sandbox"}).json()["snapshot_id"]
    res = sandbox_client.post(
        "/simulate",
        json={
            "snapshot_id": sid,
            "cohort": {"size": 25000, "seed": 42, "profile": "default"},
        },
    )
    assert res.status_code == 200
    body = res.json()
    measured_ms = body["timing_ms"]
    print(f"\n[25k simulate benchmark] timing_ms={measured_ms:.2f} ms")
    assert body["cohort_summary"]["size"] == 25000
    assert measured_ms < 30000.0
