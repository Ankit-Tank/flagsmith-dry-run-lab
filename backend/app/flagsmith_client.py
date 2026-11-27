"""Read-only Flagsmith Environment Document HTTP client."""

from __future__ import annotations

import json
from collections.abc import Sequence
from typing import Any
from urllib.parse import urlparse

import httpx

from app.config import Settings
from app.errors import AppError

MAX_RESPONSE_BYTES = 5 * 1024 * 1024  # 5 MB
MAX_CONNECTION_RETRIES = 2
CONNECT_TIMEOUT_SECONDS = 3.0
READ_TIMEOUT_SECONDS = 10.0

_LOCAL_INSECURE_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})


def validate_flagsmith_url(
    url: str,
    allowed_insecure_hosts: Sequence[str] = (),
) -> str:
    """Validate server-configured Flagsmith base URL (SSRF & transport guard).

    Requires HTTPS unless the host is localhost, 127.0.0.1, ::1, or explicitly
    configured as an internal Docker Compose service host.
    """
    parsed = urlparse(url.strip())
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise AppError(
            status_code=500,
            code="flagsmith_url_invalid",
            message="Server Flagsmith API URL configuration is invalid.",
            hint="Verify FLAGSMITH_API_URL in backend configuration.",
        )

    if parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise AppError(
            status_code=500,
            code="flagsmith_url_invalid",
            message="Server Flagsmith API URL must not contain credentials or query strings.",
            hint="Set FLAGSMITH_API_URL to scheme + host (+ optional port/path).",
        )

    hostname = parsed.hostname.lower()
    permitted_insecure = _LOCAL_INSECURE_HOSTS | {h.lower() for h in allowed_insecure_hosts}
    if parsed.scheme != "https" and hostname not in permitted_insecure:
        raise AppError(
            status_code=500,
            code="flagsmith_https_required",
            message="HTTPS is required for non-local Flagsmith API URLs.",
            hint="Use https:// or configure FLAGSMITH_ALLOWED_INSECURE_HOSTS for Docker.",
        )

    return url.strip().rstrip("/")


def _validate_document_shape(payload: Any) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise AppError(
            status_code=502,
            code="flagsmith_invalid_document",
            message="Flagsmith returned a non-object environment document.",
            hint="Verify FLAGSMITH_API_URL points to a Flagsmith API base URL.",
        )

    required_keys = ("api_key", "feature_states", "project")
    if not all(key in payload for key in required_keys):
        raise AppError(
            status_code=502,
            code="flagsmith_invalid_document",
            message="Flagsmith environment document is missing required fields.",
            hint="Confirm the server key is an Environment server-side key.",
        )

    if not isinstance(payload.get("feature_states"), list) or not isinstance(
        (payload.get("project") or {}).get("segments"), list
    ):
        raise AppError(
            status_code=502,
            code="flagsmith_invalid_document",
            message="Flagsmith environment document has an unexpected structure.",
            hint="Verify Flagsmith server version compatibility.",
        )

    return payload


def _map_status_error(status_code: int) -> AppError:
    if status_code == 401:
        return AppError(
            status_code=502,
            code="flagsmith_unauthorized",
            message="Flagsmith rejected the configured server key (HTTP 401).",
            hint="Verify FLAGSMITH_SERVER_KEY on the backend or switch to sandbox mode.",
        )
    if status_code == 403:
        return AppError(
            status_code=502,
            code="flagsmith_forbidden",
            message="Flagsmith denied access to the environment document (HTTP 403).",
            hint="Ensure a Server-side Environment Key (not a client key) is configured.",
        )
    if status_code == 404:
        return AppError(
            status_code=502,
            code="flagsmith_not_found",
            message="Flagsmith environment document endpoint was not found (HTTP 404).",
            hint="Verify FLAGSMITH_API_URL points to the Flagsmith API root.",
        )
    return AppError(
        status_code=502,
        code="flagsmith_upstream_error",
        message=f"Flagsmith returned unexpected status HTTP {status_code}.",
        hint="Check Flagsmith server health or switch to sandbox mode.",
    )


async def fetch_environment_document(
    settings: Settings,
    client: httpx.AsyncClient | None = None,
) -> dict[str, Any]:
    """Perform a single read-only GET to Flagsmith's environment-document endpoint."""
    server_key = settings.resolve_server_key()
    if not server_key:
        raise AppError(
            status_code=503,
            code="live_not_configured",
            message="Live mode is unavailable because no Flagsmith server key is configured.",
            hint="Set FLAGSMITH_SERVER_KEY in backend env or use sandbox mode.",
        )

    base_url = validate_flagsmith_url(
        settings.FLAGSMITH_API_URL,
        settings.FLAGSMITH_ALLOWED_INSECURE_HOSTS,
    )
    endpoint = f"{base_url}/api/v1/environment-document/"
    timeout = httpx.Timeout(
        connect=CONNECT_TIMEOUT_SECONDS,
        read=READ_TIMEOUT_SECONDS,
        write=5.0,
        pool=5.0,
    )
    headers = {"X-Environment-Key": server_key, "Accept": "application/json"}

    owns_client = client is None
    active_client = client or httpx.AsyncClient(timeout=timeout, follow_redirects=False)

    try:
        last_conn_error: Exception | None = None
        for attempt in range(MAX_CONNECTION_RETRIES + 1):
            try:
                async with active_client.stream(
                    "GET", endpoint, headers=headers, timeout=timeout
                ) as response:
                    if response.status_code != 200:
                        raise _map_status_error(response.status_code)

                    content_length = response.headers.get("Content-Length")
                    if content_length is not None:
                        try:
                            if int(content_length) > MAX_RESPONSE_BYTES:
                                raise AppError(
                                    status_code=502,
                                    code="flagsmith_response_too_large",
                                    message="Flagsmith environment document exceeded 5 MB limit.",
                                    hint="Reduce environment document size or use sandbox mode.",
                                )
                        except ValueError:
                            pass

                    chunks: list[bytes] = []
                    total_bytes = 0
                    async for chunk in response.aiter_bytes():
                        total_bytes += len(chunk)
                        if total_bytes > MAX_RESPONSE_BYTES:
                            raise AppError(
                                status_code=502,
                                code="flagsmith_response_too_large",
                                message="Flagsmith environment document exceeded 5 MB limit.",
                                hint="Reduce environment document size or use sandbox mode.",
                            )
                        chunks.append(chunk)

                    raw_bytes = b"".join(chunks)
                    try:
                        payload = json.loads(raw_bytes.decode("utf-8"))
                    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                        raise AppError(
                            status_code=502,
                            code="flagsmith_invalid_json",
                            message="Flagsmith returned invalid JSON for environment document.",
                            hint="Check Flagsmith API status or switch to sandbox mode.",
                        ) from exc

                    return _validate_document_shape(payload)

            except (httpx.ConnectError, httpx.ConnectTimeout) as exc:
                last_conn_error = exc
                if attempt < MAX_CONNECTION_RETRIES:
                    continue
                if isinstance(exc, httpx.ConnectTimeout):
                    raise AppError(
                        status_code=504,
                        code="flagsmith_timeout",
                        message="Timed out connecting to Flagsmith.",
                        hint="Verify Flagsmith is running and reachable, or use sandbox mode.",
                    ) from exc
                raise AppError(
                    status_code=502,
                    code="flagsmith_unreachable",
                    message="Unable to connect to the configured Flagsmith server.",
                    hint="Start Flagsmith or switch to sandbox mode.",
                ) from exc
            except httpx.TimeoutException as exc:
                raise AppError(
                    status_code=504,
                    code="flagsmith_timeout",
                    message="Flagsmith timed out while returning the environment document.",
                    hint="Try again shortly or switch to sandbox mode.",
                ) from exc
            except httpx.RequestError as exc:
                raise AppError(
                    status_code=502,
                    code="flagsmith_unreachable",
                    message="Network error communicating with Flagsmith.",
                    hint="Verify Flagsmith connectivity or switch to sandbox mode.",
                ) from exc

        raise AppError(
            status_code=502,
            code="flagsmith_unreachable",
            message="Unable to connect to the configured Flagsmith server.",
            hint="Start Flagsmith or switch to sandbox mode.",
        ) from last_conn_error
    finally:
        if owns_client:
            await active_client.aclose()
