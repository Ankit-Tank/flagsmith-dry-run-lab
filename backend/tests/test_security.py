"""Tests for CORS, validation envelopes, body size cap, rate limiting, and 500 safety."""

from __future__ import annotations

import pytest
from app.config import Settings
from app.main import create_app
from app.schemas import CohortSpec
from app.snapshots import SnapshotCache
from fastapi.testclient import TestClient
from pydantic import ValidationError


def test_invalid_cohort_size_rejected() -> None:
    with pytest.raises(ValidationError):
        CohortSpec(size=50)
    with pytest.raises(ValidationError):
        CohortSpec(size=25001)


def test_invalid_sync_payload_returns_error_envelope(sandbox_client: TestClient) -> None:
    res = sandbox_client.post("/sync", json={"mode": "invalid_mode"})
    assert res.status_code == 422
    body = res.json()
    assert body["error"]["code"] == "validation_error"


def test_cors_allows_configured_origin_and_rejects_unlisted(
    sandbox_client: TestClient,
) -> None:
    allowed = sandbox_client.options(
        "/health",
        headers={
            "Origin": "http://localhost:3000",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert allowed.headers.get("access-control-allow-origin") == "http://localhost:3000"

    disallowed = sandbox_client.options(
        "/health",
        headers={
            "Origin": "https://evil.example.com",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert "access-control-allow-origin" not in disallowed.headers


def test_request_body_size_limit_enforced() -> None:
    cfg = Settings(
        ALLOWED_ORIGINS=["http://localhost:3000"],
        MAX_REQUEST_BODY_BYTES=1024,
        RATE_LIMIT_PER_MINUTE=100,
    )
    client = TestClient(create_app(settings=cfg, snapshot_cache=SnapshotCache()))
    huge_body = b'{"mode":"sandbox","pad":"' + (b"a" * 2048) + b'"}'

    res = client.post(
        "/sync",
        content=huge_body,
        headers={"Content-Type": "application/json"},
    )
    assert res.status_code == 413
    assert res.json()["error"]["code"] == "payload_too_large"


def test_rate_limiter_enforces_quota() -> None:
    cfg = Settings(
        ALLOWED_ORIGINS=["http://localhost:3000"],
        RATE_LIMIT_PER_MINUTE=2,
    )
    client = TestClient(create_app(settings=cfg, snapshot_cache=SnapshotCache()))

    assert client.get("/health").status_code == 200
    assert client.get("/health").status_code == 200
    blocked = client.get("/health")
    assert blocked.status_code == 429
    assert blocked.json()["error"]["code"] == "rate_limit_exceeded"


def test_unhandled_exception_returns_generic_envelope_without_stack_trace(
    sandbox_settings: Settings,
) -> None:
    app = create_app(settings=sandbox_settings, snapshot_cache=SnapshotCache())

    @app.get("/boom")
    async def boom() -> None:
        raise RuntimeError("sensitive internal detail")

    client = TestClient(app, raise_server_exceptions=False)
    res = client.get("/boom")
    assert res.status_code == 500
    body = res.json()
    assert body["error"]["code"] == "internal_error"
    assert "sensitive internal detail" not in res.text
    assert "Traceback" not in res.text
