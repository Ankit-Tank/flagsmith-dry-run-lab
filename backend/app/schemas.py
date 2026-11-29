"""Pydantic v2 schemas for Flagsmith Dry-Run Lab (SPEC §§6–7)."""

from __future__ import annotations

import math
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, PrivateAttr, field_validator

SourceMode = Literal["live", "sandbox"]
CohortProfile = Literal["default", "enterprise_heavy", "mobile_heavy"]
LintSeverity = Literal["error", "warn", "info"]
SankeyNodeLevel = Literal["cohort", "segment", "variant"]
DiffSeverity = Literal["Low", "Moderate", "High"]


class CohortSpec(BaseModel):
    """Parameters controlling synthetic population generation or CSV cohort lookup."""

    size: int = Field(default=10000, ge=100, le=25000)
    seed: int = 42
    profile: CohortProfile = "default"
    cohort_id: str | None = Field(default=None, min_length=1, max_length=64)


class SimUserTraits(BaseModel):
    """Traits attached to each synthetic or CSV-uploaded user."""

    model_config = ConfigDict(extra="allow")

    country: str | None = None
    plan: str | None = None
    device: str | None = None
    app_version: str | None = None
    account_age_days: int | None = Field(default=None, ge=0)


class CsvCohortPreviewRow(BaseModel):
    """Escaped preview row returned after CSV cohort upload."""

    identifier: str
    traits: dict[str, Any] = Field(default_factory=dict)


class CsvCohortUploadResponse(BaseModel):
    """Response payload for POST /cohort/csv."""

    cohort_id: str
    size: int = Field(ge=1, le=25000)
    columns: list[str] = Field(default_factory=list)
    inferred_types: dict[str, str] = Field(default_factory=dict)
    preview_rows: list[CsvCohortPreviewRow] = Field(default_factory=list)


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
    _compiled_eval: Any = PrivateAttr(default=None)


class HealthResponse(BaseModel):
    """Response payload for GET /health."""

    status: Literal["ok"] = "ok"
    version: str
    engine_version: str
    default_mode: SourceMode
    live_available: bool
    max_cohort_size: int = Field(default=25000, ge=100, le=25000)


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


class SankeyNode(BaseModel):
    """Node in a per-flag Cohort -> Segment -> Variant Sankey graph."""

    id: str
    label: str
    level: SankeyNodeLevel


class SankeyLink(BaseModel):
    """Directed weighted link in a per-flag Sankey graph."""

    source: str
    target: str
    value: int = Field(ge=0)


class SankeyAnomaly(BaseModel):
    """Annotated split anomaly surfaced on a flag's Sankey diagram."""

    code: str
    variant: str | None = None
    segment: str | None = None
    message: str


class SankeyData(BaseModel):
    """Population flow and split accuracy metrics for one multivariate flag."""

    flag: str
    total_users: int = Field(ge=0)
    nodes: list[SankeyNode] = Field(default_factory=list)
    links: list[SankeyLink] = Field(default_factory=list)
    target_weights: dict[str, float] = Field(default_factory=dict)
    observed_weights: dict[str, float] = Field(default_factory=dict)
    deviation_pct: dict[str, float] = Field(default_factory=dict)
    anomalies: list[SankeyAnomaly] = Field(default_factory=list)


class SampleUser(BaseModel):
    """Deterministic sample synthetic user shown in the overlap inspection drawer."""

    identifier: str
    traits: SimUserTraits
    assigned_variants: dict[str, str] = Field(default_factory=dict)


class OverlapCell(BaseModel):
    """Single cell in the N x N multivariate overlap exposure matrix."""

    pct: float = Field(ge=0.0, le=100.0)
    count: int = Field(ge=0)
    risk: bool
    sample_users: list[SampleUser] = Field(default_factory=list)


class OverlapMatrix(BaseModel):
    """Symmetric N x N exposure overlap matrix across multivariate flags."""

    flags: list[str] = Field(default_factory=list)
    cells: dict[str, dict[str, OverlapCell]] = Field(default_factory=dict)
    threshold: float = Field(default=15.0, ge=0.0, le=100.0)


class DraftChange(BaseModel):
    """In-memory What-If draft edits applied to a single flag."""

    enabled: bool | None = None
    variation_weights: dict[str, float] | None = None
    segment_overrides: dict[str, bool] | None = None

    @field_validator("variation_weights")
    @classmethod
    def _validate_variation_weights(cls, value: dict[str, float] | None) -> dict[str, float] | None:
        if value is None:
            return None
        for key, weight in value.items():
            if not math.isfinite(weight) or weight < 0.0:
                raise ValueError(f"Variation '{key}' weight must be a finite number >= 0.")
        return value

    @field_validator("segment_overrides", mode="before")
    @classmethod
    def _normalize_segment_overrides(cls, value: Any) -> dict[str, bool] | None:
        if value is None:
            return None
        if not isinstance(value, dict):
            raise ValueError("segment_overrides must be a mapping of segment to boolean.")
        normalized: dict[str, bool] = {}
        for seg_key, raw_state in value.items():
            if isinstance(raw_state, bool):
                normalized[str(seg_key)] = raw_state
            elif isinstance(raw_state, str):
                lowered = raw_state.strip().lower()
                if lowered in {"enabled", "true", "1"}:
                    normalized[str(seg_key)] = True
                elif lowered in {"disabled", "false", "0"}:
                    normalized[str(seg_key)] = False
                else:
                    raise ValueError(
                        f"Invalid segment override state '{raw_state}' for '{seg_key}'."
                    )
            else:
                raise ValueError(f"Segment override state for '{seg_key}' must be boolean.")
        return normalized


class MigrationItem(BaseModel):
    """Count of users moving from one evaluated state to another for a flag."""

    model_config = ConfigDict(populate_by_name=True)

    flag: str
    from_variant: str = Field(alias="from")
    to_variant: str = Field(alias="to")
    count: int = Field(ge=0)


class SegmentImpact(BaseModel):
    """Per-segment blast-radius impact summary."""

    segment: str
    total_users: int = Field(ge=0)
    impacted_users: int = Field(ge=0)
    impacted_pct: float = Field(ge=0.0, le=100.0)
    high_shock: bool


class DiffResult(BaseModel):
    """Blast-radius diff between baseline snapshot and in-memory draft."""

    snapshot_id: str
    impacted_users: int = Field(ge=0)
    impacted_pct: float = Field(ge=0.0, le=100.0)
    severity: DiffSeverity
    migrations: list[MigrationItem] = Field(default_factory=list)
    segment_breakdown: list[SegmentImpact] = Field(default_factory=list)
    overlap_before: OverlapMatrix
    overlap_after: OverlapMatrix
    timing_ms: float = Field(ge=0.0)


class CohortSummary(BaseModel):
    """Summary statistics for the simulated synthetic or CSV population."""

    size: int = Field(ge=0)
    seed: int
    profile: CohortProfile
    source: Literal["synthetic", "csv"] = "synthetic"
    segment_counts: dict[str, int] = Field(default_factory=dict)


class SimulateRequest(BaseModel):
    """Request payload for POST /simulate."""

    snapshot_id: str = Field(min_length=1)
    cohort: CohortSpec = Field(default_factory=CohortSpec)
    overlap_threshold: float = Field(default=15.0, ge=0.0, le=100.0)


class SimulateResponse(BaseModel):
    """Response payload for POST /simulate."""

    snapshot_id: str
    timing_ms: float = Field(ge=0.0)
    cohort_summary: CohortSummary
    sankey: dict[str, SankeyData] = Field(default_factory=dict)
    overlap: OverlapMatrix
    lint: list[LintFinding] = Field(default_factory=list)


class DiffRequest(BaseModel):
    """Request payload for POST /diff and POST /export-md."""

    snapshot_id: str = Field(min_length=1)
    cohort: CohortSpec = Field(default_factory=CohortSpec)
    draft: dict[str, DraftChange] = Field(default_factory=dict)
    overlap_threshold: float = Field(default=15.0, ge=0.0, le=100.0)


class ExportMdResponse(BaseModel):
    """Response payload for POST /export-md."""

    markdown: str
