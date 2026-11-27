"""Tests for local Flagsmith engine evaluation wrapper."""

from __future__ import annotations

import copy
from collections import Counter
from typing import Any

from app.cohort import generate_cohort
from app.engine import benchmark_evaluate, evaluate_cohort
from app.schemas import CohortSpec, EnvironmentSnapshot
from app.snapshots import build_snapshot_from_document


def test_evaluate_sandbox_1000_users_sums_to_1000_per_flag(
    sandbox_snapshot: EnvironmentSnapshot,
) -> None:
    users = generate_cohort(CohortSpec(size=1000, seed=42, profile="default"))
    rows = evaluate_cohort(sandbox_snapshot, users)

    expected_flags = {f.name for f in sandbox_snapshot.features}
    assert len(rows) == 1000 * len(expected_flags)

    per_flag_variants: dict[str, Counter[str]] = {}
    for row in rows:
        per_flag_variants.setdefault(row.flag, Counter())[row.variant_key] += 1

    assert set(per_flag_variants.keys()) == expected_flags
    for flag_name, counts in per_flag_variants.items():
        assert sum(counts.values()) == 1000, f"Flag {flag_name} count mismatch"

    # Disabled flag always resolves to disabled control.
    assert per_flag_variants["dark_mode_v2"] == Counter({"control": 1000})


def test_segment_override_sets_matched_segment_and_variant(
    sandbox_snapshot: EnvironmentSnapshot,
) -> None:
    users = generate_cohort(CohortSpec(size=200, seed=7, profile="enterprise_heavy"))
    rows = evaluate_cohort(sandbox_snapshot, users, flags=["checkout_flow"])

    enterprise_ids = {u.identifier for u in users if u.traits.plan == "enterprise"}
    assert enterprise_ids

    for row in rows:
        if row.identifier in enterprise_ids:
            assert row.variant_key == "variant_a"
            assert row.matched_segment == "enterprise_users"


def test_missing_flag_and_unknown_operator_do_not_crash(
    sandbox_document: dict[str, Any],
) -> None:
    doc = copy.deepcopy(sandbox_document)
    doc["project"]["segments"].append(
        {
            "id": 999,
            "name": "exotic_segment",
            "rules": [
                {
                    "type": "ALL",
                    "conditions": [
                        {"property_": "plan", "operator": "UNKNOWN_OPERATOR", "value": "x"}
                    ],
                    "rules": [],
                }
            ],
            "feature_states": [
                {
                    "feature": {"id": 1, "name": "checkout_flow"},
                    "enabled": True,
                    "feature_state_value": "variant_b",
                    "featurestate_uuid": "44444444-4444-4444-8444-444444444401",
                    "feature_segment": {"priority": -1},
                    "multivariate_feature_state_values": [],
                }
            ],
        }
    )
    snapshot = build_snapshot_from_document(doc, source="sandbox")
    users = generate_cohort(CohortSpec(size=100, seed=5, profile="default"))

    rows = evaluate_cohort(snapshot, users, flags=["checkout_flow", "does_not_exist"])
    assert len(rows) == 200

    missing_rows = [r for r in rows if r.flag == "does_not_exist"]
    assert len(missing_rows) == 100
    assert all(
        r.reason == "MISSING_FLAG" and not r.enabled and r.variant_key == "control"
        for r in missing_rows
    )


def test_benchmark_helper(sandbox_snapshot: EnvironmentSnapshot) -> None:
    metrics = benchmark_evaluate(sandbox_snapshot, size=1000, seed=42)
    assert metrics["users"] == 1000
    assert metrics["rows"] == 1000 * len(sandbox_snapshot.features)
    assert metrics["elapsed_ms"] >= 0.0
