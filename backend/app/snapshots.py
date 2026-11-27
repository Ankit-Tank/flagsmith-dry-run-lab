"""Thread-safe in-memory LRU + TTL cache for Flagsmith environment snapshots."""

from __future__ import annotations

import hashlib
import json
import threading
import time
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from app.schemas import (
    EnvironmentSnapshot,
    FeatureSummary,
    LintFinding,
    MultivariateFlagSummary,
    SegmentSummary,
    SourceMode,
    VariationSummary,
)


def compute_snapshot_id(document: dict[str, Any]) -> str:
    """Compute a deterministic short hash over the canonical environment document."""
    canonical = json.dumps(document, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:16]


def _extract_variation_key(option: dict[str, Any], index: int) -> str:
    raw_key = option.get("key")
    if isinstance(raw_key, str) and raw_key.strip():
        return raw_key
    raw_val = option.get("value")
    if raw_val is not None and str(raw_val).strip():
        return str(raw_val)
    return f"variation_{index + 1}"


def build_snapshot_from_document(
    document: dict[str, Any],
    source: SourceMode,
    fetched_at: datetime | None = None,
    lint: list[LintFinding] | None = None,
) -> EnvironmentSnapshot:
    """Parse summary metadata from a Flagsmith environment document."""
    snapshot_id = compute_snapshot_id(document)
    timestamp = fetched_at or datetime.now(UTC)
    env_name = str(document.get("name") or "Unknown Environment")

    raw_segments = (document.get("project") or {}).get("segments") or []
    overrides_by_flag: dict[str, list[str]] = {}
    segments: list[SegmentSummary] = []

    for seg in raw_segments:
        if not isinstance(seg, dict):
            continue
        seg_name = str(seg.get("name") or f"segment_{seg.get('id', 'unknown')}")
        seg_feature_states = seg.get("feature_states") or []
        segments.append(
            SegmentSummary(
                id=int(seg.get("id") or 0),
                name=seg_name,
                rule_count=len(seg.get("rules") or []),
                override_count=len(seg_feature_states),
            )
        )
        for fs in seg_feature_states:
            if not isinstance(fs, dict):
                continue
            feat_name = (fs.get("feature") or {}).get("name")
            if isinstance(feat_name, str) and feat_name:
                overrides_by_flag.setdefault(feat_name, []).append(seg_name)

    features: list[FeatureSummary] = []
    multivariate_flags: list[MultivariateFlagSummary] = []

    for fs in document.get("feature_states") or []:
        if not isinstance(fs, dict):
            continue
        feature = fs.get("feature") or {}
        name = str(feature.get("name") or "")
        if not name:
            continue
        enabled = bool(fs.get("enabled", False))
        default_value = fs.get("feature_state_value")
        mv_values = fs.get("multivariate_feature_state_values") or []

        variations: list[VariationSummary] = []
        for idx, mv in enumerate(mv_values):
            if not isinstance(mv, dict):
                continue
            option = mv.get("multivariate_feature_option") or {}
            key = _extract_variation_key(option, idx)
            weight = float(mv.get("percentage_allocation") or 0.0)
            variations.append(VariationSummary(key=key, value=option.get("value"), weight=weight))

        is_mv = len(variations) > 0
        features.append(
            FeatureSummary(
                id=int(feature.get("id") or 0),
                name=name,
                enabled=enabled,
                is_multivariate=is_mv,
                variation_keys=[v.key for v in variations],
                default_value=default_value,
            )
        )
        if is_mv:
            total_var_weight = sum(v.weight for v in variations)
            control_weight = max(0.0, round(100.0 - total_var_weight, 4))
            multivariate_flags.append(
                MultivariateFlagSummary(
                    name=name,
                    enabled=enabled,
                    control_value=default_value,
                    control_weight=control_weight,
                    variations=variations,
                    segment_overrides=overrides_by_flag.get(name, []),
                )
            )

    return EnvironmentSnapshot(
        snapshot_id=snapshot_id,
        source=source,
        fetched_at=timestamp,
        environment_name=env_name,
        features=features,
        segments=segments,
        multivariate_flags=multivariate_flags,
        lint=list(lint or []),
        raw_document=document,
    )


@dataclass(slots=True)
class _CacheEntry:
    snapshot: EnvironmentSnapshot
    expires_at: float


class SnapshotCache:
    """Thread-safe bounded LRU cache with per-entry TTL."""

    def __init__(
        self,
        max_size: int = 8,
        ttl_seconds: int = 900,
        clock: Callable[[], float] | None = None,
    ) -> None:
        if max_size < 1:
            raise ValueError("max_size must be at least 1.")
        if ttl_seconds < 1:
            raise ValueError("ttl_seconds must be at least 1.")
        self._max_size = max_size
        self._ttl_seconds = ttl_seconds
        self._clock = clock or time.monotonic
        self._lock = threading.RLock()
        self._entries: OrderedDict[str, _CacheEntry] = OrderedDict()

    def _purge_expired_locked(self, now: float) -> int:
        expired_keys = [key for key, entry in self._entries.items() if now >= entry.expires_at]
        for key in expired_keys:
            del self._entries[key]
        return len(expired_keys)

    def get(self, snapshot_id: str) -> EnvironmentSnapshot | None:
        """Retrieve a cached snapshot if present and unexpired, updating LRU recency."""
        with self._lock:
            now = self._clock()
            entry = self._entries.get(snapshot_id)
            if entry is None:
                return None
            if now >= entry.expires_at:
                del self._entries[snapshot_id]
                return None
            self._entries.move_to_end(snapshot_id)
            return entry.snapshot

    def put(self, snapshot: EnvironmentSnapshot) -> None:
        """Insert or refresh a snapshot, evicting the least-recently-used entry if full."""
        with self._lock:
            now = self._clock()
            self._purge_expired_locked(now)
            sid = snapshot.snapshot_id
            if sid in self._entries:
                self._entries.move_to_end(sid)
            self._entries[sid] = _CacheEntry(
                snapshot=snapshot,
                expires_at=now + self._ttl_seconds,
            )
            while len(self._entries) > self._max_size:
                self._entries.popitem(last=False)

    def expire(self, snapshot_id: str) -> bool:
        """Remove a specific snapshot from cache; returns True if it existed."""
        with self._lock:
            return self._entries.pop(snapshot_id, None) is not None

    def purge_expired(self) -> int:
        """Evict all entries past their TTL and return the count removed."""
        with self._lock:
            return self._purge_expired_locked(self._clock())

    def clear(self) -> None:
        """Clear all cached entries."""
        with self._lock:
            self._entries.clear()

    def size(self) -> int:
        """Return the number of unexpired entries currently cached."""
        with self._lock:
            self._purge_expired_locked(self._clock())
            return len(self._entries)
