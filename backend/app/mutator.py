"""In-memory What-If draft mutator for Flagsmith environment documents."""

from __future__ import annotations

import copy
import math
from typing import Any

from app.errors import AppError
from app.schemas import DraftChange


def _extract_variation_key(option: dict[str, Any], index: int) -> str:
    raw_key = option.get("key")
    if isinstance(raw_key, str) and raw_key.strip():
        return raw_key
    raw_val = option.get("value")
    if raw_val is not None and str(raw_val).strip():
        return str(raw_val)
    return f"variation_{index + 1}"


def normalize_variation_weights(weights: dict[str, float]) -> dict[str, float]:
    """Auto-normalize variation weights so their sum never exceeds 100.0.

    Per verified Flagsmith multivariate semantics (docs/DECISIONS.md #8 & #11):
    - Control receives the remainder `100.0 - sum(variation_weights)`.
    - If all weights are 0, every variation stays 0.0 (control = 100.0).
    - If total <= 100.0, weights are preserved (control = remainder).
    - If total > 100.0, weights are proportionally scaled to sum to 100.0 (control = 0.0).
    """
    if not weights:
        return {}

    for key, val in weights.items():
        if not math.isfinite(val) or val < 0.0:
            raise AppError(
                status_code=422,
                code="invalid_variation_weight",
                message=f"Variation '{key}' weight must be a finite number >= 0.",
                hint="Provide non-negative percentage weights.",
            )

    total = sum(weights.values())
    if total == 0.0:
        return {key: 0.0 for key in weights}

    if total <= 100.0:
        rounded = {key: round(float(val), 4) for key, val in weights.items()}
        rounded_sum = sum(rounded.values())
        if rounded_sum > 100.0:
            largest_key = max(rounded, key=lambda k: rounded[k])
            others = sum(v for k, v in rounded.items() if k != largest_key)
            rounded[largest_key] = max(0.0, round(100.0 - others, 4))
        return rounded

    scale = 100.0 / total
    scaled = {key: round(float(val) * scale, 4) for key, val in weights.items()}
    diff = round(100.0 - sum(scaled.values()), 4)
    if diff != 0.0:
        largest_key = max(scaled, key=lambda k: scaled[k])
        scaled[largest_key] = max(0.0, round(scaled[largest_key] + diff, 4))
    return scaled


def apply_draft(
    document: dict[str, Any],
    draft: dict[str, DraftChange],
) -> dict[str, Any]:
    """Apply in-memory draft edits to a deep copy of a Flagsmith environment document.

    Never mutates the input document. Rejects unknown flags, unknown variation
    keys, and unknown segments with structured AppError exceptions.
    """
    mutated = copy.deepcopy(document)
    if not draft:
        return mutated

    feature_states: dict[str, dict[str, Any]] = {}
    for fs in mutated.get("feature_states") or []:
        if not isinstance(fs, dict):
            continue
        flag_name = (fs.get("feature") or {}).get("name")
        if isinstance(flag_name, str) and flag_name:
            feature_states[flag_name] = fs

    raw_segments: list[dict[str, Any]] = [
        seg for seg in (mutated.get("project") or {}).get("segments") or [] if isinstance(seg, dict)
    ]

    for flag_name, change in draft.items():
        fs = feature_states.get(flag_name)
        if fs is None:
            raise AppError(
                status_code=422,
                code="unknown_flag",
                message=f"Unknown flag '{flag_name}' in draft.",
                hint="Check /sync features for valid flag names.",
            )

        if change.enabled is not None:
            fs["enabled"] = bool(change.enabled)

        if change.variation_weights is not None:
            mv_values = fs.get("multivariate_feature_state_values") or []
            if not mv_values:
                raise AppError(
                    status_code=422,
                    code="unknown_variation_key",
                    message=f"Flag '{flag_name}' has no multivariate variations to reweight.",
                    hint="Only multivariate flags support variation_weights edits.",
                )

            key_to_mv: dict[str, dict[str, Any]] = {}
            ordered_weights: dict[str, float] = {}
            for idx, mv in enumerate(mv_values):
                if not isinstance(mv, dict):
                    continue
                option = mv.get("multivariate_feature_option") or {}
                var_key = _extract_variation_key(option, idx)
                key_to_mv[var_key] = mv
                ordered_weights[var_key] = float(mv.get("percentage_allocation") or 0.0)

            for req_key, req_weight in change.variation_weights.items():
                if req_key not in key_to_mv:
                    hint = (
                        "Control receives the remaining percentage (100 - sum of variations) "
                        "automatically."
                        if req_key.strip().lower() == "control"
                        else f"Available variations for '{flag_name}': {', '.join(key_to_mv)}."
                    )
                    raise AppError(
                        status_code=422,
                        code="unknown_variation_key",
                        message=f"Unknown variation key '{req_key}' for flag '{flag_name}'.",
                        hint=hint,
                    )
                ordered_weights[req_key] = float(req_weight)

            normalized = normalize_variation_weights(ordered_weights)
            for var_key, mv in key_to_mv.items():
                mv["percentage_allocation"] = normalized[var_key]

        if change.segment_overrides is not None:
            for seg_ref, should_enable in change.segment_overrides.items():
                matched_seg = _find_segment(raw_segments, seg_ref)
                if matched_seg is None:
                    raise AppError(
                        status_code=422,
                        code="unknown_segment",
                        message=f"Unknown segment '{seg_ref}' in draft for flag '{flag_name}'.",
                        hint="Use a valid segment name or segment ID from /sync.",
                    )

                seg_feature_states = matched_seg.get("feature_states") or []
                has_override = any(
                    isinstance(seg_fs, dict)
                    and (seg_fs.get("feature") or {}).get("name") == flag_name
                    for seg_fs in seg_feature_states
                )
                if not has_override:
                    seg_name = str(matched_seg.get("name") or seg_ref)
                    raise AppError(
                        status_code=422,
                        code="unknown_segment_override",
                        message=(
                            f"Segment '{seg_name}' has no override configured for flag "
                            f"'{flag_name}'."
                        ),
                        hint="Only existing segment overrides for this flag can be toggled.",
                    )

                if not should_enable:
                    matched_seg["feature_states"] = [
                        seg_fs
                        for seg_fs in seg_feature_states
                        if not (
                            isinstance(seg_fs, dict)
                            and (seg_fs.get("feature") or {}).get("name") == flag_name
                        )
                    ]

    return mutated


def _find_segment(segments: list[dict[str, Any]], seg_ref: str) -> dict[str, Any] | None:
    for seg in segments:
        if str(seg.get("name") or "") == seg_ref:
            return seg
        seg_id = seg.get("id")
        if seg_id is not None and str(seg_id) == seg_ref:
            return seg
    return None
