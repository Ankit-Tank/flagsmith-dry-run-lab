"""Tests for Sankey flow, overlap matrix, diff calculations, monotonicity, and edge cases."""

from __future__ import annotations

import copy
from typing import Any

from app.analytics import (
    build_overlap_matrix,
    build_sankey,
    compute_diff,
    group_rows_by_flag,
)
from app.cohort import generate_cohort
from app.engine import evaluate_cohort, evaluate_cohort_with_segments
from app.mutator import apply_draft
from app.schemas import CohortSpec, DraftChange, EnvironmentSnapshot
from app.snapshots import build_snapshot_from_document


def test_sankey_counts_equal_cohort_size_at_every_level(
    sandbox_snapshot: EnvironmentSnapshot,
) -> None:
    users = generate_cohort(CohortSpec(size=1000, seed=42, profile="default"))
    rows = evaluate_cohort(sandbox_snapshot, users)
    by_flag = group_rows_by_flag(rows)
    sankey_map = build_sankey(sandbox_snapshot, by_flag, total_users=len(users))

    assert set(sankey_map.keys()) == {"checkout_flow", "pricing_layout", "onboarding_tour"}
    for flag_name, sankey in sankey_map.items():
        cohort_to_seg = sum(link.value for link in sankey.links if link.source == "cohort")
        seg_to_var = sum(link.value for link in sankey.links if link.target.startswith("variant:"))
        assert cohort_to_seg == 1000, f"{flag_name} Cohort->Segment sum mismatch"
        assert seg_to_var == 1000, f"{flag_name} Segment->Variant sum mismatch"

        for node in sankey.nodes:
            if node.level == "segment":
                incoming = sum(link.value for link in sankey.links if link.target == node.id)
                outgoing = sum(link.value for link in sankey.links if link.source == node.id)
                assert incoming == outgoing, f"Flow imbalance on {flag_name}/{node.id}"


def test_overlap_matrix_symmetry_diagonal_and_seeded_story(
    sandbox_snapshot: EnvironmentSnapshot,
) -> None:
    users = generate_cohort(CohortSpec(size=10000, seed=42, profile="default"))
    rows = evaluate_cohort(sandbox_snapshot, users)
    by_flag = group_rows_by_flag(rows)
    sankey_map = build_sankey(sandbox_snapshot, by_flag, total_users=len(users))
    matrix = build_overlap_matrix(sandbox_snapshot, by_flag, users, threshold=15.0)

    assert matrix.flags == ["checkout_flow", "pricing_layout", "onboarding_tour"]

    # Symmetry and diagonal correctness.
    for flag_a in matrix.flags:
        diag = matrix.cells[flag_a][flag_a]
        expected_exposed = sum(
            1 for r in by_flag[flag_a] if r.enabled and r.variant_key != "control"
        )
        assert diag.count == expected_exposed
        assert diag.risk is False
        assert len(diag.sample_users) == 5

        for flag_b in matrix.flags:
            cell_ab = matrix.cells[flag_a][flag_b]
            cell_ba = matrix.cells[flag_b][flag_a]
            assert cell_ab.count == cell_ba.count
            assert cell_ab.pct == cell_ba.pct
            assert cell_ab.risk == cell_ba.risk
            assert [u.identifier for u in cell_ab.sample_users] == [
                u.identifier for u in cell_ba.sample_users
            ]

    # Seeded story: enterprise_users override on checkout_flow absorbs a large share,
    # and checkout_flow x pricing_layout has clearly elevated overlap (> 15% risk).
    checkout_anomalies = {a.code for a in sankey_map["checkout_flow"].anomalies}
    assert "OVERRIDE_LARGE_SHARE" in checkout_anomalies
    pair = matrix.cells["checkout_flow"]["pricing_layout"]
    assert pair.pct > 15.0
    assert pair.risk is True
    assert len(pair.sample_users) == 5
    assert "checkout_flow" in pair.sample_users[0].assigned_variants


def test_zero_change_draft_gives_zero_impact_and_low_severity(
    sandbox_snapshot: EnvironmentSnapshot,
) -> None:
    users = generate_cohort(CohortSpec(size=500, seed=42, profile="default"))
    base_rows, user_segments = evaluate_cohort_with_segments(sandbox_snapshot, users)
    mutated_doc = apply_draft(sandbox_snapshot.raw_document, {})
    draft_snap = build_snapshot_from_document(mutated_doc, source="sandbox")
    draft_rows = evaluate_cohort(draft_snap, users)

    diff = compute_diff(sandbox_snapshot, users, base_rows, draft_rows, user_segments)
    assert diff.impacted_users == 0
    assert diff.impacted_pct == 0.0
    assert diff.severity == "Low"
    assert diff.migrations == []


def test_weight_change_50_50_to_80_20_is_monotonic(
    sandbox_document: dict[str, Any],
) -> None:
    # Configure checkout_flow without overrides and with 50% variant_a / 50% variant_b.
    doc = copy.deepcopy(sandbox_document)
    for seg in doc["project"]["segments"]:
        seg["feature_states"] = []
    doc["feature_states"][0]["multivariate_feature_state_values"][0]["percentage_allocation"] = 50.0
    doc["feature_states"][0]["multivariate_feature_state_values"][1]["percentage_allocation"] = 50.0
    base_snap = build_snapshot_from_document(doc, source="sandbox")

    draft_doc = apply_draft(
        doc,
        {"checkout_flow": DraftChange(variation_weights={"variant_a": 80.0, "variant_b": 20.0})},
    )
    draft_snap = build_snapshot_from_document(draft_doc, source="sandbox")

    users = generate_cohort(CohortSpec(size=2000, seed=123, profile="default"))
    base_rows = evaluate_cohort(base_snap, users, flags=["checkout_flow"])
    draft_rows = evaluate_cohort(draft_snap, users, flags=["checkout_flow"])

    base_map = {r.identifier: r.variant_key for r in base_rows}
    draft_map = {r.identifier: r.variant_key for r in draft_rows}

    moved_a_to_b = [
        uid for uid in base_map if base_map[uid] == "variant_a" and draft_map[uid] == "variant_b"
    ]
    moved_b_to_a = [
        uid for uid in base_map if base_map[uid] == "variant_b" and draft_map[uid] == "variant_a"
    ]
    assert moved_a_to_b == [], "Monotonicity violated: users moved from variant_a to variant_b"
    assert len(moved_b_to_a) > 0, "Expected boundary users to move from variant_b to variant_a"


def test_disabling_override_changes_only_segment_users_and_migrations_sum(
    sandbox_snapshot: EnvironmentSnapshot,
) -> None:
    users = generate_cohort(CohortSpec(size=1000, seed=42, profile="default"))
    base_rows, user_segments = evaluate_cohort_with_segments(sandbox_snapshot, users)

    draft_doc = apply_draft(
        sandbox_snapshot.raw_document,
        {"checkout_flow": DraftChange(segment_overrides={"enterprise_users": False})},
    )
    draft_snap = build_snapshot_from_document(draft_doc, source="sandbox")
    draft_rows = evaluate_cohort(draft_snap, users)

    base_checkout = {
        r.identifier: (r.enabled, r.variant_key) for r in base_rows if r.flag == "checkout_flow"
    }
    draft_checkout = {
        r.identifier: (r.enabled, r.variant_key) for r in draft_rows if r.flag == "checkout_flow"
    }
    enterprise_ids = {u.identifier for u in users if u.traits.plan == "enterprise"}

    for uid in base_checkout:
        if uid not in enterprise_ids:
            assert base_checkout[uid] == draft_checkout[uid]

    diff = compute_diff(sandbox_snapshot, users, base_rows, draft_rows, user_segments)
    assert diff.impacted_users > 0
    assert sum(m.count for m in diff.migrations if m.flag == "checkout_flow") == diff.impacted_users

    seg_by_name = {s.segment: s for s in diff.segment_breakdown}
    assert seg_by_name["enterprise_users"].high_shock is True
    assert seg_by_name["enterprise_users"].impacted_users == diff.impacted_users


def test_edge_cases_zero_users_one_flag_and_no_multivariate_flags(
    sandbox_document: dict[str, Any],
) -> None:
    snap = build_snapshot_from_document(sandbox_document, source="sandbox")

    # 1. Zero users: safe zero denominators everywhere.
    empty_sankey = build_sankey(snap, {}, total_users=0)
    assert empty_sankey["checkout_flow"].observed_weights["control"] == 0.0
    empty_overlap = build_overlap_matrix(snap, {}, users=[], threshold=15.0)
    assert empty_overlap.cells["checkout_flow"]["pricing_layout"].pct == 0.0
    empty_diff = compute_diff(snap, [], [], [], {})
    assert empty_diff.impacted_users == 0
    assert empty_diff.impacted_pct == 0.0
    assert empty_diff.severity == "Low"

    # 2. One multivariate flag only (1x1 matrix).
    one_flag_doc = copy.deepcopy(sandbox_document)
    one_flag_doc["feature_states"] = [one_flag_doc["feature_states"][0]]
    one_flag_snap = build_snapshot_from_document(one_flag_doc, source="sandbox")
    users = generate_cohort(CohortSpec(size=100, seed=1, profile="default"))
    one_rows, one_segs = evaluate_cohort_with_segments(one_flag_snap, users)
    one_overlap = build_overlap_matrix(one_flag_snap, group_rows_by_flag(one_rows), users)
    assert one_overlap.flags == ["checkout_flow"]
    assert list(one_overlap.cells.keys()) == ["checkout_flow"]

    # 3. No multivariate flags (boolean/disabled flag only).
    no_mv_doc = copy.deepcopy(sandbox_document)
    no_mv_doc["feature_states"] = [no_mv_doc["feature_states"][3]]
    for seg in no_mv_doc["project"]["segments"]:
        seg["feature_states"] = []
    no_mv_snap = build_snapshot_from_document(no_mv_doc, source="sandbox")
    no_mv_rows, no_mv_segs = evaluate_cohort_with_segments(no_mv_snap, users)
    assert build_sankey(no_mv_snap, group_rows_by_flag(no_mv_rows), len(users)) == {}
    no_mv_overlap = build_overlap_matrix(no_mv_snap, group_rows_by_flag(no_mv_rows), users)
    assert no_mv_overlap.flags == []
    assert no_mv_overlap.cells == {}
    no_mv_diff = compute_diff(no_mv_snap, users, no_mv_rows, no_mv_rows, no_mv_segs)
    assert no_mv_diff.impacted_users == 0
