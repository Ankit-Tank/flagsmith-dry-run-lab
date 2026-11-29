"""Security controls, observability middleware, and secret-safe structured logging."""

from __future__ import annotations

import json
import logging
import re
import threading
import time
import uuid
from collections import deque
from collections.abc import Callable
from contextvars import ContextVar
from datetime import UTC, datetime
from typing import Any

from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.errors import AppError, error_response
from app.schemas import EnvironmentSnapshot

_request_id_var: ContextVar[str | None] = ContextVar("request_id", default=None)
_VALID_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9_.-]{1,64}$")

SECURITY_RESPONSE_HEADERS: tuple[tuple[bytes, bytes], ...] = (
    (b"x-content-type-options", b"nosniff"),
    (b"referrer-policy", b"strict-origin-when-cross-origin"),
    (b"cache-control", b"no-store"),
)

_STRUCTURED_LOG_FIELDS: tuple[str, ...] = (
    "event",
    "method",
    "path",
    "status_code",
    "duration_ms",
    "client_ip",
)


def get_request_id() -> str | None:
    """Return the active request ID for the current async/thread context."""
    return _request_id_var.get()


def normalize_request_id(raw_value: str | None) -> str:
    """Validate an incoming X-Request-ID header or mint a fresh UUID4 hex ID."""
    if raw_value:
        candidate = raw_value.strip()
        if _VALID_REQUEST_ID_RE.fullmatch(candidate):
            return candidate
    return uuid.uuid4().hex


class SecretRedactingFilter(logging.Filter):
    """Logging filter that masks sensitive key values before emission."""

    def __init__(self, secret_getter: Callable[[], str | None]) -> None:
        super().__init__()
        self._secret_getter = secret_getter

    def _redact(self, text: str, secret: str) -> str:
        return text.replace(secret, "***REDACTED***")

    def filter(self, record: logging.LogRecord) -> bool:
        secret = self._secret_getter()
        if not secret:
            return True
        if isinstance(record.msg, str) and secret in record.msg:
            record.msg = self._redact(record.msg, secret)
        if record.args:
            if isinstance(record.args, tuple):
                record.args = tuple(
                    self._redact(arg, secret) if isinstance(arg, str) else arg
                    for arg in record.args
                )
            elif isinstance(record.args, dict):
                record.args = {
                    k: self._redact(v, secret) if isinstance(v, str) else v
                    for k, v in record.args.items()
                }
        for field in _STRUCTURED_LOG_FIELDS:
            val = getattr(record, field, None)
            if isinstance(val, str) and secret in val:
                setattr(record, field, self._redact(val, secret))
        return True


class JsonLogFormatter(logging.Formatter):
    """Single-line JSON log formatter including request_id and structured timing fields."""

    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "timestamp": datetime.fromtimestamp(record.created, tz=UTC).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
            "request_id": getattr(record, "request_id", None) or get_request_id(),
        }
        for field in _STRUCTURED_LOG_FIELDS:
            value = getattr(record, field, None)
            if value is not None:
                payload[field] = value
        return json.dumps(payload, separators=(",", ":"), default=str)


def resolve_client_ip(
    forwarded_for: str | None,
    peer: str | None,
    trusted_proxy_hops: int = 0,
) -> str:
    """Return the client identity used for rate limiting and logs.

    X-Forwarded-For is client-controllable, so it is only consulted when the operator
    declares N trusted proxy hops. The entry N positions from the right is the address
    appended by the outermost trusted proxy; anything further left is attacker-supplied.
    """
    if trusted_proxy_hops > 0 and forwarded_for:
        parts = [p.strip() for p in forwarded_for.split(",") if p.strip()]
        if len(parts) >= trusted_proxy_hops:
            return parts[-trusted_proxy_hops][:64]
    return (peer or "unknown")[:64]


class InMemoryRateLimiter:
    """Thread-safe per-IP sliding-window rate limiter with bounded memory."""

    _MAX_TRACKED_KEYS = 10_000

    def __init__(
        self,
        max_per_minute: int = 60,
        clock: Callable[[], float] | None = None,
    ) -> None:
        if max_per_minute < 1:
            raise ValueError("max_per_minute must be at least 1.")
        self._max_per_minute = max_per_minute
        self._clock = clock or time.monotonic
        self._lock = threading.Lock()
        self._hits: dict[str, deque[float]] = {}

    def _prune(self, cutoff: float) -> None:
        stale = [k for k, w in self._hits.items() if not w or w[-1] <= cutoff]
        for key in stale:
            del self._hits[key]

    def check(self, client_ip: str) -> None:
        """Record a request for client_ip or raise AppError(429) if over quota."""
        now = self._clock()
        cutoff = now - 60.0
        with self._lock:
            if len(self._hits) >= self._MAX_TRACKED_KEYS and client_ip not in self._hits:
                self._prune(cutoff)
            window = self._hits.setdefault(client_ip, deque())
            while window and window[0] <= cutoff:
                window.popleft()
            if len(window) >= self._max_per_minute:
                raise AppError(
                    status_code=429,
                    code="rate_limit_exceeded",
                    message="Too many requests from this IP address.",
                    hint="Wait a few seconds before retrying.",
                )
            window.append(now)


class LiveSyncThrottle:
    """Throttles live Flagsmith environment-document fetches within a short cooldown."""

    def __init__(
        self,
        min_interval_seconds: int = 5,
        clock: Callable[[], float] | None = None,
    ) -> None:
        self._min_interval = min_interval_seconds
        self._clock = clock or time.monotonic
        self._lock = threading.Lock()
        self._last_fetched_at: float | None = None
        self._last_snapshot_id: str | None = None

    def get_recent_snapshot_id(self) -> str | None:
        """Return recent snapshot_id if within cooldown window, else None."""
        if self._min_interval <= 0:
            return None
        with self._lock:
            if self._last_fetched_at is None or self._last_snapshot_id is None:
                return None
            if (self._clock() - self._last_fetched_at) < self._min_interval:
                return self._last_snapshot_id
            return None

    def record(self, snapshot: EnvironmentSnapshot) -> None:
        """Record a successful live fetch timestamp and snapshot_id."""
        with self._lock:
            self._last_fetched_at = self._clock()
            self._last_snapshot_id = snapshot.snapshot_id


class _BodyTooLargeError(Exception):
    pass


class BodySizeLimitMiddleware:
    """ASGI middleware rejecting HTTP request bodies larger than max_bytes."""

    def __init__(
        self,
        app: ASGIApp,
        max_bytes: int = 1_048_576,
        path_max_bytes: dict[str, int] | None = None,
    ) -> None:
        self.app = app
        self.max_bytes = max_bytes
        self.path_max_bytes = path_max_bytes or {}

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        path = str(scope.get("path") or "")
        limit_bytes = self.path_max_bytes.get(path, self.max_bytes)

        headers = dict(scope.get("headers") or [])
        raw_content_length = headers.get(b"content-length")
        if raw_content_length is not None:
            try:
                if int(raw_content_length.decode("ascii")) > limit_bytes:
                    response = error_response(
                        status_code=413,
                        code="payload_too_large",
                        message="Request body exceeds maximum allowed size.",
                        hint=f"Keep request payloads under {limit_bytes} bytes.",
                    )
                    await response(scope, receive, send)
                    return
            except ValueError:
                pass

        received_bytes = 0
        too_large = False

        async def limited_receive() -> Message:
            nonlocal received_bytes, too_large
            message: dict[str, Any] = await receive()
            if message.get("type") == "http.request":
                body = message.get("body") or b""
                received_bytes += len(body)
                if received_bytes > limit_bytes:
                    too_large = True
                    raise _BodyTooLargeError()
            return message

        async def guarded_send(message: Message) -> None:
            if too_large:
                return
            await send(message)

        try:
            await self.app(scope, limited_receive, guarded_send)
        except _BodyTooLargeError:
            too_large = True

        if too_large:
            response = error_response(
                status_code=413,
                code="payload_too_large",
                message="Request body exceeds maximum allowed size.",
                hint=f"Keep request payloads under {limit_bytes} bytes.",
            )
            await response(scope, receive, send)


def _upsert_header(headers: list[tuple[bytes, bytes]], name: bytes, value: bytes) -> None:
    lower_name = name.lower()
    for idx, (existing_name, _) in enumerate(headers):
        if existing_name.lower() == lower_name:
            headers[idx] = (existing_name, value)
            return
    headers.append((name, value))


class SecurityHeadersMiddleware:
    """ASGI middleware enforcing defensive security headers on all API responses."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def send_with_security_headers(message: Message) -> None:
            if message.get("type") == "http.response.start":
                headers = list(message.get("headers") or [])
                for name, value in SECURITY_RESPONSE_HEADERS:
                    _upsert_header(headers, name, value)
                message = {**message, "headers": headers}
            await send(message)

        await self.app(scope, receive, send_with_security_headers)


class RequestObservabilityMiddleware:
    """ASGI middleware adding X-Request-ID propagation and structured request timing logs."""

    def __init__(
        self,
        app: ASGIApp,
        logger_name: str = "app.access",
        trusted_proxy_hops: int = 0,
    ) -> None:
        self.app = app
        self._logger = logging.getLogger(logger_name)
        self._trusted_hops = trusted_proxy_hops

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        raw_headers = dict(scope.get("headers") or [])
        raw_req_id = raw_headers.get(b"x-request-id")
        decoded_req_id = raw_req_id.decode("latin-1") if raw_req_id is not None else None
        request_id = normalize_request_id(decoded_req_id)

        forwarded_for = raw_headers.get(b"x-forwarded-for")
        peer = str(scope["client"][0]) if scope.get("client") else None
        client_ip = resolve_client_ip(
            forwarded_for.decode("latin-1") if forwarded_for else None,
            peer,
            self._trusted_hops,
        )

        method = str(scope.get("method") or "GET")
        path = str(scope.get("path") or "/")
        status_code = 500
        start = time.perf_counter()
        token = _request_id_var.set(request_id)

        async def send_with_request_id(message: Message) -> None:
            nonlocal status_code
            if message.get("type") == "http.response.start":
                status_code = int(message.get("status") or 500)
                headers = list(message.get("headers") or [])
                _upsert_header(headers, b"x-request-id", request_id.encode("ascii"))
                message = {**message, "headers": headers}
            await send(message)

        try:
            await self.app(scope, receive, send_with_request_id)
        finally:
            duration_ms = round((time.perf_counter() - start) * 1000.0, 2)
            self._logger.info(
                "HTTP %s %s -> %s (%.2f ms)",
                method,
                path,
                status_code,
                duration_ms,
                extra={
                    "event": "http_request",
                    "request_id": request_id,
                    "method": method,
                    "path": path,
                    "status_code": status_code,
                    "duration_ms": duration_ms,
                    "client_ip": client_ip,
                },
            )
            _request_id_var.reset(token)
