"""Tests for synthetic population determinism, bounds, and trait correlations."""

from __future__ import annotations

import pytest
import semver
from app.cohort import generate_cohort
from app.schemas import CohortSpec
from pydantic import ValidationError


def test_cohort_determinism() -> None:
    spec = CohortSpec(size=500, seed=123, profile="default")
    first = generate_cohort(spec)
    second = generate_cohort(spec)

    assert len(first) == 500
    assert first == second
    assert first[0].identifier == "user_123_0"
    assert first[499].identifier == "user_123_499"


def test_cohort_size_bounds() -> None:
    assert CohortSpec(size=100, seed=1).size == 100
    assert CohortSpec(size=25000, seed=1).size == 25000

    with pytest.raises(ValidationError):
        CohortSpec(size=99, seed=1)
    with pytest.raises(ValidationError):
        CohortSpec(size=25001, seed=1)


def test_cohort_trait_types_and_semver() -> None:
    users = generate_cohort(CohortSpec(size=300, seed=9, profile="mobile_heavy"))
    for user in users:
        assert user.identifier.startswith("user_9_")
        assert user.traits.account_age_days >= 1
        parsed = semver.Version.parse(user.traits.app_version)
        assert parsed.major >= 2


def test_cohort_trait_correlations() -> None:
    default_users = generate_cohort(CohortSpec(size=2000, seed=42, profile="default"))
    ent_users = generate_cohort(CohortSpec(size=2000, seed=42, profile="enterprise_heavy"))
    mob_users = generate_cohort(CohortSpec(size=2000, seed=42, profile="mobile_heavy"))

    tier1_india = {"IN-BLR", "IN-BOM", "IN-DEL"}

    ent_subset = [u for u in default_users if u.traits.plan == "enterprise"]
    free_subset = [u for u in default_users if u.traits.plan == "free"]

    ent_ios_rate = sum(u.traits.device == "ios" for u in ent_subset) / len(ent_subset)
    free_ios_rate = sum(u.traits.device == "ios" for u in free_subset) / len(free_subset)
    assert ent_ios_rate > free_ios_rate + 0.2

    ent_india_rate = sum(u.traits.country in tier1_india for u in ent_subset) / len(ent_subset)
    free_india_rate = sum(u.traits.country in tier1_india for u in free_subset) / len(free_subset)
    assert ent_india_rate > free_india_rate + 0.2

    ent_profile_share = sum(u.traits.plan == "enterprise" for u in ent_users) / len(ent_users)
    def_profile_share = sum(u.traits.plan == "enterprise" for u in default_users) / len(
        default_users
    )
    assert ent_profile_share > def_profile_share + 0.2

    mob_share = sum(u.traits.device in {"ios", "android"} for u in mob_users) / len(mob_users)
    assert mob_share > 0.8
