"""Wrapper around Flagsmith's local flag engine (`flagsmith` + `flagsmith-flag-engine`)."""

from __future__ import annotations

import copy
import re
import time
from collections.abc import Sequence
from typing import Any

from flag_engine.engine import get_evaluation_result
from flag_engine.segments import constants as segment_constants
from flagsmith.mappers import (
    map_environment_document_to_context,
    map_environment_document_to_identity_overrides_segments,
)
from flagsmith.types import SDKEvaluationContext

from app.cohort import generate_cohort
from app.schemas import CohortSpec, EnvironmentSnapshot, EvalRow, SimUser

_KNOWN_RULE_TYPES: frozenset[str] = frozenset(
    {
        segment_constants.ALL_RULE,
        segment_constants.ANY_RULE,
        segment_constants.NONE_RULE,
    }
)

_KNOWN_OPERATORS: frozenset[str] = frozenset(
    {
        segment_constants.EQUAL,
        segment_constants.GREATER_THAN,
        segment_constants.LESS_THAN,
        segment_constants.LESS_THAN_INCLUSIVE,
        segment_constants.CONTAINS,
        segment_constants.GREATER_THAN_INCLUSIVE,
        segment_constants.NOT_CONTAINS,
        segment_constants.NOT_EQUAL,
        segment_constants.REGEX,
        segment_constants.PERCENTAGE_SPLIT,
        segment_constants.MODULO,
        segment_constants.IS_SET,
        segment_constants.IS_NOT_SET,
        segment_constants.IN,
    }
)


def _is_valid_condition_value(operator: str, value: str) -> bool:
    if operator == segment_constants.REGEX:
        try:
            re.compile(value)
        except re.error:
            return False
    elif operator == segment_constants.MODULO:
        try:
            divisor_part, _remainder_part = value.split("|")
            if float(divisor_part) == 0.0:
                return False
        except ValueError:
            return True  # flag_engine safely returns False on non-split/non-float strings
    return True


def _sanitize_rules(rules: list[dict[str, Any]]) -> list[dict[str, Any]]:
    sanitized: list[dict[str, Any]] = []
    for rule in rules:
        if not isinstance(rule, dict):
            continue
        rule_type = rule.get("type")
        if rule_type not in _KNOWN_RULE_TYPES:
            continue

        clean_conditions: list[dict[str, Any]] = []
        for cond in rule.get("conditions") or []:
            if not isinstance(cond, dict):
                continue
            operator = cond.get("operator")
            raw_val = str(cond.get("value") if cond.get("value") is not None else "")
            if operator not in _KNOWN_OPERATORS or not _is_valid_condition_value(operator, raw_val):
                # Replace unknown/invalid operator with an unsatisfiable condition so ALL/ANY/NONE
                # segments evaluate safely without crashing.
                clean_conditions.append(
                    {
                        "property_": "__unsupported_operator__",
                        "operator": segment_constants.IS_SET,
                        "value": "",
                    }
                )
            else:
                clean_conditions.append(
                    {
                        "property_": cond.get("property_") or "",
                        "operator": operator,
                        "value": raw_val,
                    }
                )

        sanitized.append(
            {
                "type": rule_type,
                "conditions": clean_conditions,
                "rules": _sanitize_rules(rule.get("rules") or []),
            }
        )
    return sanitized


def _prepare_sanitized_document(raw_document: dict[str, Any]) -> dict[str, Any]:
    doc = copy.deepcopy(raw_document)
    doc.setdefault("api_key", "dry-run-lab")
    doc.setdefault("name", "Environment")
    doc.setdefault("feature_states", [])
    doc.setdefault("identity_overrides", [])
    project = doc.setdefault("project", {})
    segments = project.setdefault("segments", [])
    for seg in segments:
        if isinstance(seg, dict):
            seg["rules"] = _sanitize_rules(seg.get("rules") or [])
    return doc


def _build_variation_lookup(
    raw_document: dict[str, Any],
) -> tuple[dict[str, dict[str, str]], dict[str, Any]]:
    """Map (flag_name -> {serialized_value: variation_key}) and default control values."""
    variation_lookup: dict[str, dict[str, str]] = {}
    control_values: dict[str, Any] = {}

    for fs in raw_document.get("feature_states") or []:
        if not isinstance(fs, dict):
            continue
        flag_name = (fs.get("feature") or {}).get("name")
        if not isinstance(flag_name, str) or not flag_name:
            continue
        control_values[flag_name] = fs.get("feature_state_value")

        value_to_key: dict[str, str] = {}
        for idx, mv in enumerate(fs.get("multivariate_feature_state_values") or []):
            if not isinstance(mv, dict):
                continue
            option = mv.get("multivariate_feature_option") or {}
            key = option.get("key") or option.get("value") or f"variation_{idx + 1}"
            val = option.get("value")
            if val is not None:
                value_to_key[str(val)] = str(key)
        variation_lookup[flag_name] = value_to_key

    return variation_lookup, control_values


def _extract_matched_segment(reason: str) -> str | None:
    prefix = "TARGETING_MATCH; segment="
    if reason.startswith(prefix):
        segment_name = reason[len(prefix) :].strip()
        return segment_name or None
    return None


def _resolve_variant_key(
    flag_name: str,
    enabled: bool,
    value: Any,
    engine_variant: str | None,
    variation_lookup: dict[str, dict[str, str]],
    control_values: dict[str, Any],
) -> str:
    if not enabled:
        return "control"
    if engine_variant:
        return engine_variant

    flag_variations = variation_lookup.get(flag_name)
    if flag_variations and value is not None:
        val_str = str(value)
        if val_str in flag_variations and value != control_values.get(flag_name):
            return flag_variations[val_str]
    return "control"


def _build_base_context(raw_document: dict[str, Any]) -> SDKEvaluationContext:
    sanitized_doc = _prepare_sanitized_document(raw_document)
    base_context = map_environment_document_to_context(sanitized_doc)  # type: ignore[arg-type]

    if sanitized_doc.get("identity_overrides"):
        override_segments = map_environment_document_to_identity_overrides_segments(
            sanitized_doc  # type: ignore[arg-type]
        )
        segments_map = dict(base_context.get("segments") or {})
        for identifier, seg_ctx in override_segments.items():
            segments_map[f"identity_override:{identifier}"] = seg_ctx
        base_context = {**base_context, "segments": segments_map}

    return base_context


def _compile_snapshot_eval(
    snapshot: EnvironmentSnapshot,
) -> tuple[SDKEvaluationContext, dict[str, dict[str, str]], dict[str, Any]]:
    cached = getattr(snapshot, "_compiled_eval", None)
    if cached is not None:
        return cached  # type: ignore[no-any-return]
    base_context = _build_base_context(snapshot.raw_document)
    variation_lookup, control_values = _build_variation_lookup(snapshot.raw_document)
    compiled = (base_context, variation_lookup, control_values)
    snapshot._compiled_eval = compiled
    return compiled


def _user_traits_dict(user: SimUser) -> dict[str, Any]:
    traits = user.traits
    payload: dict[str, Any] = {}
    if traits.country is not None:
        payload["country"] = traits.country
    if traits.plan is not None:
        payload["plan"] = traits.plan
    if traits.device is not None:
        payload["device"] = traits.device
    if traits.app_version is not None:
        payload["app_version"] = traits.app_version
    if traits.account_age_days is not None:
        payload["account_age_days"] = traits.account_age_days
    extra = getattr(traits, "model_extra", None)
    if extra:
        payload.update(extra)
    return payload


def evaluate_cohort_with_segments(
    snapshot: EnvironmentSnapshot,
    users: Sequence[SimUser],
    flags: Sequence[str] | None = None,
) -> tuple[list[EvalRow], dict[str, list[str]]]:
    """Evaluate a synthetic population and also return matched segment names per user."""
    base_context, variation_lookup, control_values = _compile_snapshot_eval(snapshot)
    env_ctx = base_context["environment"]
    features_ctx = base_context["features"]
    segments_ctx = base_context.get("segments")

    if flags is not None:
        target_flags = tuple(flags)
    else:
        target_flags = tuple(feature.name for feature in snapshot.features)

    rows: list[EvalRow] = []
    rows_append = rows.append
    user_segments: dict[str, list[str]] = {}
    eval_fn = get_evaluation_result

    for user in users:
        uid = user.identifier
        identity_context: SDKEvaluationContext = {
            "environment": env_ctx,
            "features": features_ctx,
            "segments": segments_ctx,
            "identity": {
                "identifier": uid,
                "traits": _user_traits_dict(user),
            },
        }
        result = eval_fn(identity_context)
        flag_results = result.get("flags") or {}
        user_segments[uid] = [
            str(seg["name"])
            for seg in (result.get("segments") or ())
            if isinstance(seg, dict) and seg.get("name")
        ]

        for flag_name in target_flags:
            flag_res = flag_results.get(flag_name)
            if flag_res is None:
                rows_append(
                    EvalRow.model_construct(
                        identifier=uid,
                        flag=flag_name,
                        enabled=False,
                        variant_key="control",
                        value=None,
                        reason="MISSING_FLAG",
                        matched_segment=None,
                    )
                )
                continue

            enabled = bool(flag_res.get("enabled", False))
            value = flag_res.get("value")
            reason = str(flag_res.get("reason") or "DEFAULT")
            matched_segment = _extract_matched_segment(reason)
            variant_key = _resolve_variant_key(
                flag_name=flag_name,
                enabled=enabled,
                value=value,
                engine_variant=flag_res.get("variant"),
                variation_lookup=variation_lookup,
                control_values=control_values,
            )

            rows_append(
                EvalRow.model_construct(
                    identifier=uid,
                    flag=flag_name,
                    enabled=enabled,
                    variant_key=variant_key,
                    value=value,
                    reason=reason,
                    matched_segment=matched_segment,
                )
            )

    return rows, user_segments


def evaluate_cohort(
    snapshot: EnvironmentSnapshot,
    users: Sequence[SimUser],
    flags: Sequence[str] | None = None,
) -> list[EvalRow]:
    """Evaluate a synthetic population against a cached EnvironmentSnapshot.

    Converts the environment document to the engine's EvaluationContext once per
    call, then evaluates every user locally with flag_engine.get_evaluation_result.
    """
    rows, _ = evaluate_cohort_with_segments(snapshot, users, flags=flags)
    return rows


def benchmark_evaluate(
    snapshot: EnvironmentSnapshot,
    size: int = 1000,
    seed: int = 42,
) -> dict[str, Any]:
    """Measure local cohort evaluation speed for tests and diagnostics."""
    users = generate_cohort(CohortSpec(size=size, seed=seed, profile="default"))
    start = time.perf_counter()
    rows = evaluate_cohort(snapshot, users)
    elapsed_ms = (time.perf_counter() - start) * 1000.0
    return {
        "elapsed_ms": round(elapsed_ms, 2),
        "users": len(users),
        "rows": len(rows),
    }
