"""Application configuration loaded from environment variables."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Annotated, Literal

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

_PLACEHOLDER_KEYS = {"", "replace-me", "changeme", "your-server-key"}


def _parse_csv_list(value: str | list[str]) -> list[str]:
    if isinstance(value, str):
        return [item.strip() for item in value.split(",") if item.strip()]
    return [str(item).strip() for item in value if str(item).strip()]


class Settings(BaseSettings):
    """Runtime settings for simulator-api.

    Secrets such as FLAGSMITH_SERVER_KEY are stored as SecretStr and read strictly
    on the server side.
    """

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=True,
    )

    APP_VERSION: str = "0.1.0"
    DEFAULT_MODE: Literal["sandbox", "live"] = "sandbox"
    FLAGSMITH_API_URL: str = "http://localhost:8000"
    FLAGSMITH_SERVER_KEY: SecretStr | None = None
    FLAGSMITH_SERVER_KEY_FILE: Path | None = None
    FLAGSMITH_ALLOWED_INSECURE_HOSTS: Annotated[list[str], NoDecode] = Field(default_factory=list)
    ALLOWED_ORIGINS: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: ["http://localhost:3000", "http://127.0.0.1:3000"]
    )
    MAX_COHORT_SIZE: int = Field(default=25000, ge=100, le=25000)
    SNAPSHOT_TTL_SECONDS: int = Field(default=900, ge=1)
    RATE_LIMIT_PER_MINUTE: int = Field(default=60, ge=1)
    MAX_REQUEST_BODY_BYTES: int = Field(default=1_048_576, ge=1024)
    LIVE_SYNC_MIN_INTERVAL_SECONDS: int = Field(default=5, ge=0)
    # Number of trusted reverse-proxy hops in front of the API. 0 (default) means
    # X-Forwarded-For is ignored and the socket peer address is used, so a client can
    # never choose its own rate-limit identity. Set to 1 behind a single trusted proxy.
    TRUSTED_PROXY_HOPS: int = Field(default=0, ge=0, le=5)
    # Upper bound on simultaneously running CPU-heavy simulations (bounds memory).
    MAX_CONCURRENT_SIMULATIONS: int = Field(default=2, ge=1, le=16)

    @field_validator("ALLOWED_ORIGINS", mode="before")
    @classmethod
    def _parse_allowed_origins(cls, value: str | list[str]) -> list[str]:
        origins = _parse_csv_list(value)
        if not origins:
            raise ValueError("ALLOWED_ORIGINS must contain at least one explicit origin.")
        if "*" in origins:
            raise ValueError("ALLOWED_ORIGINS must not contain wildcard '*'.")
        return origins

    @field_validator("FLAGSMITH_ALLOWED_INSECURE_HOSTS", mode="before")
    @classmethod
    def _parse_insecure_hosts(cls, value: str | list[str]) -> list[str]:
        return [host.lower() for host in _parse_csv_list(value)]

    @field_validator("FLAGSMITH_API_URL")
    @classmethod
    def _strip_api_url(cls, value: str) -> str:
        return value.strip().rstrip("/")

    def resolve_server_key(self) -> str | None:
        """Return the configured Flagsmith server key, or None if unavailable."""
        if self.FLAGSMITH_SERVER_KEY is not None:
            candidate = self.FLAGSMITH_SERVER_KEY.get_secret_value().strip()
            if candidate.lower() not in _PLACEHOLDER_KEYS:
                return candidate

        if self.FLAGSMITH_SERVER_KEY_FILE is not None:
            path = self.FLAGSMITH_SERVER_KEY_FILE
            if path.is_file():
                candidate = path.read_text(encoding="utf-8").strip()
                if candidate.lower() not in _PLACEHOLDER_KEYS:
                    return candidate

        return None

    @property
    def live_available(self) -> bool:
        """Return True only when a non-placeholder server key is configured."""
        return self.resolve_server_key() is not None


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached application settings."""
    return Settings()
