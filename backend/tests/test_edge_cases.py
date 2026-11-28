"""Comprehensive edge-case suite covering every item in docs/SPEC.md section 10."""

from __future__ import annotations

import copy
from typing import Any

import httpx
import respx
from app.analytics import build_overlap_matrix, build_sankey, compute_diff, group_rows_by_flag
from app.cohort import generate_cohort
from app.config import Settings
from app.engine import evaluate_cohort, evaluate_cohort_with_segments
from app.linter import lint_environment, lint_simulation
from app.main import create_app
from app.mutator import apply_draft
from app.schemas import CohortSpec, DraftChange
from app.snapshots import SnapshotCache, build_snapshot_from_document
from fastapi.testclient import TestClient
from pydantic import SecretStr


def _make_client_with_doc(
    document: dict[str, Any],
    *,
    ttl_seconds: int = 900,
    clock: Any = None,
) -> tuple[TestClient, str, SnapshotCache]:
    cache = SnapshotCache(max_size=8, ttl_seconds=ttl_seconds, clock=clock)
    cfg = Settings(
        DEFAULT_MODE="live",
        FLAGSMITH_API_URL="http://localhost:8000",
        FLAGSMITH_SERVER_KEY=SecretStr("ser-edge-case-key"),
        ALLOWED_ORIGINS=["http://localhost:3000"],
        RATE_LIMIT_PER_MINUTE=1000,
        LIVE_SYNC_MIN_INTERVAL_SECONDS=0,
    )
    snap = build_snapshot_from_document(document, source="sandbox")
    snap.lint = lint_environment(snap)
    cache.put(snap)
    client = TestClient(create_app(settings=cfg, snapshot_cache=cache))
    return client, snap.snapshot_id, cache


def test_empty_environment_simulate_diff_and_export() -> None:
    empty_doc: dict[str, Any] = {
        "api_key": "env_empty",
        "name": "Empty Env",
        "feature_states": [],
        "identity_overrides": [],
        "project": {"segments": []},
    }
    client, sid, _ = _make_client_with_doc(empty_doc)

    sim = client.post("/simulate", json={"snapshot_id": sid, "cohort": {"size": 100, "seed": 1}})
    assert sim.status_code == 200
    sim_body = sim.json()
    assert sim_body["sankey"] == {}
    assert sim_body["overlap"] == {"flags": [], "cells": {}, "threshold": 15.0}
    assert sim_body["lint"] == []

    diff = client.post(
        "/diff",
        json={"snapshot_id": sid, "cohort": {"size": 100, "seed": 1}, "draft": {}},
    )
    assert diff.status_code == 200
    assert diff.json()["impacted_users"] == 0
    assert diff.json()["severity"] == "Low"

    md = client.post(
        "/export-md",
        json={"snapshot_id": sid, "cohort": {"size": 100, "seed": 1}, "draft": {}},
    )
    assert md.status_code == 200
    assert "No user assignments changed" in md.json()["markdown"]


def test_no_multivariate_flags_and_disabled_flags_via_api(
    sandbox_document: dict[str, Any],
) -> None:
    doc = copy.deepcopy(sandbox_document)
    # Keep only the disabled standard boolean flag dark_mode_v2 and strip segment overrides.
    doc["feature_states"] = [doc["feature_states"][3]]
    for seg in doc["project"]["segments"]:
        seg["feature_states"] = []

    client, sid, _ = _make_client_with_doc(doc)
    sim = client.post("/simulate", json={"snapshot_id": sid, "cohort": {"size": 100, "seed": 42}})
    assert sim.status_code == 200
    assert sim.json()["sankey"] == {}
    assert sim.json()["overlap"]["flags"] == []

    # Toggling the standard disabled flag enabled=True impacts 100% of users.
    diff = client.post(
        "/diff",
        json={
            "snapshot_id": sid,
            "cohort": {"size": 100, "seed": 42},
            "draft": {"dark_mode_v2": {"enabled": True}},
        },
    )
    assert diff.status_code == 200
    body = diff.json()
    assert body["impacted_users"] == 100
    assert body["impacted_pct"] == 100.0
    assert body["severity"] == "High"


def test_disabled_multivariate_flag_and_zero_variation_flag(
    sandbox_document: dict[str, Any],
) -> None:
    doc = copy.deepcopy(sandbox_document)
    # Disable checkout_flow (1x1) and keep dark_mode_v2 (0 variations).
    doc["feature_states"][0]["enabled"] = False
    doc["feature_states"] = [doc["feature_states"][0], doc["feature_states"][3]]
    for seg in doc["project"]["segments"]:
        seg["feature_states"] = []

    client, sid, _ = _make_client_with_doc(doc)
    sim = client.post("/simulate", json={"snapshot_id": sid, "cohort": {"size": 200, "seed": 42}})
    assert sim.status_code == 200
    sim_body = sim.json()

    # Exactly one multivariate flag -> 1x1 overlap matrix.
    assert sim_body["overlap"]["flags"] == ["checkout_flow"]
    assert list(sim_body["overlap"]["cells"].keys()) == ["checkout_flow"]
    assert sim_body["overlap"]["cells"]["checkout_flow"]["checkout_flow"]["count"] == 0
    assert sim_body["overlap"]["cells"]["checkout_flow"]["checkout_flow"]["risk"] is False
    # Disabled flag resolves 100% to control and emits no deviation anomaly.
    assert sim_body["sankey"]["checkout_flow"]["observed_weights"]["control"] == 100.0
    assert sim_body["sankey"]["checkout_flow"]["anomalies"] == []

    # Re-enabling checkout_flow migrates users away from "disabled".
    diff = client.post(
        "/diff",
        json={
            "snapshot_id": sid,
            "cohort": {"size": 200, "seed": 42},
            "draft": {"checkout_flow": {"enabled": True}},
        },
    )
    assert diff.status_code == 200
    assert diff.json()["impacted_users"] == 200
    assert all(m["from"] == "disabled" for m in diff.json()["migrations"])


def test_weights_over_100_and_missing_variation_key(
    sandbox_document: dict[str, Any],
) -> None:
    doc = copy.deepcopy(sandbox_document)
    # Weights > 100 on checkout_flow and missing key on pricing_layout.
    doc["feature_states"][0]["multivariate_feature_state_values"][0]["percentage_allocation"] = 70.0
    doc["feature_states"][0]["multivariate_feature_state_values"][1]["percentage_allocation"] = 60.0
    doc["feature_states"][1]["multivariate_feature_state_values"][0][
        "multivariate_feature_option"
    ] = {"value": "variant_a"}

    client, sid, _ = _make_client_with_doc(doc)
    sim = client.post("/simulate", json={"snapshot_id": sid, "cohort": {"size": 200, "seed": 7}})
    assert sim.status_code == 200
    codes = {(f["flag"], f["code"]) for f in sim.json()["lint"]}
    assert ("checkout_flow", "VARIATION_WEIGHTS_EXCEED_100") in codes
    assert ("pricing_layout", "MISSING_VARIATION_KEY") in codes


def test_override_covering_nearly_all_users_and_zero_size_segment(
    sandbox_document: dict[str, Any],
) -> None:
    doc = copy.deepcopy(sandbox_document)
    doc["project"]["segments"] = [
        {
            "id": 501,
            "name": "all_accounts",
            "rules": [
                {
                    "type": "ALL",
                    "conditions": [
                        {
                            "property_": "account_age_days",
                            "operator": "GREATER_THAN_INCLUSIVE",
                            "value": "0",
                        }
                    ],
                    "rules": [],
                }
            ],
            "feature_states": [
                {
                    "feature": {"id": 1, "name": "checkout_flow"},
                    "enabled": True,
                    "feature_state_value": "variant_a",
                    "featurestate_uuid": "55555555-5555-4555-8555-555555555501",
                    "feature_segment": {"priority": 0},
                    "multivariate_feature_state_values": [],
                }
            ],
        },
        {
            "id": 502,
            "name": "empty_segment",
            "rules": [
                {
                    "type": "ALL",
                    "conditions": [
                        {"property_": "country", "operator": "EQUAL", "value": "XX-NONE"}
                    ],
                    "rules": [],
                }
            ],
            "feature_states": [],
        },
    ]

    client, sid, _ = _make_client_with_doc(doc)
    sim = client.post("/simulate", json={"snapshot_id": sid, "cohort": {"size": 300, "seed": 42}})
    assert sim.status_code == 200
    sim_body = sim.json()

    assert sim_body["cohort_summary"]["segment_counts"]["all_accounts"] == 300
    assert sim_body["cohort_summary"]["segment_counts"]["empty_segment"] == 0
    assert any(
        f["code"] == "OVERRIDE_DOMINATES_TRAFFIC" and f["flag"] == "checkout_flow"
        for f in sim_body["lint"]
    )
    assert any(
        a["code"] == "OVERRIDE_LARGE_SHARE" and a["segment"] == "all_accounts"
        for a in sim_body["sankey"]["checkout_flow"]["anomalies"]
    )

    diff = client.post(
        "/diff",
        json={
            "snapshot_id": sid,
            "cohort": {"size": 300, "seed": 42},
            "draft": {"checkout_flow": {"segment_overrides": {"all_accounts": False}}},
        },
    )
    assert diff.status_code == 200
    by_seg = {s["segment"]: s for s in diff.json()["segment_breakdown"]}
    assert by_seg["empty_segment"]["total_users"] == 0
    assert by_seg["empty_segment"]["impacted_pct"] == 0.0
    assert by_seg["empty_segment"]["high_shock"] is False


def test_cohort_size_min_max_and_same_seed_determinism(sandbox_client: TestClient) -> None:
    sid = sandbox_client.post("/sync", json={"mode": "sandbox"}).json()["snapshot_id"]

    # Min size = 100 twice with same seed -> identical analytics & lint.
    min_a = sandbox_client.post(
        "/simulate", json={"snapshot_id": sid, "cohort": {"size": 100, "seed": 77}}
    )
    min_b = sandbox_client.post(
        "/simulate", json={"snapshot_id": sid, "cohort": {"size": 100, "seed": 77}}
    )
    assert min_a.status_code == 200
    assert min_b.status_code == 200
    body_a = min_a.json()
    body_b = min_b.json()
    body_a.pop("timing_ms")
    body_b.pop("timing_ms")
    assert body_a == body_b

    # Max size = 25,000 succeeds.
    max_res = sandbox_client.post(
        "/simulate", json={"snapshot_id": sid, "cohort": {"size": 25000, "seed": 42}}
    )
    assert max_res.status_code == 200
    assert max_res.json()["cohort_summary"]["size"] == 25000


def test_expired_and_unknown_snapshot_return_409_across_endpoints(
    sandbox_document: dict[str, Any],
) -> None:
    now = 1000.0
    client, sid, _ = _make_client_with_doc(
        sandbox_document,
        ttl_seconds=30,
        clock=lambda: now,
    )

    # Works while unexpired.
    assert (
        client.post(
            "/simulate",
            json={"snapshot_id": sid, "cohort": {"size": 100, "seed": 1}},
        ).status_code
        == 200
    )

    # Advance past TTL before each endpoint -> 409 snapshot_expired with fresh_snapshot_id.
    for path, extra in (
        ("/simulate", {}),
        ("/diff", {"draft": {}}),
        ("/export-md", {"draft": {}}),
    ):
        now += 31.0
        expired_res = client.post(
            path,
            json={"snapshot_id": sid, "cohort": {"size": 100, "seed": 1}, **extra},
        )
        assert expired_res.status_code == 409
        err = expired_res.json()["error"]
        assert err["code"] == "snapshot_expired"
        assert len(err["details"]["fresh_snapshot_id"]) == 16


@respx.mock
def test_flagsmith_upstream_errors_401_403_404_timeout_invalid_json() -> None:
    cfg = Settings(
        DEFAULT_MODE="sandbox",
        FLAGSMITH_API_URL="http://localhost:8000",
        FLAGSMITH_SERVER_KEY=SecretStr("ser-upstream-err-key"),
        ALLOWED_ORIGINS=["http://localhost:3000"],
        RATE_LIMIT_PER_MINUTE=100,
        LIVE_SYNC_MIN_INTERVAL_SECONDS=0,
    )
    client = TestClient(create_app(settings=cfg, snapshot_cache=SnapshotCache()))

    respx.get("http://localhost:8000/api/v1/environment-document/").mock(
        side_effect=[
            httpx.Response(401, json={"detail": "unauthorized"}),
            httpx.Response(403, json={"detail": "forbidden"}),
            httpx.Response(404, json={"detail": "not found"}),
            httpx.ReadTimeout("read timed out"),
            httpx.Response(200, content=b"{invalid json"),
        ]
    )

    expected = [
        (502, "flagsmith_unauthorized"),
        (502, "flagsmith_forbidden"),
        (502, "flagsmith_not_found"),
        (504, "flagsmith_timeout"),
        (502, "flagsmith_invalid_json"),
    ]
    for status, code in expected:
        res = client.post("/sync", json={"mode": "live"})
        assert res.status_code == status
        assert res.json()["error"]["code"] == code


def test_unknown_document_fields_ignored_cleanly(sandbox_document: dict[str, Any]) -> None:
    doc = copy.deepcopy(sandbox_document)
    doc["unexpected_root_field"] = {"nested": [1, 2, 3]}
    doc["feature_states"][0]["unknown_fs_field"] = "hello"
    doc["feature_states"][0]["feature"]["unknown_feature_meta"] = True
    doc["project"]["unknown_project_field"] = 42
    doc["project"]["segments"][0]["unknown_segment_field"] = "extra"

    client, sid, _ = _make_client_with_doc(doc)
    sim = client.post("/simulate", json={"snapshot_id": sid, "cohort": {"size": 100, "seed": 42}})
    assert sim.status_code == 200
    assert "checkout_flow" in sim.json()["sankey"]


def test_zero_denominators_unchanged_draft_and_removed_flag(
    sandbox_document: dict[str, Any],
) -> None:
    snap = build_snapshot_from_document(sandbox_document, source="sandbox")
    assert build_sankey(snap, {}, total_users=0)["checkout_flow"].observed_weights["control"] == 0.0
    empty_overlap = build_overlap_matrix(snap, {}, users=[])
    assert empty_overlap.cells["checkout_flow"]["pricing_layout"].pct == 0.0
    assert compute_diff(snap, [], [], [], {}).impacted_pct == 0.0
    assert lint_simulation(snap, {}, {}) == []

    # Unchanged draft (explicit baseline values) yields 0% blast radius.
    client, sid, _ = _make_client_with_doc(sandbox_document)
    unchanged = client.post(
        "/diff",
        json={
            "snapshot_id": sid,
            "cohort": {"size": 200, "seed": 42},
            "draft": {
                "checkout_flow": {
                    "enabled": True,
                    "variation_weights": {"variant_a": 25.0, "variant_b": 25.0},
                    "segment_overrides": {"enterprise_users": True},
                }
            },
        },
    )
    assert unchanged.status_code == 200
    assert unchanged.json()["impacted_users"] == 0
    assert unchanged.json()["impacted_pct"] == 0.0
    assert unchanged.json()["severity"] == "Low"
    assert unchanged.json()["migrations"] == []

    # Draft referencing a removed/unknown flag returns 422 unknown_flag.
    for path in ("/diff", "/export-md"):
        removed = client.post(
            path,
            json={
                "snapshot_id": sid,
                "cohort": {"size": 100, "seed": 42},
                "draft": {"removed_flag_name": {"enabled": False}},
            },
        )
        assert removed.status_code == 422
        assert removed.json()["error"]["code"] == "unknown_flag"


def test_unsupported_and_supported_segment_operators_and_long_flag_names(
    sandbox_document: dict[str, Any],
) -> None:
    long_flag = "very_long_experiment_flag_name_" + ("x" * 90)
    doc = copy.deepcopy(sandbox_document)
    doc["feature_states"][0]["feature"]["name"] = long_flag
    doc["project"]["segments"][0]["feature_states"][0]["feature"]["name"] = long_flag
    doc["project"]["segments"].extend(
        [
            {
                "id": 701,
                "name": "unsupported_ops",
                "rules": [
                    {
                        "type": "ALL",
                        "conditions": [
                            {"property_": "plan", "operator": "FUTURE_OP", "value": "pro"},
                            {"property_": "plan", "operator": None, "value": None},
                        ],
                        "rules": [],
                    },
                    {"type": "INVALID_RULE_TYPE", "conditions": [], "rules": []},
                ],
                "feature_states": [],
            },
            {
                "id": 702,
                "name": "regex_and_modulo_and_isset",
                "rules": [
                    {
                        "type": "ALL",
                        "conditions": [
                            {"property_": "country", "operator": "REGEX", "value": "^IN-"},
                            {"property_": "account_age_days", "operator": "IS_SET", "value": ""},
                            {"property_": "account_age_days", "operator": "MODULO", "value": "2|0"},
                        ],
                        "rules": [],
                    }
                ],
                "feature_states": [],
            },
            {
                "id": 703,
                "name": "malformed_regex_and_modulo",
                "rules": [
                    {
                        "type": "ANY",
                        "conditions": [
                            {"property_": "country", "operator": "REGEX", "value": "[unclosed"},
                            {"property_": "account_age_days", "operator": "MODULO", "value": "bad"},
                            {"property_": "account_age_days", "operator": "MODULO", "value": "0|0"},
                        ],
                        "rules": [],
                    }
                ],
                "feature_states": [],
            },
        ]
    )

    snap = build_snapshot_from_document(doc, source="sandbox")
    users = generate_cohort(CohortSpec(size=100, seed=42, profile="default"))
    rows, user_segs = evaluate_cohort_with_segments(snap, users)
    assert len(rows) == 100 * len(snap.features)
    assert all(len(user_segs[u.identifier]) >= 0 for u in users)

    # Very long flag names survive Sankey, Overlap, Diff, and Markdown export cleanly.
    by_flag = group_rows_by_flag(rows)
    sankey = build_sankey(snap, by_flag, len(users))
    assert long_flag in sankey
    overlap = build_overlap_matrix(snap, by_flag, users)
    assert long_flag in overlap.flags

    draft_doc = apply_draft(doc, {long_flag: DraftChange(enabled=False)})
    draft_snap = build_snapshot_from_document(draft_doc, source="sandbox")
    draft_rows = evaluate_cohort(draft_snap, users)
    diff = compute_diff(snap, users, rows, draft_rows, user_segs)
    # 13 enterprise_users retain their active segment override (enabled=True); remaining 87 flip.
    assert diff.impacted_users == 87
