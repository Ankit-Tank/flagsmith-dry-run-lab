"""Tests for local Flagsmith engine evaluation wrapper."""

from __future__ import annotations

import copy
from collections import Counter
from typing import Any

from app.cohort import generate_cohort
from app.engine import benchmark_evaluate, evaluate_cohort, evaluate_cohort_with_segments
from app.schemas import CohortSpec, EnvironmentSnapshot
from app.snapshots import build_snapshot_from_document
from flag_engine.engine import get_evaluation_result
from flagsmith.mappers import (
    map_context_and_identity_data_to_context,
    map_environment_document_to_context,
)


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


def test_optimized_evaluation_matches_uncached_reference_and_repeats(
    sandbox_document: dict[str, Any],
) -> None:
    snap = build_snapshot_from_document(sandbox_document, source="sandbox")
    users = generate_cohort(CohortSpec(size=250, seed=42, profile="default"))

    first_rows, first_segs = evaluate_cohort_with_segments(snap, users)
    # Second call reuses snap._compiled_eval; results must be identical.
    second_rows, second_segs = evaluate_cohort_with_segments(snap, users)
    assert first_rows == second_rows
    assert first_segs == second_segs

    # Compare every user x flag against uncached Flagsmith SDK mapper reference.
    ref_base = map_environment_document_to_context(sandbox_document)  # type: ignore[arg-type]
    by_uid_flag = {(r.identifier, r.flag): r for r in first_rows}

    for user in users:
        ref_ctx = map_context_and_identity_data_to_context(
            ref_base,
            user.identifier,
            user.traits.model_dump(),
        )
        ref_res = get_evaluation_result(ref_ctx)
        ref_segs = [
            str(s["name"])
            for s in (ref_res.get("segments") or [])
            if isinstance(s, dict) and s.get("name")
        ]
        assert first_segs[user.identifier] == ref_segs

        for flag_name, flag_res in (ref_res.get("flags") or {}).items():
            row = by_uid_flag[(user.identifier, flag_name)]
            assert row.enabled == bool(flag_res.get("enabled", False))
            assert row.value == flag_res.get("value")
            assert row.reason == str(flag_res.get("reason") or "DEFAULT")
