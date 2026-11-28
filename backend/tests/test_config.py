"""Tests for app.config parsing, bounds, key file resolution, and redaction."""

from __future__ import annotations

import logging
from pathlib import Path

import pytest
from app.config import Settings
from app.security import SecretRedactingFilter
from pydantic import SecretStr, ValidationError


def test_allowed_origins_comma_list_and_wildcard_rejected() -> None:
    cfg = Settings(ALLOWED_ORIGINS="http://localhost:3000, https://app.example.com")  # type: ignore[arg-type]
    assert cfg.ALLOWED_ORIGINS == ["http://localhost:3000", "https://app.example.com"]

    with pytest.raises(ValidationError):
        Settings(ALLOWED_ORIGINS="*")  # type: ignore[arg-type]


def test_placeholder_key_is_treated_as_unavailable() -> None:
    cfg = Settings(FLAGSMITH_SERVER_KEY=SecretStr("replace-me"))
    assert cfg.resolve_server_key() is None
    assert cfg.live_available is False


def test_server_key_file_resolution(tmp_path: Path) -> None:
    secret_file = tmp_path / "server_key.txt"
    secret_file.write_text("fs_test_secret_from_file\n", encoding="utf-8")

    cfg = Settings(FLAGSMITH_SERVER_KEY=None, FLAGSMITH_SERVER_KEY_FILE=secret_file)
    assert cfg.resolve_server_key() == "fs_test_secret_from_file"
    assert cfg.live_available is True

    # Placeholder FLAGSMITH_SERVER_KEY (e.g. from .env.example) falls through to key file.
    cfg_with_placeholder = Settings(
        FLAGSMITH_SERVER_KEY=SecretStr("replace-me"),
        FLAGSMITH_SERVER_KEY_FILE=secret_file,
    )
    assert cfg_with_placeholder.resolve_server_key() == "fs_test_secret_from_file"
    assert cfg_with_placeholder.live_available is True


def test_secret_never_appears_in_repr_or_redacted_logs() -> None:
    secret_value = "fs_very_secret_token_12345"
    cfg = Settings(FLAGSMITH_SERVER_KEY=SecretStr(secret_value))

    assert secret_value not in repr(cfg)
    assert secret_value not in str(cfg)

    redactor = SecretRedactingFilter(cfg.resolve_server_key)
    record = logging.LogRecord(
        name="test",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg="Failed auth with key %s",
        args=(secret_value,),
        exc_info=None,
    )
    redactor.filter(record)
    formatted = record.getMessage()
    assert secret_value not in formatted
    assert "***REDACTED***" in formatted
