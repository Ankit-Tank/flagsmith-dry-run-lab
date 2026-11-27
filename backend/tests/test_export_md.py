"""Tests for deterministic GitHub PR Markdown export and golden-file match."""

from __future__ import annotations

from pathlib import Path

from app.analytics import build_sankey, compute_diff, group_rows_by_flag
from app.cohort import generate_cohort
from app.engine import evaluate_cohort, evaluate_cohort_with_segments
from app.export_md import render_diff_markdown
from app.linter import lint_simulation
from app.mutator import apply_draft
from app.schemas import CohortSpec, DraftChange, EnvironmentSnapshot
from app.snapshots import build_snapshot_from_document

GOLDEN_PATH = Path(__file__).resolve().parent / "golden" / "export_pr_default.md"


def _build_report(snapshot: EnvironmentSnapshot) -> str:
    cohort = CohortSpec(size=1000, seed=42, profile="default")
    draft = {
        "checkout_flow": DraftChange(
            segment_overrides={"enterprise_users": False},
            variation_weights={"variant_a": 40.0, "variant_b": 20.0},
        )
    }
    mutated_doc = apply_draft(snapshot.raw_document, draft)
    draft_snap = build_snapshot_from_document(mutated_doc, source=snapshot.source)

    users = generate_cohort(cohort)
    base_rows, user_segments = evaluate_cohort_with_segments(snapshot, users)
    draft_rows = evaluate_cohort(draft_snap, users)

    diff = compute_diff(
        snapshot=snapshot,
        users=users,
        baseline_rows=base_rows,
        draft_rows=draft_rows,
        user_segments=user_segments,
        overlap_threshold=15.0,
        timing_ms=123.45,
    )
    draft_by_flag = group_rows_by_flag(draft_rows)
    draft_sankey = build_sankey(draft_snap, draft_by_flag, total_users=len(users))
    draft_lint = lint_simulation(draft_snap, draft_sankey, draft_by_flag)
    return render_diff_markdown(snapshot, cohort, diff, draft_lint)


def test_export_md_is_deterministic_and_matches_golden_file(
    sandbox_snapshot: EnvironmentSnapshot,
) -> None:
    report_a = _build_report(sandbox_snapshot)
    report_b = _build_report(sandbox_snapshot)
    assert report_a == report_b
    expected_footer = (
        "synthetic population, simulated locally with the Flagsmith flag engine, "
        "no writes to Flagsmith"
    )
    assert expected_footer in report_a

    expected = GOLDEN_PATH.read_text(encoding="utf-8")
    assert report_a == expected
