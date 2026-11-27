"""Tests for SnapshotCache LRU eviction, TTL expiration, and canonical IDs."""

from __future__ import annotations

import copy
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from app.schemas import EnvironmentSnapshot
from app.snapshots import SnapshotCache, build_snapshot_from_document, compute_snapshot_id


def _clone_with_name(doc: dict[str, Any], name: str) -> EnvironmentSnapshot:
    cloned = copy.deepcopy(doc)
    cloned["name"] = name
    return build_snapshot_from_document(cloned, source="sandbox")


def test_canonical_snapshot_id_is_deterministic(sandbox_document: dict[str, Any]) -> None:
    reordered = {key: sandbox_document[key] for key in reversed(list(sandbox_document.keys()))}
    assert compute_snapshot_id(sandbox_document) == compute_snapshot_id(reordered)


def test_snapshot_ttl_expiration(sandbox_document: dict[str, Any]) -> None:
    now = 100.0
    cache = SnapshotCache(max_size=8, ttl_seconds=60, clock=lambda: now)
    snap = _clone_with_name(sandbox_document, "EnvA")
    cache.put(snap)

    assert cache.get(snap.snapshot_id) is not None
    now = 159.9
    assert cache.get(snap.snapshot_id) is not None
    now = 160.0
    assert cache.get(snap.snapshot_id) is None
    assert cache.size() == 0


def test_snapshot_lru_eviction(sandbox_document: dict[str, Any]) -> None:
    cache = SnapshotCache(max_size=8, ttl_seconds=900)
    snaps = [_clone_with_name(sandbox_document, f"Env-{i}") for i in range(9)]

    for snap in snaps[:8]:
        cache.put(snap)
    assert cache.size() == 8

    # Touch snaps[0] so snaps[1] becomes the least-recently-used item.
    assert cache.get(snaps[0].snapshot_id) is not None
    cache.put(snaps[8])

    assert cache.size() == 8
    assert cache.get(snaps[0].snapshot_id) is not None
    assert cache.get(snaps[1].snapshot_id) is None
    assert cache.get(snaps[8].snapshot_id) is not None
    assert cache.expire(snaps[0].snapshot_id) is True
    assert cache.expire(snaps[0].snapshot_id) is False


def test_snapshot_cache_thread_safety(sandbox_document: dict[str, Any]) -> None:
    cache = SnapshotCache(max_size=8, ttl_seconds=900)
    snaps = [_clone_with_name(sandbox_document, f"ThreadEnv-{i}") for i in range(16)]

    def worker(idx: int) -> None:
        snap = snaps[idx % len(snaps)]
        cache.put(snap)
        cache.get(snap.snapshot_id)

    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(worker, range(200)))

    assert cache.size() <= 8
