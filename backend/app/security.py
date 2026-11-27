"""Security controls: rate limiting, body size limits, live-sync throttle, and log redaction."""

from __future__ import annotations

import logging
import threading
import time
from collections import defaultdict, deque
from collections.abc import Callable
from typing import Any

from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.errors import AppError, error_response
from app.schemas import EnvironmentSnapshot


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
        return True


class InMemoryRateLimiter:
    """Thread-safe per-IP sliding-window rate limiter."""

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
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def check(self, client_ip: str) -> None:
        """Record a request for client_ip or raise AppError(429) if over quota."""
        now = self._clock()
        cutoff = now - 60.0
        with self._lock:
            window = self._hits[client_ip]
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

    def __init__(self, app: ASGIApp, max_bytes: int = 1_048_576) -> None:
        self.app = app
        self.max_bytes = max_bytes

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        headers = dict(scope.get("headers") or [])
        raw_content_length = headers.get(b"content-length")
        if raw_content_length is not None:
            try:
                if int(raw_content_length.decode("ascii")) > self.max_bytes:
                    response = error_response(
                        status_code=413,
                        code="payload_too_large",
                        message="Request body exceeds maximum allowed size.",
                        hint=f"Keep request payloads under {self.max_bytes} bytes.",
                    )
                    await response(scope, receive, send)
                    return
            except ValueError:
                pass

        received_bytes = 0

        async def limited_receive() -> Message:
            nonlocal received_bytes
            message: dict[str, Any] = await receive()
            if message.get("type") == "http.request":
                body = message.get("body") or b""
                received_bytes += len(body)
                if received_bytes > self.max_bytes:
                    raise _BodyTooLargeError()
            return message

        try:
            await self.app(scope, limited_receive, send)
        except _BodyTooLargeError:
            response = error_response(
                status_code=413,
                code="payload_too_large",
                message="Request body exceeds maximum allowed size.",
                hint=f"Keep request payloads under {self.max_bytes} bytes.",
            )
            await response(scope, receive, send)
