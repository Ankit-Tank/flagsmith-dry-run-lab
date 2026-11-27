"""Uniform error schemas and FastAPI exception handlers."""

from __future__ import annotations

import logging
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from starlette.exceptions import HTTPException as StarletteHTTPException

logger = logging.getLogger(__name__)


class ErrorDetail(BaseModel):
    """Structured error detail payload."""

    code: str
    message: str
    hint: str | None = None
    details: dict[str, Any] | None = None


class ErrorEnvelope(BaseModel):
    """Uniform top-level JSON error envelope per SPEC §7."""

    error: ErrorDetail


class AppError(Exception):
    """Application-level error mapped to a safe HTTP JSON error envelope."""

    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        hint: str | None = None,
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.hint = hint
        self.details = details

    def to_envelope(self) -> ErrorEnvelope:
        return ErrorEnvelope(
            error=ErrorDetail(
                code=self.code,
                message=self.message,
                hint=self.hint,
                details=self.details,
            )
        )


def error_response(
    status_code: int,
    code: str,
    message: str,
    hint: str | None = None,
    details: dict[str, Any] | None = None,
) -> JSONResponse:
    """Build a JSONResponse formatted with ErrorEnvelope."""
    payload = ErrorEnvelope(
        error=ErrorDetail(code=code, message=message, hint=hint, details=details)
    )
    content = payload.model_dump()
    if details is None:
        content["error"].pop("details", None)
    return JSONResponse(status_code=status_code, content=content)


def register_exception_handlers(app: FastAPI) -> None:
    """Attach safe exception handlers that never leak stack traces or secrets."""

    @app.exception_handler(AppError)
    async def _handle_app_error(_request: Request, exc: AppError) -> JSONResponse:
        return error_response(exc.status_code, exc.code, exc.message, exc.hint, exc.details)

    @app.exception_handler(RequestValidationError)
    async def _handle_validation_error(
        _request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        first_err = exc.errors()[0] if exc.errors() else {}
        loc = ".".join(str(part) for part in first_err.get("loc", ()))
        msg = first_err.get("msg", "Invalid request payload.")
        detail = f"{loc}: {msg}" if loc else msg
        return error_response(
            status_code=422,
            code="validation_error",
            message=detail,
            hint="Verify request body fields and allowed value ranges.",
        )

    @app.exception_handler(StarletteHTTPException)
    async def _handle_http_exception(
        _request: Request, exc: StarletteHTTPException
    ) -> JSONResponse:
        return error_response(
            status_code=exc.status_code,
            code=f"http_{exc.status_code}",
            message=str(exc.detail) if exc.detail else "Request failed.",
            hint=None,
        )

    @app.exception_handler(Exception)
    async def _handle_unexpected_error(_request: Request, exc: Exception) -> JSONResponse:
        logger.error("Unhandled exception during request processing: %s", type(exc).__name__)
        return error_response(
            status_code=500,
            code="internal_error",
            message="An unexpected internal error occurred.",
            hint="Try again or switch to sandbox mode.",
        )
