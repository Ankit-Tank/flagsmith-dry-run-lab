"""Population flow Sankey, N x N overlap matrix, and What-If diff analytics."""

from __future__ import annotations

from collections import Counter, defaultdict
from collections.abc import Sequence

from app.csv_cohort import neutralize_csv_cell
from app.schemas import (
    DiffResult,
    DiffSeverity,
    EnvironmentSnapshot,
    EvalRow,
    MigrationItem,
    MultivariateFlagSummary,
    OverlapCell,
    OverlapMatrix,
    SampleUser,
    SankeyAnomaly,
    SankeyData,
    SankeyLink,
    SankeyNode,
    SegmentImpact,
    SimUser,
    SimUserTraits,
)

NO_SEGMENT_LABEL = "No segment (split)"
UNSEGMENTED_LABEL = "Unsegmented"
_SPLIT_DEVIATION_THRESHOLD_PP = 2.0
_LARGE_OVERRIDE_TOTAL_PCT = 15.0
_LARGE_OVERRIDE_EXPOSED_PCT = 25.0
_HIGH_SHOCK_THRESHOLD_PCT = 30.0


def _safe_pct(numerator: int, denominator: int) -> float:
    if denominator <= 0:
        return 0.0
    return round((numerator / denominator) * 100.0, 2)


def group_rows_by_flag(rows: Sequence[EvalRow]) -> dict[str, list[EvalRow]]:
    """Group evaluation rows by flag name preserving user evaluation order."""
    grouped: dict[str, list[EvalRow]] = defaultdict(list)
    for row in rows:
        grouped[row.flag].append(row)
    return dict(grouped)


def _target_weights_for_flag(mv_flag: MultivariateFlagSummary) -> dict[str, float]:
    weights: dict[str, float] = {"control": round(mv_flag.control_weight, 2)}
    for variation in mv_flag.variations:
        weights[variation.key] = round(variation.weight, 2)
    return weights


def _build_flag_sankey(
    mv_flag: MultivariateFlagSummary,
    flag_rows: Sequence[EvalRow],
    total_users: int,
) -> SankeyData:
    target_weights = _target_weights_for_flag(mv_flag)
    variant_order: list[str] = list(target_weights.keys())

    if total_users == 0:
        observed_weights = {key: 0.0 for key in variant_order}
        deviation_pct = {key: round(0.0 - target_weights.get(key, 0.0), 2) for key in variant_order}
        return SankeyData(
            flag=mv_flag.name,
            total_users=0,
            nodes=[SankeyNode(id="cohort", label="Cohort (0)", level="cohort")],
            links=[],
            target_weights=target_weights,
            observed_weights=observed_weights,
            deviation_pct=deviation_pct,
            anomalies=[],
        )

    seg_counts: Counter[str] = Counter()
    seg_var_counts: Counter[tuple[str, str]] = Counter()
    var_counts: Counter[str] = Counter()
    seg_exposed_counts: Counter[str] = Counter()
    exposed_total = 0

    for row in flag_rows:
        seg_label = row.matched_segment if row.matched_segment else NO_SEGMENT_LABEL
        var_key = row.variant_key if row.enabled else "control"
        if var_key not in target_weights and var_key not in variant_order:
            variant_order.append(var_key)
        seg_counts[seg_label] += 1
        seg_var_counts[(seg_label, var_key)] += 1
        var_counts[var_key] += 1
        if row.enabled and var_key != "control":
            exposed_total += 1
            if row.matched_segment:
                seg_exposed_counts[row.matched_segment] += 1

    ordered_segments = sorted(
        seg_counts.keys(),
        key=lambda label: (1 if label == NO_SEGMENT_LABEL else 0, label),
    )

    nodes: list[SankeyNode] = [
        SankeyNode(id="cohort", label=f"Cohort ({total_users})", level="cohort")
    ]
    for seg_label in ordered_segments:
        nodes.append(SankeyNode(id=f"segment:{seg_label}", label=seg_label, level="segment"))
    for var_key in variant_order:
        if var_counts.get(var_key, 0) > 0:
            nodes.append(SankeyNode(id=f"variant:{var_key}", label=var_key, level="variant"))

    links: list[SankeyLink] = []
    for seg_label in ordered_segments:
        links.append(
            SankeyLink(
                source="cohort",
                target=f"segment:{seg_label}",
                value=seg_counts[seg_label],
            )
        )
    for seg_label in ordered_segments:
        for var_key in variant_order:
            count = seg_var_counts.get((seg_label, var_key), 0)
            if count > 0:
                links.append(
                    SankeyLink(
                        source=f"segment:{seg_label}",
                        target=f"variant:{var_key}",
                        value=count,
                    )
                )

    observed_weights = {
        var_key: _safe_pct(var_counts.get(var_key, 0), total_users) for var_key in variant_order
    }
    deviation_pct = {
        var_key: round(observed_weights[var_key] - target_weights.get(var_key, 0.0), 2)
        for var_key in variant_order
    }

    override_segments = [s for s in ordered_segments if s != NO_SEGMENT_LABEL]
    anomalies: list[SankeyAnomaly] = []

    for seg_name in override_segments:
        seg_total_pct = _safe_pct(seg_counts[seg_name], total_users)
        seg_exposed_pct = _safe_pct(seg_exposed_counts[seg_name], exposed_total)
        if (
            seg_total_pct >= _LARGE_OVERRIDE_TOTAL_PCT
            or seg_exposed_pct >= _LARGE_OVERRIDE_EXPOSED_PCT
        ):
            anomalies.append(
                SankeyAnomaly(
                    code="OVERRIDE_LARGE_SHARE",
                    segment=seg_name,
                    message=(
                        f"Override '{seg_name}' captures {seg_total_pct:.2f}% of cohort "
                        f"({seg_exposed_pct:.2f}% of exposed traffic)."
                    ),
                )
            )

    if mv_flag.enabled:
        no_segment_total = seg_counts.get(NO_SEGMENT_LABEL, 0)
        for var_key in variant_order:
            dev = deviation_pct[var_key]
            if abs(dev) <= _SPLIT_DEVIATION_THRESHOLD_PP:
                continue
            # Only attribute the deviation to overrides when users *outside* every override
            # land within tolerance of the configured split; otherwise the gap is not
            # (fully) explained by overrides and is reported as noise / unexplained.
            if override_segments and no_segment_total > 0:
                residual = _safe_pct(
                    seg_var_counts.get((NO_SEGMENT_LABEL, var_key), 0), no_segment_total
                ) - target_weights.get(var_key, 0.0)
                explained = abs(residual) <= _SPLIT_DEVIATION_THRESHOLD_PP
            else:
                explained = bool(override_segments)
            if explained:
                anomalies.append(
                    SankeyAnomaly(
                        code="DEVIATION_EXPLAINED_BY_OVERRIDE",
                        variant=var_key,
                        segment=override_segments[0],
                        message=(
                            f"'{var_key}' deviates {dev:+.2f} pp from target; users outside "
                            f"the override(s) ({', '.join(override_segments)}) match the "
                            "configured split."
                        ),
                    )
                )
            else:
                anomalies.append(
                    SankeyAnomaly(
                        code="DEVIATION_SAMPLE_NOISE",
                        variant=var_key,
                        message=(
                            f"'{var_key}' deviates {dev:+.2f} pp from target and is not "
                            "explained by segment overrides (sample noise or small cohort)."
                        ),
                    )
                )

    return SankeyData(
        flag=mv_flag.name,
        total_users=total_users,
        nodes=nodes,
        links=links,
        target_weights=target_weights,
        observed_weights=observed_weights,
        deviation_pct=deviation_pct,
        anomalies=anomalies,
    )


def build_sankey(
    snapshot: EnvironmentSnapshot,
    rows_by_flag: dict[str, list[EvalRow]],
    total_users: int,
) -> dict[str, SankeyData]:
    """Build Sankey data for every multivariate flag in the environment snapshot."""
    return {
        mv_flag.name: _build_flag_sankey(
            mv_flag=mv_flag,
            flag_rows=rows_by_flag.get(mv_flag.name) or [],
            total_users=total_users,
        )
        for mv_flag in snapshot.multivariate_flags
    }


def _safe_sample_traits(traits: SimUserTraits) -> SimUserTraits:
    raw = traits.model_dump()
    sanitized = {
        key: (neutralize_csv_cell(val) if isinstance(val, str) else val) for key, val in raw.items()
    }
    return SimUserTraits.model_validate(sanitized)


def build_overlap_matrix(
    snapshot: EnvironmentSnapshot,
    rows_by_flag: dict[str, list[EvalRow]],
    users: Sequence[SimUser],
    threshold: float = 15.0,
) -> OverlapMatrix:
    """Compute the symmetric N x N non-control exposure overlap matrix."""
    mv_flags = [mv.name for mv in snapshot.multivariate_flags]
    total_users = len(users)
    if not mv_flags:
        return OverlapMatrix(flags=[], cells={}, threshold=threshold)

    user_variants: dict[str, dict[str, str]] = {user.identifier: {} for user in users}
    exposed_sets: dict[str, set[str]] = {flag_name: set() for flag_name in mv_flags}

    for flag_name in mv_flags:
        for row in rows_by_flag.get(flag_name) or []:
            variant_label = row.variant_key if row.enabled else "control"
            if row.identifier in user_variants:
                user_variants[row.identifier][flag_name] = variant_label
            if row.enabled and row.variant_key != "control":
                exposed_sets[flag_name].add(row.identifier)

    cells: dict[str, dict[str, OverlapCell]] = {flag_a: {} for flag_a in mv_flags}

    for i, flag_a in enumerate(mv_flags):
        for j in range(i, len(mv_flags)):
            flag_b = mv_flags[j]
            if i == j:
                colliding_ids = exposed_sets[flag_a]
                is_risk = False
            else:
                colliding_ids = exposed_sets[flag_a] & exposed_sets[flag_b]
                pct = _safe_pct(len(colliding_ids), total_users)
                is_risk = pct > threshold

            count = len(colliding_ids)
            pct = _safe_pct(count, total_users)

            samples: list[SampleUser] = []
            if count > 0:
                for user in users:
                    if user.identifier in colliding_ids:
                        samples.append(
                            SampleUser(
                                identifier=neutralize_csv_cell(user.identifier),
                                traits=_safe_sample_traits(user.traits),
                                assigned_variants=dict(user_variants.get(user.identifier) or {}),
                            )
                        )
                        if len(samples) >= 5:
                            break

            cell = OverlapCell(pct=pct, count=count, risk=is_risk, sample_users=samples)
            cells[flag_a][flag_b] = cell
            if i != j:
                cells[flag_b][flag_a] = cell.model_copy(deep=True)

    return OverlapMatrix(flags=mv_flags, cells=cells, threshold=threshold)


def _diff_severity(impacted_pct: float) -> DiffSeverity:
    if impacted_pct < 10.0:
        return "Low"
    if impacted_pct <= 30.0:
        return "Moderate"
    return "High"


def _eval_state_label(row: EvalRow) -> str:
    return row.variant_key if row.enabled else "disabled"


def compute_diff(
    snapshot: EnvironmentSnapshot,
    users: Sequence[SimUser],
    baseline_rows: Sequence[EvalRow],
    draft_rows: Sequence[EvalRow],
    user_segments: dict[str, list[str]],
    overlap_threshold: float = 15.0,
    timing_ms: float = 0.0,
) -> DiffResult:
    """Compute blast radius, migrations, segment shock, and overlap shift."""
    total_users = len(users)
    base_by_flag = group_rows_by_flag(baseline_rows)
    draft_by_flag = group_rows_by_flag(draft_rows)

    flag_names = [feature.name for feature in snapshot.features]
    impacted_user_ids: set[str] = set()
    migration_counts: Counter[tuple[str, str, str]] = Counter()

    for flag_name in flag_names:
        base_flag_rows = base_by_flag.get(flag_name) or []
        draft_flag_rows = draft_by_flag.get(flag_name) or []
        if not base_flag_rows or not draft_flag_rows:
            continue

        if len(base_flag_rows) == len(draft_flag_rows) == total_users and all(
            b.identifier == d.identifier
            for b, d in zip(base_flag_rows, draft_flag_rows, strict=True)
        ):
            paired_rows = zip(base_flag_rows, draft_flag_rows, strict=True)
        else:
            draft_by_id = {row.identifier: row for row in draft_flag_rows}
            paired_rows = (
                (base_row, draft_by_id[base_row.identifier])
                for base_row in base_flag_rows
                if base_row.identifier in draft_by_id
            )

        for base_row, draft_row in paired_rows:
            if (base_row.enabled, base_row.variant_key) != (
                draft_row.enabled,
                draft_row.variant_key,
            ):
                impacted_user_ids.add(base_row.identifier)
                migration_counts[
                    (flag_name, _eval_state_label(base_row), _eval_state_label(draft_row))
                ] += 1

    impacted_users = len(impacted_user_ids)
    impacted_pct = _safe_pct(impacted_users, total_users)
    severity = _diff_severity(impacted_pct)

    migrations = [
        MigrationItem(flag=flag, from_variant=from_v, to_variant=to_v, count=count)
        for (flag, from_v, to_v), count in sorted(migration_counts.items())
    ]

    seg_totals: Counter[str] = Counter()
    seg_impacted: Counter[str] = Counter()
    segment_names = [seg.name for seg in snapshot.segments]
    for seg_name in segment_names:
        seg_totals[seg_name] = 0
        seg_impacted[seg_name] = 0

    unsegmented_total = 0
    unsegmented_impacted = 0

    for user in users:
        uid = user.identifier
        matched = user_segments.get(uid) or []
        is_impacted = uid in impacted_user_ids
        if not matched:
            unsegmented_total += 1
            if is_impacted:
                unsegmented_impacted += 1
        else:
            for seg_name in matched:
                seg_totals[seg_name] += 1
                if is_impacted:
                    seg_impacted[seg_name] += 1

    segment_breakdown: list[SegmentImpact] = []
    for seg_name in sorted(seg_totals.keys()):
        seg_total = seg_totals[seg_name]
        seg_imp = seg_impacted[seg_name]
        seg_pct = _safe_pct(seg_imp, seg_total)
        segment_breakdown.append(
            SegmentImpact(
                segment=seg_name,
                total_users=seg_total,
                impacted_users=seg_imp,
                impacted_pct=seg_pct,
                high_shock=seg_pct > _HIGH_SHOCK_THRESHOLD_PCT,
            )
        )

    if unsegmented_total > 0:
        unseg_pct = _safe_pct(unsegmented_impacted, unsegmented_total)
        segment_breakdown.append(
            SegmentImpact(
                segment=UNSEGMENTED_LABEL,
                total_users=unsegmented_total,
                impacted_users=unsegmented_impacted,
                impacted_pct=unseg_pct,
                high_shock=unseg_pct > _HIGH_SHOCK_THRESHOLD_PCT,
            )
        )

    overlap_before = build_overlap_matrix(
        snapshot=snapshot,
        rows_by_flag=base_by_flag,
        users=users,
        threshold=overlap_threshold,
    )
    overlap_after = build_overlap_matrix(
        snapshot=snapshot,
        rows_by_flag=draft_by_flag,
        users=users,
        threshold=overlap_threshold,
    )

    return DiffResult(
        snapshot_id=snapshot.snapshot_id,
        impacted_users=impacted_users,
        impacted_pct=impacted_pct,
        severity=severity,
        migrations=migrations,
        segment_breakdown=segment_breakdown,
        overlap_before=overlap_before,
        overlap_after=overlap_after,
        timing_ms=round(timing_ms, 2),
    )
