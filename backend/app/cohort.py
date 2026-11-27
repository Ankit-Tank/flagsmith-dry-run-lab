"""Deterministic synthetic user population generator with correlated traits."""

from __future__ import annotations

import random

from app.schemas import CohortProfile, CohortSpec, SimUser, SimUserTraits

_PLANS: tuple[str, ...] = ("free", "pro", "enterprise")
_DEVICES: tuple[str, ...] = ("web", "android", "ios")
_COUNTRIES: tuple[str, ...] = (
    "IN-BLR",
    "IN-BOM",
    "IN-DEL",
    "US-NYC",
    "US-SFO",
    "GB-LON",
    "DE-BER",
    "SG-SIN",
)
_MOBILE_VERSIONS: tuple[str, ...] = ("2.4.0", "2.5.0", "2.6.1", "2.7.0", "3.0.0")
_WEB_VERSIONS: tuple[str, ...] = ("2.2.0", "2.3.1", "2.4.5", "2.5.0", "2.6.1")

_PLAN_WEIGHTS: dict[CohortProfile, tuple[float, ...]] = {
    "default": (0.60, 0.25, 0.15),
    "enterprise_heavy": (0.20, 0.30, 0.50),
    "mobile_heavy": (0.55, 0.30, 0.15),
}

_DEVICE_WEIGHTS: dict[tuple[CohortProfile, str], tuple[float, ...]] = {
    ("default", "enterprise"): (0.23, 0.15, 0.62),
    ("default", "pro"): (0.40, 0.25, 0.35),
    ("default", "free"): (0.50, 0.30, 0.20),
    ("enterprise_heavy", "enterprise"): (0.20, 0.15, 0.65),
    ("enterprise_heavy", "pro"): (0.38, 0.24, 0.38),
    ("enterprise_heavy", "free"): (0.48, 0.28, 0.24),
    ("mobile_heavy", "enterprise"): (0.08, 0.22, 0.70),
    ("mobile_heavy", "pro"): (0.10, 0.40, 0.50),
    ("mobile_heavy", "free"): (0.12, 0.45, 0.43),
}

_COUNTRY_WEIGHTS_BY_PLAN: dict[str, tuple[float, ...]] = {
    "enterprise": (0.25, 0.20, 0.15, 0.14, 0.10, 0.08, 0.04, 0.04),
    "pro": (0.12, 0.10, 0.08, 0.20, 0.15, 0.15, 0.10, 0.10),
    "free": (0.06, 0.05, 0.04, 0.22, 0.18, 0.15, 0.15, 0.15),
}

_AGE_BOUNDS_BY_PLAN: dict[str, tuple[int, int]] = {
    "enterprise": (180, 1825),
    "pro": (30, 1095),
    "free": (1, 730),
}


def generate_cohort(spec: CohortSpec) -> list[SimUser]:
    """Generate a deterministic, trait-correlated synthetic cohort.

    Same seed, size, and profile always produce the exact same user list.
    """
    rng = random.Random(spec.seed)
    plan_weights = _PLAN_WEIGHTS[spec.profile]
    users: list[SimUser] = []

    for index in range(spec.size):
        plan = rng.choices(_PLANS, weights=plan_weights, k=1)[0]
        device = rng.choices(_DEVICES, weights=_DEVICE_WEIGHTS[(spec.profile, plan)], k=1)[0]
        country = rng.choices(_COUNTRIES, weights=_COUNTRY_WEIGHTS_BY_PLAN[plan], k=1)[0]
        version_pool = _WEB_VERSIONS if device == "web" else _MOBILE_VERSIONS
        app_version = rng.choice(version_pool)
        min_age, max_age = _AGE_BOUNDS_BY_PLAN[plan]
        account_age_days = rng.randint(min_age, max_age)

        users.append(
            SimUser(
                identifier=f"user_{spec.seed}_{index}",
                traits=SimUserTraits(
                    country=country,
                    plan=plan,
                    device=device,
                    app_version=app_version,
                    account_age_days=account_age_days,
                ),
            )
        )

    return users
