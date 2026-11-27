"""Tests for static and simulation-aware Flagsmith preflight linter rules."""

from __future__ import annotations

import copy
from typing import Any

from app.analytics import build_sankey, group_rows_by_flag
from app.cohort import generate_cohort
from app.engine import evaluate_cohort
from app.linter import lint_environment, lint_simulation
from app.schemas import CohortSpec, EnvironmentSnapshot
from app.snapshots import build_snapshot_from_document


def test_sandbox_passes_static_error_and_warn_checks(
    sandbox_snapshot: EnvironmentSnapshot,
) -> None:
    findings = lint_environment(sandbox_snapshot)
    assert findings == []


def test_static_linter_positive_and_negative_cases(
    sandbox_document: dict[str, Any],
) -> None:
    doc = copy.deepcopy(sandbox_document)

    # 1. Missing variation key (error)
    doc["feature_states"][0]["multivariate_feature_state_values"][0][
        "multivariate_feature_option"
    ] = {"value": "variant_a"}

    # 2. Reserved 'control' key (error)
    doc["feature_states"][1]["multivariate_feature_state_values"][0][
        "multivariate_feature_option"
    ] = {"key": "control", "value": "variant_a"}

    # 3. Variation total > 100 (error)
    doc["feature_states"][1]["multivariate_feature_state_values"][0]["percentage_allocation"] = 60.0
    doc["feature_states"][1]["multivariate_feature_state_values"][1]["percentage_allocation"] = 55.0

    # 4. Fewer than two positive outcomes (warn): single variation set to 100% (control = 0%)
    doc["feature_states"][2]["multivariate_feature_state_values"][0]["percentage_allocation"] = (
        100.0
    )

    snap = build_snapshot_from_document(doc, source="sandbox")
    findings = lint_environment(snap)
    codes_by_flag = {(f.flag, f.code, f.severity) for f in findings}

    assert ("checkout_flow", "MISSING_VARIATION_KEY", "error") in codes_by_flag
    assert ("pricing_layout", "RESERVED_CONTROL_KEY", "error") in codes_by_flag
    assert ("pricing_layout", "VARIATION_WEIGHTS_EXCEED_100", "error") in codes_by_flag
    assert ("onboarding_tour", "FEWER_THAN_TWO_OUTCOMES", "warn") in codes_by_flag


def test_static_linter_allows_variation_sum_below_100(
    sandbox_document: dict[str, Any],
) -> None:
    doc = copy.deepcopy(sandbox_document)
    # Variation sum = 30%, control receives remaining 70% -> valid Flagsmith setup.
    doc["feature_states"][0]["multivariate_feature_state_values"][0]["percentage_allocation"] = 15.0
    doc["feature_states"][0]["multivariate_feature_state_values"][1]["percentage_allocation"] = 15.0
    snap = build_snapshot_from_document(doc, source="sandbox")
    codes = {f.code for f in lint_environment(snap)}
    assert "VARIATION_WEIGHTS_EXCEED_100" not in codes
    assert "FEWER_THAN_TWO_OUTCOMES" not in codes


def test_simulation_linter_detects_dominating_override_and_unexplained_deviation(
    sandbox_document: dict[str, Any],
) -> None:
    # Enterprise-heavy cohort makes enterprise_users absorb > 50% of exposed checkout_flow traffic.
    snap = build_snapshot_from_document(sandbox_document, source="sandbox")
    users = generate_cohort(CohortSpec(size=1000, seed=42, profile="enterprise_heavy"))
    rows = evaluate_cohort(snap, users)
    by_flag = group_rows_by_flag(rows)
    sankey = build_sankey(snap, by_flag, len(users))

    sim_findings = lint_simulation(snap, sankey, by_flag)
    dominance = [
        f
        for f in sim_findings
        if f.code == "OVERRIDE_DOMINATES_TRAFFIC" and f.flag == "checkout_flow"
    ]
    assert dominance
    assert dominance[0].severity == "warn"

    # With all overrides stripped and tiny cohort or forced skew, unexplained deviation -> warn.
    no_override_doc = copy.deepcopy(sandbox_document)
    for seg in no_override_doc["project"]["segments"]:
        seg["feature_states"] = []
    # Force an unrealistic tiny cohort where sample noise > 2 pp on at least one flag.
    no_override_snap = build_snapshot_from_document(no_override_doc, source="sandbox")
    small_users = generate_cohort(CohortSpec(size=100, seed=9, profile="default"))
    small_rows = evaluate_cohort(no_override_snap, small_users)
    small_by_flag = group_rows_by_flag(small_rows)
    small_sankey = build_sankey(no_override_snap, small_by_flag, len(small_users))
    small_findings = lint_simulation(no_override_snap, small_sankey, small_by_flag)

    assert all(f.code != "OVERRIDE_DOMINATES_TRAFFIC" for f in small_findings)
    unexplained = [f for f in small_findings if f.code == "SPLIT_DEVIATION_HIGH"]
    assert unexplained
    assert all(f.severity == "warn" for f in unexplained)
