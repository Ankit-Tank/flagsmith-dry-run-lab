"""Tests for in-memory What-If draft mutator and weight auto-normalization."""

from __future__ import annotations

import copy
from typing import Any

import pytest
from app.errors import AppError
from app.mutator import apply_draft, normalize_variation_weights
from app.schemas import DraftChange


def test_apply_draft_does_not_mutate_original_snapshot(
    sandbox_document: dict[str, Any],
) -> None:
    original = copy.deepcopy(sandbox_document)
    mutated = apply_draft(
        sandbox_document,
        {
            "checkout_flow": DraftChange(
                enabled=False,
                variation_weights={"variant_a": 40.0, "variant_b": 30.0},
                segment_overrides={"enterprise_users": False},
            )
        },
    )
    assert sandbox_document == original
    assert mutated != original


def test_weight_normalization_edge_cases() -> None:
    # All zero -> all variations 0.0 (control gets 100.0).
    assert normalize_variation_weights({"variant_a": 0.0, "variant_b": 0.0}) == {
        "variant_a": 0.0,
        "variant_b": 0.0,
    }

    # Sum <= 100 -> preserved as-is (control gets remainder).
    assert normalize_variation_weights({"variant_a": 35.0, "variant_b": 25.0}) == {
        "variant_a": 35.0,
        "variant_b": 25.0,
    }

    # Sum > 100 -> proportionally scaled to <= 100.0.
    scaled = normalize_variation_weights({"variant_a": 80.0, "variant_b": 40.0})
    assert sum(scaled.values()) == pytest.approx(100.0, abs=1e-4)
    assert scaled["variant_a"] == pytest.approx(66.6667, abs=1e-4)
    assert scaled["variant_b"] == pytest.approx(33.3333, abs=1e-4)

    # Single variation under and over 100.
    assert normalize_variation_weights({"variant_a": 75.0}) == {"variant_a": 75.0}
    assert normalize_variation_weights({"variant_a": 150.0}) == {"variant_a": 100.0}


def test_apply_draft_partial_weight_update_and_single_variation(
    sandbox_document: dict[str, Any],
) -> None:
    mutated = apply_draft(
        sandbox_document,
        {
            "checkout_flow": DraftChange(variation_weights={"variant_a": 90.0}),
            "onboarding_tour": DraftChange(variation_weights={"variant_a": 0.0}),
        },
    )
    fs_by_name = {fs["feature"]["name"]: fs for fs in mutated["feature_states"]}
    checkout_weights = {
        mv["multivariate_feature_option"]["key"]: mv["percentage_allocation"]
        for mv in fs_by_name["checkout_flow"]["multivariate_feature_state_values"]
    }
    # variant_a=90 + existing variant_b=25 = 115 -> scaled to 100.
    assert sum(checkout_weights.values()) <= 100.0
    assert checkout_weights["variant_a"] == pytest.approx(78.2609, abs=1e-3)
    assert checkout_weights["variant_b"] == pytest.approx(21.7391, abs=1e-3)

    onboarding_weights = {
        mv["multivariate_feature_option"]["key"]: mv["percentage_allocation"]
        for mv in fs_by_name["onboarding_tour"]["multivariate_feature_state_values"]
    }
    assert onboarding_weights == {"variant_a": 0.0}


def test_apply_draft_segment_override_by_name_and_id(
    sandbox_document: dict[str, Any],
) -> None:
    # Disable enterprise_users (id=101) by ID string on checkout_flow.
    mutated = apply_draft(
        sandbox_document,
        {"checkout_flow": DraftChange(segment_overrides={"101": False})},
    )
    seg_by_name = {s["name"]: s for s in mutated["project"]["segments"]}
    assert seg_by_name["enterprise_users"]["feature_states"] == []

    # Keeping override active with True preserves it.
    kept = apply_draft(
        sandbox_document,
        {"checkout_flow": DraftChange(segment_overrides={"enterprise_users": True})},
    )
    kept_seg = {s["name"]: s for s in kept["project"]["segments"]}
    assert len(kept_seg["enterprise_users"]["feature_states"]) == 1


def test_apply_draft_rejects_unknown_flag_variation_and_segment(
    sandbox_document: dict[str, Any],
) -> None:
    with pytest.raises(AppError) as flag_err:
        apply_draft(sandbox_document, {"nonexistent_flag": DraftChange(enabled=True)})
    assert flag_err.value.code == "unknown_flag"

    with pytest.raises(AppError) as var_err:
        apply_draft(
            sandbox_document,
            {"checkout_flow": DraftChange(variation_weights={"control": 50.0})},
        )
    assert var_err.value.code == "unknown_variation_key"

    with pytest.raises(AppError) as non_mv_err:
        apply_draft(
            sandbox_document,
            {"dark_mode_v2": DraftChange(variation_weights={"variant_a": 50.0})},
        )
    assert non_mv_err.value.code == "unknown_variation_key"

    with pytest.raises(AppError) as seg_err:
        apply_draft(
            sandbox_document,
            {"checkout_flow": DraftChange(segment_overrides={"unknown_seg": False})},
        )
    assert seg_err.value.code == "unknown_segment"

    with pytest.raises(AppError) as override_err:
        apply_draft(
            sandbox_document,
            {"checkout_flow": DraftChange(segment_overrides={"beta_testers": False})},
        )
    assert override_err.value.code == "unknown_segment_override"
