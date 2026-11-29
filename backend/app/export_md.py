"""Deterministic GitHub PR Markdown report renderer for What-If diffs."""

from __future__ import annotations

from app.schemas import CohortSpec, DiffResult, DiffSeverity, EnvironmentSnapshot, LintFinding

_SEVERITY_BADGE: dict[DiffSeverity, str] = {
    "Low": "`[LOW]` (<10%)",
    "Moderate": "`[MODERATE]` (10-30%)",
    "High": "`[HIGH]` (>30%)",
}

_LINT_ORDER: dict[str, int] = {"error": 0, "warn": 1, "info": 2}


def _top_overlap_pairs(diff: DiffResult, limit: int = 5) -> list[tuple[str, str]]:
    flags = diff.overlap_before.flags
    pairs: list[tuple[str, str]] = []
    for i, flag_a in enumerate(flags):
        for flag_b in flags[i + 1 :]:
            pairs.append((flag_a, flag_b))

    def _sort_key(pair: tuple[str, str]) -> tuple[float, str, str]:
        a, b = pair
        before_pct = diff.overlap_before.cells.get(a, {}).get(b)
        after_pct = diff.overlap_after.cells.get(a, {}).get(b)
        max_pct = max(
            before_pct.pct if before_pct else 0.0,
            after_pct.pct if after_pct else 0.0,
        )
        return (-max_pct, a, b)

    return sorted(pairs, key=_sort_key)[:limit]


def render_diff_markdown(
    snapshot: EnvironmentSnapshot,
    cohort: CohortSpec,
    diff: DiffResult,
    lint_findings: list[LintFinding],
    actual_cohort_size: int | None = None,
) -> str:
    """Render a deterministic GitHub-PR Markdown impact report.

    Excludes non-deterministic timing or wall-clock timestamps from the body so
    identical inputs always yield byte-identical Markdown.
    """
    cohort_size = actual_cohort_size if actual_cohort_size is not None else cohort.size
    cohort_line = (
        f"| Uploaded CSV Cohort | `{cohort_size:,}` users (`{cohort.cohort_id}`) |"
        if cohort.cohort_id
        else (
            f"| Synthetic Cohort | `{cohort_size:,}` users "
            f"(seed `{cohort.seed}`, profile `{cohort.profile}`) |"
        )
    )
    badge = _SEVERITY_BADGE[diff.severity]
    lines: list[str] = [
        "# Flagsmith Dry-Run Lab — What-If Impact Report",
        "",
        f"**Severity:** {badge}",
        "",
        "## Simulation Context",
        "",
        "| Field | Value |",
        "|---|---|",
        f"| Snapshot ID | `{snapshot.snapshot_id}` |",
        f"| Source | `{snapshot.source}` ({snapshot.environment_name}) |",
        cohort_line,
        "",
        "## Blast-Radius KPIs",
        "",
        "| Metric | Value |",
        "|---|---|",
        f"| Impacted Users | {diff.impacted_users:,} / {cohort_size:,} |",
        f"| Impacted Share | {diff.impacted_pct:.2f}% |",
        f"| Severity | {diff.severity} |",
        f"| Variant Migrations | {len(diff.migrations)} |",
        "",
        "## Variant Migrations",
        "",
    ]

    if diff.migrations:
        lines.extend(
            [
                "| Flag | From | To | Users |",
                "|---|---|---|---:|",
            ]
        )
        for item in sorted(
            diff.migrations,
            key=lambda m: (m.flag, m.from_variant, m.to_variant),
        ):
            lines.append(
                f"| `{item.flag}` | `{item.from_variant}` | `{item.to_variant}` | {item.count:,} |"
            )
    else:
        lines.append("_No user assignments changed under this draft._")

    lines.extend(["", "## Segment Breakdown", ""])
    if diff.segment_breakdown:
        lines.extend(
            [
                "_A user counts in every segment they match, so segment totals can exceed "
                "the cohort size._",
                "",
                "| Segment | Users | Impacted | Impacted % | Shock |",
                "|---|---:|---:|---:|---|",
            ]
        )
        for seg in diff.segment_breakdown:
            shock_label = "HIGH SHOCK" if seg.high_shock else "Normal"
            lines.append(
                f"| `{seg.segment}` | {seg.total_users:,} | {seg.impacted_users:,} | "
                f"{seg.impacted_pct:.2f}% | {shock_label} |"
            )
    else:
        lines.append("_No segments evaluated._")

    lines.extend(["", "## Top Overlap Pairs (Before vs After)", ""])
    top_pairs = _top_overlap_pairs(diff, limit=5)
    if top_pairs:
        lines.extend(
            [
                "| Flag Pair | Before | After | Delta | Risk After |",
                "|---|---:|---:|---:|---|",
            ]
        )
        for flag_a, flag_b in top_pairs:
            before_cell = diff.overlap_before.cells[flag_a][flag_b]
            after_cell = diff.overlap_after.cells[flag_a][flag_b]
            delta = after_cell.pct - before_cell.pct
            risk_label = "Collision risk" if after_cell.risk else "OK"
            lines.append(
                f"| `{flag_a}` x `{flag_b}` | {before_cell.pct:.2f}% | "
                f"{after_cell.pct:.2f}% | {delta:+.2f} pp | {risk_label} |"
            )
    else:
        lines.append("_Fewer than two multivariate flags; no pairs to compare._")

    lines.extend(["", "## Preflight Lint Findings", ""])
    if lint_findings:
        sorted_findings = sorted(
            lint_findings,
            key=lambda f: (_LINT_ORDER.get(f.severity, 9), f.flag or "", f.code, f.message),
        )
        for finding in sorted_findings:
            flag_prefix = f"`{finding.flag}` — " if finding.flag else ""
            lines.append(
                f"- **[{finding.severity.upper()}] `{finding.code}`** {flag_prefix}"
                f"{finding.message}"
            )
    else:
        lines.append("_No preflight lint warnings._")

    lines.extend(
        [
            "",
            "---",
            "_Evaluated over a synthetic population, simulated locally with the Flagsmith flag "
            "engine, no writes to Flagsmith._",
        ]
    )
    return "\n".join(lines) + "\n"
