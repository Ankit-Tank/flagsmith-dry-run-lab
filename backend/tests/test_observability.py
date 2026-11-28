"""Tests for X-Request-ID propagation, structured JSON logging, and secret safety."""

from __future__ import annotations

import io
import json
import logging

from app.config import Settings
from app.main import create_app
from app.security import JsonLogFormatter, SecretRedactingFilter, get_request_id
from app.snapshots import SnapshotCache
from fastapi.testclient import TestClient
from pydantic import SecretStr


def test_request_id_generated_and_echoed_on_success_and_error(
    sandbox_client: TestClient,
) -> None:
    res = sandbox_client.get("/health")
    assert res.status_code == 200
    generated_id = res.headers.get("x-request-id")
    assert generated_id is not None and len(generated_id) == 32

    custom = "req-trace-abc_123.xyz"
    echoed = sandbox_client.get("/health", headers={"X-Request-ID": custom})
    assert echoed.status_code == 200
    assert echoed.headers.get("x-request-id") == custom

    # Invalid/malicious request ID headers are replaced rather than echoed.
    bad_echo = sandbox_client.post(
        "/sync",
        json={"mode": "invalid"},
        headers={"X-Request-ID": "bad\r\nid with spaces!"},
    )
    assert bad_echo.status_code == 422
    replaced_id = bad_echo.headers.get("x-request-id")
    assert replaced_id is not None
    assert replaced_id != "bad\r\nid with spaces!"
    assert len(replaced_id) == 32


def test_structured_json_access_logs_include_request_id_timing_and_redact_secrets() -> None:
    secret = "ser-json-log-secret-42"
    cfg = Settings(
        ALLOWED_ORIGINS=["http://localhost:3000"],
        FLAGSMITH_SERVER_KEY=SecretStr(secret),
        RATE_LIMIT_PER_MINUTE=100,
    )
    app = create_app(settings=cfg, snapshot_cache=SnapshotCache())

    stream = io.StringIO()
    handler = logging.StreamHandler(stream)
    handler.setFormatter(JsonLogFormatter())
    access_logger = logging.getLogger("app.access")
    access_logger.addHandler(handler)
    access_logger.addFilter(SecretRedactingFilter(cfg.resolve_server_key))

    try:
        client = TestClient(app)
        res = client.post(
            "/sync",
            json={"mode": "sandbox"},
            headers={"X-Request-ID": "trace-json-1"},
        )
        assert res.status_code == 200
        assert res.headers.get("x-request-id") == "trace-json-1"

        # Log a message with secret to verify formatter + redaction end-to-end.
        access_logger.info("Debug context key=%s", secret)
    finally:
        access_logger.removeHandler(handler)

    lines = [line for line in stream.getvalue().strip().splitlines() if line.strip()]
    assert len(lines) >= 2

    parsed_access = json.loads(lines[0])
    assert parsed_access["event"] == "http_request"
    assert parsed_access["request_id"] == "trace-json-1"
    assert parsed_access["method"] == "POST"
    assert parsed_access["path"] == "/sync"
    assert parsed_access["status_code"] == 200
    assert isinstance(parsed_access["duration_ms"], (int, float))
    assert parsed_access["duration_ms"] >= 0.0
    assert "timestamp" in parsed_access

    assert secret not in stream.getvalue()
    assert "***REDACTED***" in lines[-1]
    assert get_request_id() is None
