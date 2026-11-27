"""Tests for /health and /sync (sandbox, live respx mocks, error mapping, and secret hygiene)."""

from __future__ import annotations

import logging
from typing import Any

import httpx
import pytest
import respx
from app.config import Settings
from app.main import create_app
from app.snapshots import SnapshotCache
from fastapi.testclient import TestClient
from pydantic import SecretStr


def test_health_and_sandbox_sync_no_raw_document(sandbox_client: TestClient) -> None:
    health_res = sandbox_client.get("/health")
    assert health_res.status_code == 200
    health_body = health_res.json()
    assert health_body["status"] == "ok"
    assert health_body["engine_version"] == "11.1.2"
    assert health_body["default_mode"] == "sandbox"
    assert health_body["live_available"] is False

    sync_res = sandbox_client.post("/sync", json={"mode": "sandbox"})
    assert sync_res.status_code == 200
    body = sync_res.json()
    assert body["source"] == "sandbox"
    assert body["environment_name"] == "Dry-Run Lab Sandbox"
    assert len(body["snapshot_id"]) == 16
    assert {f["name"] for f in body["multivariate_flags"]} == {
        "checkout_flow",
        "pricing_layout",
        "onboarding_tour",
    }
    assert "raw_document" not in body
    assert "feature_states" not in body
    assert "api_key" not in body


def test_live_sync_unavailable_returns_503_and_keeps_sandbox_working(
    sandbox_client: TestClient,
) -> None:
    live_res = sandbox_client.post("/sync", json={"mode": "live"})
    assert live_res.status_code == 503
    assert live_res.json()["error"]["code"] == "live_not_configured"

    sb_res = sandbox_client.post("/sync", json={"mode": "sandbox"})
    assert sb_res.status_code == 200


@respx.mock
def test_live_sync_success_and_no_secret_leak(
    live_settings: Settings,
    sandbox_document: dict[str, Any],
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    route = respx.get("http://localhost:8000/api/v1/environment-document/").mock(
        return_value=httpx.Response(200, json=sandbox_document)
    )

    app = create_app(settings=live_settings, snapshot_cache=SnapshotCache())
    client = TestClient(app)

    assert client.get("/health").json()["live_available"] is True
    res = client.post("/sync", json={"mode": "live"})
    assert res.status_code == 200
    assert route.called
    assert route.calls.last.request.headers["X-Environment-Key"] == "super-secret-live-key-9876"

    data = res.json()
    assert data["source"] == "live"
    assert "feature_states" not in data
    assert "super-secret-live-key-9876" not in res.text
    assert "super-secret-live-key-9876" not in caplog.text


@respx.mock
@pytest.mark.parametrize(
    ("mock_response", "expected_status", "expected_code"),
    [
        (httpx.Response(401, json={"detail": "Unauthorized"}), 502, "flagsmith_unauthorized"),
        (httpx.Response(403, json={"detail": "Forbidden"}), 502, "flagsmith_forbidden"),
        (httpx.Response(404, json={"detail": "Not found"}), 502, "flagsmith_not_found"),
        (httpx.Response(200, content=b"{not-valid-json"), 502, "flagsmith_invalid_json"),
        (httpx.Response(200, json={"unexpected": True}), 502, "flagsmith_invalid_document"),
    ],
)
def test_live_sync_http_and_payload_errors_mapped(
    live_settings: Settings,
    mock_response: httpx.Response,
    expected_status: int,
    expected_code: str,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    respx.get("http://localhost:8000/api/v1/environment-document/").mock(return_value=mock_response)

    client = TestClient(create_app(settings=live_settings, snapshot_cache=SnapshotCache()))
    res = client.post("/sync", json={"mode": "live"})
    assert res.status_code == expected_status
    err = res.json()["error"]
    assert err["code"] == expected_code
    assert err["hint"] is not None
    assert "super-secret-live-key-9876" not in res.text
    assert "super-secret-live-key-9876" not in caplog.text

    # Sandbox stays functional after upstream error.
    assert client.post("/sync", json={"mode": "sandbox"}).status_code == 200


@respx.mock
def test_live_sync_timeout_and_oversized_response(live_settings: Settings) -> None:
    respx.get("http://localhost:8000/api/v1/environment-document/").mock(
        side_effect=httpx.ReadTimeout("timed out")
    )
    client = TestClient(create_app(settings=live_settings, snapshot_cache=SnapshotCache()))

    timeout_res = client.post("/sync", json={"mode": "live"})
    assert timeout_res.status_code == 504
    assert timeout_res.json()["error"]["code"] == "flagsmith_timeout"

    oversized = b"x" * (5 * 1024 * 1024 + 64)
    respx.get("http://localhost:8000/api/v1/environment-document/").mock(
        return_value=httpx.Response(200, content=oversized)
    )
    large_res = client.post("/sync", json={"mode": "live"})
    assert large_res.status_code == 502
    assert large_res.json()["error"]["code"] == "flagsmith_response_too_large"


def test_live_sync_rejects_insecure_non_local_host() -> None:
    bad_cfg = Settings(
        FLAGSMITH_API_URL="http://flagsmith.example.com",
        FLAGSMITH_SERVER_KEY=SecretStr("super-secret-live-key-9876"),
        ALLOWED_ORIGINS=["http://localhost:3000"],
        RATE_LIMIT_PER_MINUTE=1000,
    )
    client = TestClient(create_app(settings=bad_cfg, snapshot_cache=SnapshotCache()))
    res = client.post("/sync", json={"mode": "live"})
    assert res.status_code == 500
    assert res.json()["error"]["code"] == "flagsmith_https_required"


@respx.mock
def test_live_sync_retries_connect_errors_and_allows_configured_service_host(
    sandbox_document: dict[str, Any],
) -> None:
    cfg = Settings(
        FLAGSMITH_API_URL="http://flagsmith:8000",
        FLAGSMITH_ALLOWED_INSECURE_HOSTS="flagsmith",  # type: ignore[arg-type]
        FLAGSMITH_SERVER_KEY=SecretStr("super-secret-live-key-9876"),
        ALLOWED_ORIGINS=["http://localhost:3000"],
        RATE_LIMIT_PER_MINUTE=1000,
        LIVE_SYNC_MIN_INTERVAL_SECONDS=10,
    )
    route = respx.get("http://flagsmith:8000/api/v1/environment-document/").mock(
        side_effect=[
            httpx.ConnectError("transient 1"),
            httpx.ConnectError("transient 2"),
            httpx.Response(200, json=sandbox_document),
        ]
    )
    client = TestClient(create_app(settings=cfg, snapshot_cache=SnapshotCache()))

    first = client.post("/sync", json={"mode": "live"})
    assert first.status_code == 200
    assert route.call_count == 3

    # Throttled second call reuses recent live snapshot without hitting Flagsmith again.
    second = client.post("/sync", json={"mode": "live"})
    assert second.status_code == 200
    assert second.json()["snapshot_id"] == first.json()["snapshot_id"]
    assert route.call_count == 3

    # Exhausting all 3 attempts yields flagsmith_unreachable.
    exhausted_cfg = Settings(
        FLAGSMITH_API_URL="http://localhost:8000",
        FLAGSMITH_SERVER_KEY=SecretStr("super-secret-live-key-9876"),
        ALLOWED_ORIGINS=["http://localhost:3000"],
        RATE_LIMIT_PER_MINUTE=1000,
        LIVE_SYNC_MIN_INTERVAL_SECONDS=0,
    )
    fail_route = respx.get("http://localhost:8000/api/v1/environment-document/").mock(
        side_effect=httpx.ConnectError("connection refused")
    )
    fail_client = TestClient(create_app(settings=exhausted_cfg, snapshot_cache=SnapshotCache()))
    err_res = fail_client.post("/sync", json={"mode": "live"})
    assert err_res.status_code == 502
    assert err_res.json()["error"]["code"] == "flagsmith_unreachable"
    assert fail_route.call_count == 3
