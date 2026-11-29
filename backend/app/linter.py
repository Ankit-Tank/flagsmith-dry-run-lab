"""Preflight configuration and simulation-aware linter grounded in Flagsmith docs."""

from __future__ import annotations

from collections import Counter

from app.schemas import EnvironmentSnapshot, EvalRow, LintFinding, SankeyData

_WEIGHT_EPSILON = 1e-6


def lint_environment(snapshot: EnvironmentSnapshot) -> list[LintFinding]:
    """Inspect an EnvironmentSnapshot for verified static Flagsmith configuration hazards.

    Rules verified against docs.flagsmith.com experimentation/multivariate docs and
    flag_engine==11.1.2 (see docs/DECISIONS.md #11):
    - MISSING_VARIATION_KEY (error): variation option missing an explicit non-empty key.
    - RESERVED_CONTROL_KEY (error): variation key uses reserved 'control' identifier.
    - VARIATION_WEIGHTS_EXCEED_100 (error): sum of variation weights exceeds 100%.
    - FEWER_THAN_TWO_OUTCOMES (warn): multivariate flag has < 2 positive-weight outcomes.
    """
    findings: list[LintFinding] = []
    document = snapshot.raw_document

    for fs in document.get("feature_states") or []:
        if not isinstance(fs, dict):
            continue
        flag_name = str((fs.get("feature") or {}).get("name") or "")
        if not flag_name:
            continue

        mv_values = [
            mv for mv in (fs.get("multivariate_feature_state_values") or []) if isinstance(mv, dict)
        ]
        if not mv_values:
            continue

        total_variation_weight = 0.0
        positive_variation_outcomes = 0

        for idx, mv in enumerate(mv_values):
            option = mv.get("multivariate_feature_option") or {}
            raw_key = option.get("key") if isinstance(option, dict) else None
            weight = float(mv.get("percentage_allocation") or 0.0)
            total_variation_weight += weight
            if weight > 0.0:
                positive_variation_outcomes += 1

            if not isinstance(raw_key, str) or not raw_key.strip():
                findings.append(
                    LintFinding(
                        code="MISSING_VARIATION_KEY",
                        severity="error",
                        flag=flag_name,
                        message=(
                            f"Variation #{idx + 1} on '{flag_name}' is missing an explicit key; "
                            "Flagsmith experimentation silently records zero exposures without "
                            "a key."
                        ),
                        fix_hint=(
                            "Assign a unique non-empty key (e.g. 'variant_a') to every variation."
                        ),
                    )
                )
            elif raw_key.strip().lower() == "control":
                findings.append(
                    LintFinding(
                        code="RESERVED_CONTROL_KEY",
                        severity="error",
                        flag=flag_name,
                        message=(
                            f"Variation #{idx + 1} on '{flag_name}' uses reserved key 'control', "
                            "colliding with the flag's default control bucket."
                        ),
                        fix_hint=(
                            "Rename the variation key; 'control' is reserved for the baseline "
                            "value."
                        ),
                    )
                )

        if total_variation_weight > 100.0 + _WEIGHT_EPSILON:
            findings.append(
                LintFinding(
                    code="VARIATION_WEIGHTS_EXCEED_100",
                    severity="error",
                    flag=flag_name,
                    message=(
                        f"Variation weights on '{flag_name}' sum to {total_variation_weight:.2f}% "
                        "(> 100%), making trailing variations unreachable."
                    ),
                    fix_hint=(
                        "Reduce variation percentage allocations so their sum is <= 100%; "
                        "control automatically receives the remainder."
                    ),
                )
            )

        control_weight = max(0.0, 100.0 - total_variation_weight)
        total_outcomes = positive_variation_outcomes + (1 if control_weight > 0.0 else 0)
        if total_outcomes < 2:
            findings.append(
                LintFinding(
                    code="FEWER_THAN_TWO_OUTCOMES",
                    severity="warn",
                    flag=flag_name,
                    message=(
                        f"Multivariate flag '{flag_name}' has only {total_outcomes} outcome(s) "
                        "with positive traffic allocation."
                    ),
                    fix_hint=(
                        "Configure at least two outcomes > 0% (for example control and one "
                        "variation) to run a valid comparison."
                    ),
                )
            )

    return findings


def lint_simulation(
    snapshot: EnvironmentSnapshot,
    sankey_by_flag: dict[str, SankeyData],
    rows_by_flag: dict[str, list[EvalRow]],
) -> list[LintFinding]:
    """Combine static environment findings with simulation-aware checks."""
    findings = list(lint_environment(snapshot))

    for mv_flag in snapshot.multivariate_flags:
        flag_rows = rows_by_flag.get(mv_flag.name) or []
        total_users = len(flag_rows)
        if total_users == 0:
            continue

        exposed_total = sum(1 for row in flag_rows if row.enabled and row.variant_key != "control")
        seg_total_counts: Counter[str] = Counter()
        seg_exposed_counts: Counter[str] = Counter()

        for row in flag_rows:
            if row.matched_segment:
                seg_total_counts[row.matched_segment] += 1
                if row.enabled and row.variant_key != "control":
                    seg_exposed_counts[row.matched_segment] += 1

        for seg_name in sorted(seg_total_counts):
            seg_count = seg_total_counts[seg_name]
            total_share = (seg_count / total_users) * 100.0
            exposed_share = (
                (seg_exposed_counts[seg_name] / exposed_total) * 100.0
                if exposed_total > 0 and seg_exposed_counts[seg_name] > 0
                else 0.0
            )
            if total_share > 50.0 or exposed_share > 50.0:
                if total_share > 50.0:
                    basis = f"{total_share:.1f}% of total cohort traffic"
                else:
                    basis = f"{exposed_share:.1f}% of exposed experiment traffic"
                findings.append(
                    LintFinding(
                        code="OVERRIDE_DOMINATES_TRAFFIC",
                        severity="warn",
                        flag=mv_flag.name,
                        message=(
                            f"Segment override '{seg_name}' absorbs {basis} on '{mv_flag.name}' "
                            "(> 50% threshold)."
                        ),
                        fix_hint=(
                            "Confirm the override is intentional, or narrow/disable it in What-If "
                            "Lab to preserve the environment split."
                        ),
                    )
                )

        sankey = sankey_by_flag.get(mv_flag.name)
        if sankey and mv_flag.enabled:
            deviating = [
                (variant, dev) for variant, dev in sankey.deviation_pct.items() if abs(dev) > 2.0
            ]
            if deviating:
                top_variant, top_dev = max(deviating, key=lambda item: abs(item[1]))
                sankey_explained = any(
                    an.code == "DEVIATION_EXPLAINED_BY_OVERRIDE" and an.variant == top_variant
                    for an in sankey.anomalies
                )
                if seg_total_counts and sankey_explained:
                    seg_list = ", ".join(sorted(seg_total_counts))
                    findings.append(
                        LintFinding(
                            code="SPLIT_DEVIATION_HIGH",
                            severity="info",
                            flag=mv_flag.name,
                            message=(
                                f"Observed '{top_variant}' share on '{mv_flag.name}' deviates by "
                                f"{top_dev:+.2f} pp from target, driven by segment override(s): "
                                f"{seg_list}."
                            ),
                            fix_hint=(
                                "Disable the segment override in What-If Lab to inspect the pure "
                                "environment split."
                            ),
                        )
                    )
                else:
                    findings.append(
                        LintFinding(
                            code="SPLIT_DEVIATION_HIGH",
                            severity="warn",
                            flag=mv_flag.name,
                            message=(
                                f"Observed '{top_variant}' share on '{mv_flag.name}' deviates by "
                                f"{top_dev:+.2f} pp from target (> 2 pp) and no segment "
                                "override explains it (sample noise or small cohort)."
                            ),
                            fix_hint=(
                                "Increase cohort size or verify variation weight configuration."
                            ),
                        )
                    )

    return findings
