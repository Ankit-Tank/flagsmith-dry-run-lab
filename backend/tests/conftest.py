"""Shared fixtures for Phase 2 backend tests."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from app.config import Settings
from app.main import SANDBOX_FIXTURE_PATH, create_app
from app.schemas import EnvironmentSnapshot
from app.snapshots import SnapshotCache, build_snapshot_from_document
from fastapi.testclient import TestClient
from pydantic import SecretStr


@pytest.fixture()
def sandbox_document() -> dict[str, Any]:
    return json.loads(Path(SANDBOX_FIXTURE_PATH).read_text(encoding="utf-8"))


@pytest.fixture()
def sandbox_snapshot(sandbox_document: dict[str, Any]) -> EnvironmentSnapshot:
    return build_snapshot_from_document(sandbox_document, source="sandbox")


@pytest.fixture()
def sandbox_settings() -> Settings:
    return Settings(
        DEFAULT_MODE="sandbox",
        FLAGSMITH_API_URL="http://localhost:8000",
        FLAGSMITH_SERVER_KEY=None,
        ALLOWED_ORIGINS=["http://localhost:3000"],
        RATE_LIMIT_PER_MINUTE=1000,
    )


@pytest.fixture()
def live_settings() -> Settings:
    return Settings(
        DEFAULT_MODE="sandbox",
        FLAGSMITH_API_URL="http://localhost:8000",
        FLAGSMITH_SERVER_KEY=SecretStr("super-secret-live-key-9876"),
        ALLOWED_ORIGINS=["http://localhost:3000"],
        RATE_LIMIT_PER_MINUTE=1000,
        LIVE_SYNC_MIN_INTERVAL_SECONDS=0,
    )


@pytest.fixture()
def sandbox_client(sandbox_settings: Settings) -> TestClient:
    app = create_app(settings=sandbox_settings, snapshot_cache=SnapshotCache(max_size=8))
    return TestClient(app)
