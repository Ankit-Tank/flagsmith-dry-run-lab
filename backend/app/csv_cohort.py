"""Strict UTF-8 CSV cohort parser, conservative type inferencer, and in-memory LRU cache."""

from __future__ import annotations

import csv
import hashlib
import io
import re
import threading
import time
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from pydantic import ValidationError

from app.errors import AppError
from app.schemas import CsvCohortPreviewRow, CsvCohortUploadResponse, SimUser, SimUserTraits

CSV_MAX_BYTES = 2 * 1024 * 1024  # 2 MB
CSV_MAX_ROWS = 25_000
CSV_MAX_COLUMNS = 50
_PREVIEW_ROW_LIMIT = 5

_INT_RE = re.compile(r"^(0|[1-9]\d*)$")
_FLOAT_RE = re.compile(r"^(0|[1-9]\d*)\.\d+$")
_SEMVER_RE = re.compile(r"^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$")
_FORMULA_PREFIX_CHARS = ("=", "+", "-", "@")
_DANGEROUS_RAW_PREFIX_CHARS = ("=", "+", "-", "@", "\t", "\r")


def is_formula_like_cell(value: str) -> bool:
    """Return True if cell begins with =, +, -, @ (or tab/CR before them)."""
    if not value:
        return False
    if value[0] in _DANGEROUS_RAW_PREFIX_CHARS:
        return True
    stripped = value.lstrip(" \t\r")
    return bool(stripped and stripped[0] in _FORMULA_PREFIX_CHARS)


def neutralize_csv_cell(value: str) -> str:
    """Escape formula-like cells with a leading apostrophe before echoing back."""
    if is_formula_like_cell(value):
        return f"'{value}"
    return value


def _safe_error_token(value: str, max_len: int = 40) -> str:
    trimmed = value[:max_len] + ("..." if len(value) > max_len else "")
    return neutralize_csv_cell(trimmed)


def infer_csv_trait_value(raw_cell: str) -> tuple[Any | None, str]:
    """Conservatively infer bool/int/float/semver/string while treating =+-@ as plain text."""
    if raw_cell == "":
        return None, "empty"

    if is_formula_like_cell(raw_cell):
        return raw_cell, "string"

    stripped = raw_cell.strip()
    if stripped == "":
        return None, "empty"

    if is_formula_like_cell(stripped):
        return raw_cell, "string"

    lowered = stripped.lower()
    if lowered == "true":
        return True, "boolean"
    if lowered == "false":
        return False, "boolean"

    if _INT_RE.fullmatch(stripped):
        return int(stripped), "integer"

    if _FLOAT_RE.fullmatch(stripped):
        return float(stripped), "float"

    if _SEMVER_RE.fullmatch(stripped):
        return stripped, "semver"

    return raw_cell, "string"


def _merge_column_type(current: str | None, observed: str) -> str | None:
    if observed == "empty":
        return current
    if current is None:
        return observed
    if current == observed:
        return current
    if {current, observed} == {"integer", "float"}:
        return "float"
    return "string"


@dataclass(slots=True)
class ParsedCsvCohort:
    """Server-side parsed CSV cohort ready for Flagsmith evaluation."""

    cohort_id: str
    users: list[SimUser]
    response: CsvCohortUploadResponse


_STRING_TRAITS = ("country", "plan", "device", "app_version")


def _build_traits(parsed: dict[str, Any], row_number: int) -> SimUserTraits:
    """Coerce well-known traits to their schema types; reject bad values with a 422."""
    traits = dict(parsed)
    for key in _STRING_TRAITS:
        value = traits.get(key)
        if value is not None and not isinstance(value, str):
            traits[key] = str(value).lower() if isinstance(value, bool) else str(value)
    age = traits.get("account_age_days")
    if age is not None and (isinstance(age, bool) or not isinstance(age, int) or age < 0):
        raise AppError(
            status_code=422,
            code="csv_invalid_trait_value",
            message=(f"Row {row_number}: 'account_age_days' must be a non-negative whole number."),
            hint="Use integers such as 0, 30 or 365 in the account_age_days column.",
        )
    try:
        return SimUserTraits.model_validate(traits)
    except ValidationError as exc:
        raise AppError(
            status_code=422,
            code="csv_invalid_trait_value",
            message=f"Row {row_number}: a trait value is invalid for its column type.",
            hint="Check the trait columns on the reported row.",
        ) from exc


def parse_csv_cohort(raw_bytes: bytes) -> ParsedCsvCohort:
    """Validate and parse a UTF-8 CSV payload into SimUser objects and escaped preview."""
    if len(raw_bytes) > CSV_MAX_BYTES:
        raise AppError(
            status_code=413,
            code="payload_too_large",
            message="CSV file exceeds the 2 MB maximum upload size.",
            hint="Keep CSV uploads at or below 2 MB (2,097,152 bytes).",
        )

    if b"\x00" in raw_bytes:
        raise AppError(
            status_code=422,
            code="invalid_csv_format",
            message="CSV file contains NUL bytes and cannot be parsed.",
            hint="Upload a plain UTF-8 text CSV file.",
        )

    try:
        text = raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise AppError(
            status_code=422,
            code="invalid_csv_encoding",
            message="CSV file must be valid UTF-8 text.",
            hint="Re-save the CSV file using UTF-8 encoding.",
        ) from exc

    if not text.strip():
        raise AppError(
            status_code=422,
            code="csv_empty",
            message="CSV file is empty.",
            hint="Provide a header row containing 'identifier' and at least 1 user row.",
        )

    previous_limit = csv.field_size_limit()
    csv.field_size_limit(65_536)
    try:
        reader = csv.reader(io.StringIO(text, newline=""))
        try:
            raw_header = next(reader)
        except StopIteration as exc:
            raise AppError(
                status_code=422,
                code="csv_empty",
                message="CSV file contains no header row.",
                hint="Include a header row with 'identifier'.",
            ) from exc
        except csv.Error as exc:
            raise AppError(
                status_code=422,
                code="invalid_csv_format",
                message=f"Row 1: invalid CSV header syntax ({exc}).",
                hint="Verify quotes and delimiters are valid RFC 4180 CSV.",
            ) from exc

        columns = [col.strip() for col in raw_header]
        if not columns or any(col == "" for col in columns):
            raise AppError(
                status_code=422,
                code="invalid_csv_header",
                message="Row 1: CSV header contains an empty column name.",
                hint="Name every column in the CSV header row.",
            )
        if len(columns) > CSV_MAX_COLUMNS:
            raise AppError(
                status_code=422,
                code="csv_too_many_columns",
                message=f"Row 1: CSV exceeds maximum of {CSV_MAX_COLUMNS} columns.",
                hint="Remove unused trait columns and retry.",
            )
        if len(set(columns)) != len(columns):
            raise AppError(
                status_code=422,
                code="csv_duplicate_header",
                message="Row 1: CSV header contains duplicate column names.",
                hint="Ensure every CSV column header is unique.",
            )
        if "identifier" not in columns:
            raise AppError(
                status_code=422,
                code="csv_missing_identifier_column",
                message="Row 1: missing required 'identifier' column.",
                hint="Add an 'identifier' column to the CSV header row.",
            )

        id_col_idx = columns.index("identifier")
        trait_columns = [col for col in columns if col != "identifier"]
        col_types: dict[str, str | None] = {col: None for col in trait_columns}
        seen_identifiers: dict[str, int] = {}
        users: list[SimUser] = []
        preview_rows: list[CsvCohortPreviewRow] = []

        row_number = 1
        while True:
            try:
                raw_row = next(reader)
            except StopIteration:
                break
            except csv.Error as exc:
                raise AppError(
                    status_code=422,
                    code="invalid_csv_format",
                    message=f"Row {row_number + 1}: invalid CSV syntax ({exc}).",
                    hint="Verify quotes and delimiters on the reported row.",
                ) from exc

            row_number += 1
            if not raw_row or all(cell == "" for cell in raw_row):
                continue

            if len(users) >= CSV_MAX_ROWS:
                raise AppError(
                    status_code=422,
                    code="csv_too_many_rows",
                    message=f"Row {row_number}: CSV exceeds maximum of {CSV_MAX_ROWS:,} rows.",
                    hint=f"Limit CSV uploads to {CSV_MAX_ROWS:,} user rows.",
                )

            if len(raw_row) != len(columns):
                raise AppError(
                    status_code=422,
                    code="csv_row_column_mismatch",
                    message=(
                        f"Row {row_number}: expected {len(columns)} columns, got {len(raw_row)}."
                    ),
                    hint="Ensure every row has the same number of columns as the header.",
                )

            raw_identifier = raw_row[id_col_idx]
            identifier = raw_identifier.strip()
            if not identifier:
                raise AppError(
                    status_code=422,
                    code="csv_missing_identifier",
                    message=f"Row {row_number}: missing or empty 'identifier'.",
                    hint="Provide a non-empty unique identifier on every row.",
                )

            if identifier in seen_identifiers:
                first_row = seen_identifiers[identifier]
                safe_id = _safe_error_token(identifier)
                raise AppError(
                    status_code=422,
                    code="csv_duplicate_identifier",
                    message=(
                        f"Row {row_number}: duplicate identifier '{safe_id}' "
                        f"(first seen at row {first_row})."
                    ),
                    hint="Ensure every row has a unique 'identifier'.",
                )
            seen_identifiers[identifier] = row_number

            parsed_traits: dict[str, Any] = {}
            escaped_preview_traits: dict[str, Any] = {}

            for idx, col_name in enumerate(columns):
                if idx == id_col_idx:
                    continue
                cell = raw_row[idx]
                inferred_val, inferred_kind = infer_csv_trait_value(cell)
                col_types[col_name] = _merge_column_type(col_types[col_name], inferred_kind)
                if inferred_val is not None:
                    parsed_traits[col_name] = inferred_val
                    if len(preview_rows) < _PREVIEW_ROW_LIMIT:
                        escaped_preview_traits[col_name] = (
                            neutralize_csv_cell(inferred_val)
                            if isinstance(inferred_val, str)
                            else inferred_val
                        )

            users.append(
                SimUser(
                    identifier=identifier,
                    traits=_build_traits(parsed_traits, row_number),
                )
            )
            if len(preview_rows) < _PREVIEW_ROW_LIMIT:
                preview_rows.append(
                    CsvCohortPreviewRow(
                        identifier=neutralize_csv_cell(identifier),
                        traits=escaped_preview_traits,
                    )
                )
    finally:
        csv.field_size_limit(previous_limit)

    if not users:
        raise AppError(
            status_code=422,
            code="csv_empty",
            message="CSV file contains header only and 0 user rows.",
            hint="Include at least 1 user row with an 'identifier'.",
        )

    cohort_id = hashlib.sha256(raw_bytes).hexdigest()[:16]
    safe_columns = [neutralize_csv_cell(col) for col in columns]
    finalized_types = {
        neutralize_csv_cell(col): (col_types[col] or "string") for col in trait_columns
    }
    response = CsvCohortUploadResponse(
        cohort_id=cohort_id,
        size=len(users),
        columns=safe_columns,
        inferred_types=finalized_types,
        preview_rows=preview_rows,
    )
    return ParsedCsvCohort(cohort_id=cohort_id, users=users, response=response)


@dataclass(slots=True)
class _CohortCacheEntry:
    cohort: ParsedCsvCohort
    expires_at: float


class CohortCache:
    """Thread-safe bounded LRU + TTL cache for uploaded CSV cohorts."""

    def __init__(
        self,
        max_size: int = 8,
        ttl_seconds: int = 900,
        clock: Callable[[], float] | None = None,
    ) -> None:
        self._max_size = max_size
        self._ttl_seconds = ttl_seconds
        self._clock = clock or time.monotonic
        self._lock = threading.RLock()
        self._entries: OrderedDict[str, _CohortCacheEntry] = OrderedDict()

    def _purge_expired_locked(self, now: float) -> None:
        expired = [k for k, v in self._entries.items() if now >= v.expires_at]
        for key in expired:
            del self._entries[key]

    def get(self, cohort_id: str) -> ParsedCsvCohort | None:
        with self._lock:
            now = self._clock()
            entry = self._entries.get(cohort_id)
            if entry is None:
                return None
            if now >= entry.expires_at:
                del self._entries[cohort_id]
                return None
            self._entries.move_to_end(cohort_id)
            return entry.cohort

    def put(self, cohort: ParsedCsvCohort) -> None:
        with self._lock:
            now = self._clock()
            self._purge_expired_locked(now)
            cid = cohort.cohort_id
            if cid in self._entries:
                self._entries.move_to_end(cid)
            self._entries[cid] = _CohortCacheEntry(
                cohort=cohort,
                expires_at=now + self._ttl_seconds,
            )
            while len(self._entries) > self._max_size:
                self._entries.popitem(last=False)
