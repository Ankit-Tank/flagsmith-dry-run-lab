"""Tests for scripts/verify_deployment.py against the real FastAPI app."""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path
from typing import Any

import httpx
from app.config import Settings
from app.main import create_app
from app.snapshots import SnapshotCache
from fastapi.testclient import TestClient

_SCRIPT_PATH = Path(__file__).resolve().parents[2] / "scripts" / "verify_deployment.py"
_SPEC = importlib.util.spec_from_file_location("verify_deployment", _SCRIPT_PATH)
assert _SPEC is not None and _SPEC.loader is not None
_MODULE = importlib.util.module_from_spec(_SPEC)
sys.modules["verify_deployment"] = _MODULE
_SPEC.loader.exec_module(_MODULE)


def _asgi_sync_transport(app: Any) -> httpx.MockTransport:
    client = TestClient(app)

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.raw_path.decode("ascii")
        res = client.request(
            request.method,
            path,
            headers=dict(request.headers),
            content=request.content,
        )
        return httpx.Response(res.status_code, headers=res.headers, content=res.content)

    return httpx.MockTransport(handler)


def _mock_ui_transport(
    html_body: str = "<!doctype html><html><body>OK</body></html>",
) -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/":
            return httpx.Response(200, text=html_body, headers={"Content-Type": "text/html"})
        if request.url.path == "/config.js":
            return httpx.Response(
                200,
                text="window.__APP_CONFIG__ = window.__APP_CONFIG__ || {};",
                headers={"Content-Type": "application/javascript"},
            )
        return httpx.Response(404, text="not found")

    return httpx.MockTransport(handler)


def test_verify_deployment_passes_with_real_fastapi_app() -> None:
    ui_origin = "https://dry-run-lab.vercel.app"
    cfg = Settings(
        DEFAULT_MODE="sandbox",
        ALLOWED_ORIGINS=[ui_origin],
        RATE_LIMIT_PER_MINUTE=100,
    )
    app = create_app(settings=cfg, snapshot_cache=SnapshotCache())

    results = _MODULE.verify_deployment(
        ui_url=ui_origin,
        api_url="https://dry-run-api.onrender.com",
        timeout_seconds=10,
        cohort_size=500,
        ui_transport=_mock_ui_transport(),
        api_transport=_asgi_sync_transport(app),
        sleep_fn=lambda _s: None,
    )

    assert all(item.passed for item in results), _MODULE.format_report(results)


def test_verify_deployment_fails_on_cors_mismatch() -> None:
    cfg = Settings(
        DEFAULT_MODE="sandbox",
        ALLOWED_ORIGINS=["https://other-origin.vercel.app"],
        RATE_LIMIT_PER_MINUTE=100,
    )
    app = create_app(settings=cfg, snapshot_cache=SnapshotCache())

    results = _MODULE.verify_deployment(
        ui_url="https://dry-run-lab.vercel.app",
        api_url="https://dry-run-api.onrender.com",
        timeout_seconds=10,
        cohort_size=500,
        ui_transport=_mock_ui_transport(),
        api_transport=_asgi_sync_transport(app),
        sleep_fn=lambda _s: None,
    )

    cors_check = next(item for item in results if item.name == "CORS headers")
    assert cors_check.passed is False


def test_verify_deployment_detects_key_like_string_in_response_body() -> None:
    ui_origin = "https://dry-run-lab.vercel.app"
    cfg = Settings(
        DEFAULT_MODE="sandbox",
        ALLOWED_ORIGINS=[ui_origin],
        RATE_LIMIT_PER_MINUTE=100,
    )
    app = create_app(settings=cfg, snapshot_cache=SnapshotCache())

    leaked_html = "<!doctype html><html><body>ser.FakeLeakToken1234567890</body></html>"
    results = _MODULE.verify_deployment(
        ui_url=ui_origin,
        api_url="https://dry-run-api.onrender.com",
        timeout_seconds=10,
        cohort_size=500,
        ui_transport=_mock_ui_transport(leaked_html),
        api_transport=_asgi_sync_transport(app),
        sleep_fn=lambda _s: None,
    )

    secret_check = next(item for item in results if item.name == "Response secret scan")
    assert secret_check.passed is False
    assert "flagsmith_server_key_prefix" in secret_check.detail
