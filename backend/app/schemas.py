"""Pydantic v2 schemas for Flagsmith Dry-Run Lab (SPEC §§6–7)."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

SourceMode = Literal["live", "sandbox"]
CohortProfile = Literal["default", "enterprise_heavy", "mobile_heavy"]
LintSeverity = Literal["error", "warn", "info"]


class CohortSpec(BaseModel):
    """Parameters controlling synthetic population generation."""

    size: int = Field(default=10000, ge=100, le=25000)
    seed: int = 42
    profile: CohortProfile = "default"


class SimUserTraits(BaseModel):
    """Traits attached to each synthetic user."""

    country: str
    plan: str
    device: str
    app_version: str
    account_age_days: int = Field(ge=0)


class SimUser(BaseModel):
    """Synthetic identity evaluated against the Flagsmith environment."""

    identifier: str
    traits: SimUserTraits


class EvalRow(BaseModel):
    """Single user x flag evaluation result."""

    identifier: str
    flag: str
    enabled: bool
    variant_key: str
    value: Any = None
    reason: str
    matched_segment: str | None = None


class LintFinding(BaseModel):
    """Preflight configuration finding surfaced by linter checks."""

    code: str
    severity: LintSeverity
    flag: str | None = None
    message: str
    fix_hint: str | None = None


class VariationSummary(BaseModel):
    """Multivariate variation metadata without raw document internals."""

    key: str
    value: Any = None
    weight: float


class FeatureSummary(BaseModel):
    """Summary of an environment feature flag."""

    id: int
    name: str
    enabled: bool
    is_multivariate: bool
    variation_keys: list[str] = Field(default_factory=list)
    default_value: Any = None


class SegmentSummary(BaseModel):
    """Summary of an environment segment."""

    id: int
    name: str
    rule_count: int = Field(ge=0)
    override_count: int = Field(ge=0)


class MultivariateFlagSummary(BaseModel):
    """Summary of a multivariate flag and its target allocations."""

    name: str
    enabled: bool
    control_value: Any = None
    control_weight: float
    variations: list[VariationSummary] = Field(default_factory=list)
    segment_overrides: list[str] = Field(default_factory=list)


class EnvironmentSnapshot(BaseModel):
    """Server-side cached environment snapshot.

    raw_document is excluded from serialization and repr so it is never exposed
    in API responses or logs.
    """

    snapshot_id: str
    source: SourceMode
    fetched_at: datetime
    environment_name: str
    features: list[FeatureSummary] = Field(default_factory=list)
    segments: list[SegmentSummary] = Field(default_factory=list)
    multivariate_flags: list[MultivariateFlagSummary] = Field(default_factory=list)
    lint: list[LintFinding] = Field(default_factory=list)
    raw_document: dict[str, Any] = Field(exclude=True, repr=False)


class HealthResponse(BaseModel):
    """Response payload for GET /health."""

    status: Literal["ok"] = "ok"
    version: str
    engine_version: str
    default_mode: SourceMode
    live_available: bool


class SyncRequest(BaseModel):
    """Request payload for POST /sync."""

    mode: SourceMode | None = None


class SyncResponse(BaseModel):
    """Public response payload for POST /sync (excludes raw environment document)."""

    snapshot_id: str
    source: SourceMode
    fetched_at: datetime
    environment_name: str
    features: list[FeatureSummary] = Field(default_factory=list)
    segments: list[SegmentSummary] = Field(default_factory=list)
    multivariate_flags: list[MultivariateFlagSummary] = Field(default_factory=list)
    lint: list[LintFinding] = Field(default_factory=list)
