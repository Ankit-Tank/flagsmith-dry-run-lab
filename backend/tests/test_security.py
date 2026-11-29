"""Security tests for CORS, limits, OpenAPI surface, headers, redaction, and SSRF guards."""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

import httpx
import pytest
import respx
from app.config import Settings
from app.errors import AppError
from app.flagsmith_client import validate_flagsmith_url
from app.main import create_app
from app.schemas import CohortSpec
from app.snapshots import SnapshotCache
from fastapi.testclient import TestClient
from pydantic import SecretStr, ValidationError

_REPO_ROOT = Path(__file__).resolve().parents[2]
_NGINX_TEMPLATE = _REPO_ROOT / "frontend" / "nginx" / "default.conf.template"

_FORBIDDEN_CLIENT_INPUT_FIELDS = {
    "url",
    "host",
    "hostname",
    "port",
    "base_url",
    "api_url",
    "flagsmith_url",
    "key",
    "server_key",
    "api_key",
    "environment_key",
    "secret",
    "token",
}


def _collect_schema_field_names(node: Any) -> set[str]:
    names: set[str] = set()
    if isinstance(node, dict):
        props = node.get("properties")
        if isinstance(props, dict):
            for prop_name, prop_schema in props.items():
                names.add(str(prop_name).lower())
                names |= _collect_schema_field_names(prop_schema)
        for key, value in node.items():
            if key != "properties":
                names |= _collect_schema_field_names(value)
    elif isinstance(node, list):
        for item in node:
            names |= _collect_schema_field_names(item)
    return names


def test_invalid_cohort_size_rejected_at_schema_and_http_endpoints(
    sandbox_client: TestClient,
) -> None:
    with pytest.raises(ValidationError):
        CohortSpec(size=50)
    with pytest.raises(ValidationError):
        CohortSpec(size=25001)

    sid = sandbox_client.post("/sync", json={"mode": "sandbox"}).json()["snapshot_id"]
    for invalid_size in (0, 99, 25001, 100000):
        for path, extra in (
            ("/simulate", {}),
            ("/diff", {"draft": {}}),
            ("/export-md", {"draft": {}}),
        ):
            res = sandbox_client.post(
                path,
                json={"snapshot_id": sid, "cohort": {"size": invalid_size, "seed": 42}, **extra},
            )
            assert res.status_code == 422
            assert res.json()["error"]["code"] == "validation_error"


def test_invalid_sync_payload_returns_error_envelope(sandbox_client: TestClient) -> None:
    res = sandbox_client.post("/sync", json={"mode": "invalid_mode"})
    assert res.status_code == 422
    body = res.json()
    assert body["error"]["code"] == "validation_error"


def test_cors_allows_only_configured_origins_and_rejects_wildcard() -> None:
    with pytest.raises(ValidationError):
        Settings(ALLOWED_ORIGINS="*")  # type: ignore[arg-type]
    with pytest.raises(ValidationError):
        Settings(ALLOWED_ORIGINS="")  # type: ignore[arg-type]

    cfg = Settings(
        ALLOWED_ORIGINS="http://localhost:3000,https://ui.example.com",  # type: ignore[arg-type]
        RATE_LIMIT_PER_MINUTE=100,
    )
    client = TestClient(create_app(settings=cfg, snapshot_cache=SnapshotCache()))

    for origin in ("http://localhost:3000", "https://ui.example.com"):
        allowed = client.options(
            "/health",
            headers={"Origin": origin, "Access-Control-Request-Method": "GET"},
        )
        assert allowed.headers.get("access-control-allow-origin") == origin

        actual = client.get("/health", headers={"Origin": origin})
        assert actual.headers.get("access-control-allow-origin") == origin

    for bad_origin in ("https://evil.example.com", "http://localhost:3001", "null"):
        disallowed = client.options(
            "/health",
            headers={"Origin": bad_origin, "Access-Control-Request-Method": "GET"},
        )
        assert "access-control-allow-origin" not in disallowed.headers


def test_request_body_size_limit_enforced_with_and_without_content_length() -> None:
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

    # Streaming generator omits Content-Length so body middleware counts chunks directly.
    def chunked_body() -> Any:
        yield b'{"mode":"sandbox","pad":"'
        yield b"b" * 1500
        yield b'"}'

    streamed = client.post(
        "/sync",
        content=chunked_body(),
        headers={"Content-Type": "application/json"},
    )
    assert streamed.status_code == 413
    assert streamed.json()["error"]["code"] == "payload_too_large"


def test_rate_limiter_enforces_threshold_per_ip() -> None:
    cfg = Settings(
        ALLOWED_ORIGINS=["http://localhost:3000"],
        RATE_LIMIT_PER_MINUTE=2,
        TRUSTED_PROXY_HOPS=1,
    )
    client = TestClient(create_app(settings=cfg, snapshot_cache=SnapshotCache()))

    assert client.get("/health", headers={"X-Forwarded-For": "198.51.100.10"}).status_code == 200
    assert client.get("/health", headers={"X-Forwarded-For": "198.51.100.10"}).status_code == 200
    blocked = client.get("/health", headers={"X-Forwarded-For": "198.51.100.10"})
    assert blocked.status_code == 429
    assert blocked.json()["error"]["code"] == "rate_limit_exceeded"

    # A separate client IP retains its own independent quota.
    other_ip = client.get("/health", headers={"X-Forwarded-For": "198.51.100.11"})
    assert other_ip.status_code == 200


def test_openapi_schema_exposes_no_client_url_host_or_key_inputs(
    sandbox_client: TestClient,
) -> None:
    schema = sandbox_client.get("/openapi.json").json()

    # Check every endpoint parameter name.
    for path_item in schema.get("paths", {}).values():
        for operation in path_item.values():
            if not isinstance(operation, dict):
                continue
            for param in operation.get("parameters", []):
                param_name = str(param.get("name", "")).lower()
                assert param_name not in _FORBIDDEN_CLIENT_INPUT_FIELDS

    # Check request-body component schemas only (responses legitimately include names/modes).
    components = schema.get("components", {}).get("schemas", {})
    request_schema_names = [
        name
        for name in components
        if name.endswith("Request") or name in {"CohortSpec", "DraftChange"}
    ]
    assert request_schema_names
    for schema_name in request_schema_names:
        field_names = _collect_schema_field_names(components[schema_name])
        overlap = field_names & _FORBIDDEN_CLIENT_INPUT_FIELDS
        assert not overlap, f"Forbidden client fields in {schema_name}: {overlap}"

    # Sending extra url/host/key fields in /sync never triggers any outbound request.
    res = sandbox_client.post(
        "/sync",
        json={
            "mode": "sandbox",
            "url": "https://169.254.169.254/latest",
            "host": "evil.example.com",
            "server_key": "client-supplied-key",
        },
    )
    assert res.status_code == 200
    assert res.json()["source"] == "sandbox"


@respx.mock
def test_outbound_flagsmith_host_fixed_and_https_enforced(
    sandbox_document: dict[str, Any],
) -> None:
    assert validate_flagsmith_url("http://localhost:8000") == "http://localhost:8000"
    assert validate_flagsmith_url("http://127.0.0.1:8000") == "http://127.0.0.1:8000"
    assert validate_flagsmith_url("http://[::1]:8000") == "http://[::1]:8000"
    assert validate_flagsmith_url("https://app.flagsmith.com") == "https://app.flagsmith.com"
    assert (
        validate_flagsmith_url("http://flagsmith:8000", allowed_insecure_hosts=["flagsmith"])
        == "http://flagsmith:8000"
    )

    for bad_url in (
        "http://flagsmith.example.com",
        "http://flagsmith:8000",
        "https://user:pass@flagsmith.example.com",
        "https://flagsmith.example.com?redirect=1",
        "ftp://flagsmith.example.com",
        "/relative/path",
    ):
        with pytest.raises(AppError):
            validate_flagsmith_url(bad_url)

    # Confirm outbound request goes only to the configured server host.
    cfg = Settings(
        FLAGSMITH_API_URL="https://flagsmith.internal.example",
        FLAGSMITH_SERVER_KEY=SecretStr("ser-secret-outbound-key"),
        ALLOWED_ORIGINS=["http://localhost:3000"],
        RATE_LIMIT_PER_MINUTE=100,
        LIVE_SYNC_MIN_INTERVAL_SECONDS=0,
    )
    route = respx.get("https://flagsmith.internal.example/api/v1/environment-document/").mock(
        return_value=httpx.Response(200, json=sandbox_document)
    )
    client = TestClient(create_app(settings=cfg, snapshot_cache=SnapshotCache()))
    res = client.post("/sync", json={"mode": "live"})
    assert res.status_code == 200
    assert route.called
    assert "ser-secret-outbound-key" not in res.text


@respx.mock
def test_error_bodies_and_logs_never_leak_stack_traces_or_server_key(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    secret = "ser-top-secret-leak-check-99911"
    cfg = Settings(
        FLAGSMITH_API_URL="http://localhost:8000",
        FLAGSMITH_SERVER_KEY=SecretStr(secret),
        ALLOWED_ORIGINS=["http://localhost:3000"],
        RATE_LIMIT_PER_MINUTE=100,
        LIVE_SYNC_MIN_INTERVAL_SECONDS=0,
    )
    app = create_app(settings=cfg, snapshot_cache=SnapshotCache())

    @app.get("/boom")
    async def boom() -> None:
        raise RuntimeError(f"internal failure carrying {secret}")

    respx.get("http://localhost:8000/api/v1/environment-document/").mock(
        side_effect=[
            httpx.Response(401, json={"detail": f"bad key {secret}"}),
            httpx.Response(403, json={"detail": "forbidden"}),
            httpx.ReadTimeout("timeout"),
        ]
    )

    client = TestClient(app, raise_server_exceptions=False)

    # Trigger upstream errors, validation errors, 404, 409, and unhandled 500.
    responses = [
        client.post("/sync", json={"mode": "live"}),
        client.post("/sync", json={"mode": "live"}),
        client.post("/sync", json={"mode": "live"}),
        client.post("/sync", json={"mode": "bad"}),
        client.get("/does-not-exist"),
        client.post("/simulate", json={"snapshot_id": "missing", "cohort": {"size": 100}}),
        client.get("/boom"),
    ]
    # Also log a message directly containing the secret to verify SecretRedactingFilter.
    logging.getLogger("app").warning("Simulated log message with key=%s", secret)

    for res in responses:
        assert res.status_code >= 400
        assert secret not in res.text
        assert "Traceback" not in res.text
        assert 'File "' not in res.text
        assert "error" in res.json()

    assert secret not in caplog.text


def test_api_responses_include_security_headers(sandbox_client: TestClient) -> None:
    sync_res = sandbox_client.post("/sync", json={"mode": "sandbox"})
    sid = sync_res.json()["snapshot_id"]
    sim_res = sandbox_client.post(
        "/simulate",
        json={"snapshot_id": sid, "cohort": {"size": 100, "seed": 42}},
    )
    diff_res = sandbox_client.post(
        "/diff",
        json={"snapshot_id": sid, "cohort": {"size": 100, "seed": 42}, "draft": {}},
    )
    err_res = sandbox_client.post("/sync", json={"mode": "invalid"})

    for res in (sandbox_client.get("/health"), sync_res, sim_res, diff_res, err_res):
        assert res.headers.get("x-content-type-options") == "nosniff"
        assert res.headers.get("referrer-policy") == "strict-origin-when-cross-origin"
        assert res.headers.get("cache-control") == "no-store"


def test_nginx_template_preserves_phase7_security_headers() -> None:
    if not _NGINX_TEMPLATE.is_file():
        pytest.skip("frontend/nginx/default.conf.template not present")

    conf = _NGINX_TEMPLATE.read_text(encoding="utf-8")
    assert 'add_header X-Content-Type-Options "nosniff" always;' in conf
    assert 'add_header Referrer-Policy "strict-origin-when-cross-origin" always;' in conf
    assert 'add_header X-Frame-Options "DENY" always;' in conf
    assert "add_header Content-Security-Policy" in conf
    assert 'add_header Cache-Control "no-store" always;' in conf


def test_forwarded_for_is_ignored_by_default_so_rate_limit_cannot_be_bypassed() -> None:
    cfg = Settings(ALLOWED_ORIGINS=["http://localhost:3000"], RATE_LIMIT_PER_MINUTE=3)
    client = TestClient(create_app(settings=cfg, snapshot_cache=SnapshotCache()))

    codes = [
        client.get("/health", headers={"X-Forwarded-For": f"203.0.113.{i}"}).status_code
        for i in range(6)
    ]
    assert codes[:3] == [200, 200, 200]
    assert set(codes[3:]) == {429}


def test_trusted_proxy_hops_uses_rightmost_trusted_entry_not_spoofed_left_value() -> None:
    from app.security import resolve_client_ip

    assert resolve_client_ip("6.6.6.6, 198.51.100.7", "10.0.0.1", 1) == "198.51.100.7"
    assert resolve_client_ip("6.6.6.6, 198.51.100.7", "10.0.0.1", 0) == "10.0.0.1"
    assert resolve_client_ip(None, None, 1) == "unknown"


def test_rate_limiter_prunes_stale_keys_and_bounds_memory() -> None:
    from app.security import InMemoryRateLimiter

    now = [0.0]
    limiter = InMemoryRateLimiter(max_per_minute=5, clock=lambda: now[0])
    limiter._MAX_TRACKED_KEYS = 50  # type: ignore[misc]
    for i in range(50):
        limiter.check(f"ip-{i}")
    now[0] = 120.0
    limiter.check("fresh")
    assert len(limiter._hits) <= 2
