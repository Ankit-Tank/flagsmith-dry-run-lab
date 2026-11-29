"""FastAPI entrypoint for Flagsmith Dry-Run Lab backend (Phase 2 core)."""

from __future__ import annotations

import asyncio
import json
import logging
import time
from collections import Counter
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path
from typing import Any, Literal

import httpx
from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from starlette.concurrency import run_in_threadpool

from app.analytics import build_overlap_matrix, build_sankey, compute_diff, group_rows_by_flag
from app.cohort import generate_cohort
from app.config import Settings, get_settings
from app.csv_cohort import CSV_MAX_BYTES, CohortCache, parse_csv_cohort
from app.engine import evaluate_cohort, evaluate_cohort_with_segments
from app.errors import AppError, register_exception_handlers
from app.export_md import render_diff_markdown
from app.flagsmith_client import fetch_environment_document
from app.linter import lint_environment, lint_simulation
from app.mutator import apply_draft
from app.schemas import (
    CohortSpec,
    CohortSummary,
    CsvCohortUploadResponse,
    DiffRequest,
    DiffResult,
    EnvironmentSnapshot,
    ExportMdResponse,
    HealthResponse,
    LintFinding,
    SimulateRequest,
    SimulateResponse,
    SimUser,
    SyncRequest,
    SyncResponse,
)
from app.security import (
    BodySizeLimitMiddleware,
    InMemoryRateLimiter,
    JsonLogFormatter,
    LiveSyncThrottle,
    RequestObservabilityMiddleware,
    SecretRedactingFilter,
    SecurityHeadersMiddleware,
    resolve_client_ip,
)
from app.snapshots import SnapshotCache, build_snapshot_from_document

SANDBOX_FIXTURE_PATH = Path(__file__).resolve().parent / "fixtures" / "sandbox_environment.json"


def _get_engine_version() -> str:
    try:
        return version("flagsmith-flag-engine")
    except PackageNotFoundError:
        return "unknown"


def _load_sandbox_document(fixture_path: Path = SANDBOX_FIXTURE_PATH) -> dict[str, Any]:
    if not fixture_path.is_file():
        raise AppError(
            status_code=500,
            code="sandbox_fixture_missing",
            message="Bundled sandbox environment fixture could not be found.",
            hint="Verify backend/app/fixtures/sandbox_environment.json exists.",
        )
    try:
        data = json.loads(fixture_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise AppError(
            status_code=500,
            code="sandbox_fixture_invalid",
            message="Bundled sandbox environment fixture is unreadable or invalid JSON.",
            hint="Inspect backend/app/fixtures/sandbox_environment.json.",
        ) from exc
    if not isinstance(data, dict):
        raise AppError(
            status_code=500,
            code="sandbox_fixture_invalid",
            message="Bundled sandbox environment fixture must be a JSON object.",
            hint=None,
        )
    return data


def _extract_client_ip(request: Request, trusted_proxy_hops: int = 0) -> str:
    peer = request.client.host if request.client else None
    return resolve_client_ip(request.headers.get("x-forwarded-for"), peer, trusted_proxy_hops)


def _replace_redactor(target: logging.Filterer, redactor: SecretRedactingFilter) -> None:
    for existing in list(target.filters):
        if isinstance(existing, SecretRedactingFilter):
            target.removeFilter(existing)
    target.addFilter(redactor)


def _configure_logging_and_redaction(settings: Settings) -> None:
    redactor = SecretRedactingFilter(settings.resolve_server_key)
    root_logger = logging.getLogger()
    if not root_logger.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(JsonLogFormatter())
        root_logger.addHandler(handler)
        root_logger.setLevel(logging.INFO)
    else:
        for handler in root_logger.handlers:
            if type(handler) is logging.StreamHandler and not isinstance(
                handler.formatter, JsonLogFormatter
            ):
                handler.setFormatter(JsonLogFormatter())
            _replace_redactor(handler, redactor)

    for logger_name in (
        "",
        "app",
        "app.access",
        "uvicorn",
        "uvicorn.access",
        "uvicorn.error",
        "httpx",
    ):
        target_logger = logging.getLogger(logger_name)
        if logger_name == "app.access" and target_logger.level == logging.NOTSET:
            target_logger.setLevel(logging.INFO)
        _replace_redactor(target_logger, redactor)


def create_app(
    settings: Settings | None = None,
    snapshot_cache: SnapshotCache | None = None,
    cohort_cache: CohortCache | None = None,
    http_client: httpx.AsyncClient | None = None,
    rate_limiter: InMemoryRateLimiter | None = None,
    live_throttle: LiveSyncThrottle | None = None,
) -> FastAPI:
    """Build and configure the FastAPI application."""
    cfg = settings or get_settings()
    _configure_logging_and_redaction(cfg)

    cache = snapshot_cache or SnapshotCache(
        max_size=8,
        ttl_seconds=cfg.SNAPSHOT_TTL_SECONDS,
    )
    uploaded_cohorts = cohort_cache or CohortCache(
        max_size=8,
        ttl_seconds=cfg.SNAPSHOT_TTL_SECONDS,
    )
    limiter = rate_limiter or InMemoryRateLimiter(max_per_minute=cfg.RATE_LIMIT_PER_MINUTE)
    throttle = live_throttle or LiveSyncThrottle(
        min_interval_seconds=cfg.LIVE_SYNC_MIN_INTERVAL_SECONDS
    )

    app = FastAPI(
        title="Flagsmith Dry-Run Lab API",
        version=cfg.APP_VERSION,
        description="Read-only blast-radius simulation API built on Flagsmith's flag engine.",
    )
    app.state.settings = cfg
    app.state.snapshot_cache = cache
    app.state.cohort_cache = uploaded_cohorts
    app.state.http_client = http_client
    app.state.rate_limiter = limiter
    app.state.live_throttle = throttle
    sim_slots = asyncio.Semaphore(cfg.MAX_CONCURRENT_SIMULATIONS)

    async def _run_heavy(func: Any, *args: Any) -> Any:
        """Run CPU-bound work off the event loop with bounded concurrency."""
        async with sim_slots:
            return await run_in_threadpool(func, *args)

    app.add_middleware(
        BodySizeLimitMiddleware,
        max_bytes=cfg.MAX_REQUEST_BODY_BYTES,
        path_max_bytes={"/cohort/csv": CSV_MAX_BYTES},
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.ALLOWED_ORIGINS,
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Content-Type", "Authorization", "X-Request-ID"],
        expose_headers=["X-Request-ID"],
    )
    app.add_middleware(SecurityHeadersMiddleware)
    app.add_middleware(RequestObservabilityMiddleware, trusted_proxy_hops=cfg.TRUSTED_PROXY_HOPS)
    register_exception_handlers(app)

    def _enforce_rate_limit(request: Request) -> None:
        limiter.check(_extract_client_ip(request, cfg.TRUSTED_PROXY_HOPS))

    @app.get("/health", response_model=HealthResponse, dependencies=[Depends(_enforce_rate_limit)])
    async def health() -> HealthResponse:
        return HealthResponse(
            status="ok",
            version=cfg.APP_VERSION,
            engine_version=_get_engine_version(),
            default_mode=cfg.DEFAULT_MODE,
            live_available=cfg.live_available,
            max_cohort_size=cfg.MAX_COHORT_SIZE,
        )

    @app.post("/sync", response_model=SyncResponse, dependencies=[Depends(_enforce_rate_limit)])
    async def sync_environment(payload: SyncRequest | None = None) -> SyncResponse:
        mode = payload.mode if payload and payload.mode is not None else cfg.DEFAULT_MODE

        if mode == "live":
            recent_id = throttle.get_recent_snapshot_id()
            if recent_id is not None:
                cached = cache.get(recent_id)
                if cached is not None:
                    return SyncResponse(
                        snapshot_id=cached.snapshot_id,
                        source=cached.source,
                        fetched_at=cached.fetched_at,
                        environment_name=cached.environment_name,
                        features=cached.features,
                        segments=cached.segments,
                        multivariate_flags=cached.multivariate_flags,
                        lint=cached.lint,
                    )

            document = await fetch_environment_document(cfg, client=app.state.http_client)
            snapshot = build_snapshot_from_document(document, source="live")
            snapshot.lint = lint_environment(snapshot)
            cache.put(snapshot)
            throttle.record(snapshot)
        else:
            document = _load_sandbox_document()
            snapshot = build_snapshot_from_document(document, source="sandbox")
            snapshot.lint = lint_environment(snapshot)
            cache.put(snapshot)

        return SyncResponse(
            snapshot_id=snapshot.snapshot_id,
            source=snapshot.source,
            fetched_at=snapshot.fetched_at,
            environment_name=snapshot.environment_name,
            features=snapshot.features,
            segments=snapshot.segments,
            multivariate_flags=snapshot.multivariate_flags,
            lint=snapshot.lint,
        )

    async def _resolve_snapshot_or_409(snapshot_id: str) -> EnvironmentSnapshot:
        cached = cache.get(snapshot_id)
        if cached is not None:
            return cached

        fresh: EnvironmentSnapshot
        recent_live: EnvironmentSnapshot | None = None
        if cfg.DEFAULT_MODE == "live" and cfg.live_available:
            recent_id = throttle.get_recent_snapshot_id()
            if recent_id is not None:
                recent_live = cache.get(recent_id)
        if recent_live is not None:
            fresh = recent_live
        elif cfg.DEFAULT_MODE == "live" and cfg.live_available:
            try:
                doc = await fetch_environment_document(cfg, client=app.state.http_client)
                fresh = build_snapshot_from_document(doc, source="live")
                fresh.lint = lint_environment(fresh)
                throttle.record(fresh)
            except AppError:
                doc = _load_sandbox_document()
                fresh = build_snapshot_from_document(doc, source="sandbox")
                fresh.lint = lint_environment(fresh)
        else:
            doc = _load_sandbox_document()
            fresh = build_snapshot_from_document(doc, source="sandbox")
            fresh.lint = lint_environment(fresh)

        if recent_live is None:
            cache.put(fresh)
        raise AppError(
            status_code=409,
            code="snapshot_expired",
            message=f"Snapshot '{snapshot_id}' was not found or has expired from cache.",
            hint="Retry with fresh_snapshot_id from error.details or call POST /sync.",
            details={"fresh_snapshot_id": fresh.snapshot_id, "source": fresh.source},
        )

    def _cohort_too_large(size: int) -> AppError:
        return AppError(
            status_code=422,
            code="cohort_too_large",
            message=f"Cohort size {size} exceeds this server's limit of {cfg.MAX_COHORT_SIZE}.",
            hint=f"Use a cohort of at most {cfg.MAX_COHORT_SIZE} users.",
            details={"max_cohort_size": cfg.MAX_COHORT_SIZE},
        )

    def _resolve_cohort_users(
        cohort_spec: CohortSpec,
    ) -> tuple[list[SimUser], Literal["synthetic", "csv"]]:
        if cohort_spec.size > cfg.MAX_COHORT_SIZE:
            raise _cohort_too_large(cohort_spec.size)
        if cohort_spec.cohort_id:
            parsed = uploaded_cohorts.get(cohort_spec.cohort_id)
            if parsed is None:
                raise AppError(
                    status_code=409,
                    code="cohort_expired",
                    message=(
                        f"Uploaded CSV cohort '{cohort_spec.cohort_id}' was not found or "
                        "has expired from cache."
                    ),
                    hint="Re-upload the CSV file or reset to a synthetic population.",
                )
            if len(parsed.users) > cfg.MAX_COHORT_SIZE:
                raise _cohort_too_large(len(parsed.users))
            return parsed.users, "csv"
        return generate_cohort(cohort_spec), "synthetic"

    @app.post(
        "/cohort/csv",
        response_model=CsvCohortUploadResponse,
        dependencies=[Depends(_enforce_rate_limit)],
    )
    async def upload_csv_cohort(request: Request) -> CsvCohortUploadResponse:
        raw_bytes = await request.body()
        parsed = await _run_heavy(parse_csv_cohort, raw_bytes)
        if len(parsed.users) > cfg.MAX_COHORT_SIZE:
            raise _cohort_too_large(len(parsed.users))
        uploaded_cohorts.put(parsed)
        return parsed.response

    def _run_diff(
        snapshot: EnvironmentSnapshot,
        payload: DiffRequest,
    ) -> tuple[DiffResult, list[LintFinding], int]:
        mutated_doc = apply_draft(snapshot.raw_document, payload.draft)
        draft_snapshot = build_snapshot_from_document(
            mutated_doc,
            source=snapshot.source,
            fetched_at=snapshot.fetched_at,
        )
        users, _ = _resolve_cohort_users(payload.cohort)

        start = time.perf_counter()
        baseline_rows, user_segments = evaluate_cohort_with_segments(snapshot, users)
        draft_rows = evaluate_cohort(draft_snapshot, users)
        timing_ms = round((time.perf_counter() - start) * 1000.0, 2)

        diff_result = compute_diff(
            snapshot=snapshot,
            users=users,
            baseline_rows=baseline_rows,
            draft_rows=draft_rows,
            user_segments=user_segments,
            overlap_threshold=payload.overlap_threshold,
            timing_ms=timing_ms,
        )
        draft_by_flag = group_rows_by_flag(draft_rows)
        draft_sankey = build_sankey(draft_snapshot, draft_by_flag, total_users=len(users))
        draft_lint = lint_simulation(draft_snapshot, draft_sankey, draft_by_flag)
        return diff_result, draft_lint, len(users)

    @app.post(
        "/simulate",
        response_model=SimulateResponse,
        dependencies=[Depends(_enforce_rate_limit)],
    )
    async def simulate(payload: SimulateRequest) -> SimulateResponse:
        snapshot = await _resolve_snapshot_or_409(payload.snapshot_id)
        result: SimulateResponse = await _run_heavy(_simulate_sync, snapshot, payload)
        return result

    def _simulate_sync(snapshot: EnvironmentSnapshot, payload: SimulateRequest) -> SimulateResponse:
        users, cohort_source = _resolve_cohort_users(payload.cohort)

        start = time.perf_counter()
        rows, user_segments = evaluate_cohort_with_segments(snapshot, users)
        timing_ms = round((time.perf_counter() - start) * 1000.0, 2)

        rows_by_flag = group_rows_by_flag(rows)
        sankey = build_sankey(snapshot, rows_by_flag, total_users=len(users))
        overlap = build_overlap_matrix(
            snapshot=snapshot,
            rows_by_flag=rows_by_flag,
            users=users,
            threshold=payload.overlap_threshold,
        )
        lint = lint_simulation(snapshot, sankey, rows_by_flag)

        seg_counter: Counter[str] = Counter({seg.name: 0 for seg in snapshot.segments})
        for matched_segs in user_segments.values():
            for seg_name in matched_segs:
                seg_counter[seg_name] += 1

        return SimulateResponse(
            snapshot_id=snapshot.snapshot_id,
            timing_ms=timing_ms,
            cohort_summary=CohortSummary(
                size=len(users),
                seed=payload.cohort.seed,
                profile=payload.cohort.profile,
                source=cohort_source,
                segment_counts=dict(sorted(seg_counter.items())),
            ),
            sankey=sankey,
            overlap=overlap,
            lint=lint,
        )

    @app.post(
        "/diff",
        response_model=DiffResult,
        dependencies=[Depends(_enforce_rate_limit)],
    )
    async def diff_draft(payload: DiffRequest) -> DiffResult:
        snapshot = await _resolve_snapshot_or_409(payload.snapshot_id)
        diff_result, _, _ = await _run_heavy(_run_diff, snapshot, payload)
        return diff_result

    @app.post(
        "/export-md",
        response_model=ExportMdResponse,
        dependencies=[Depends(_enforce_rate_limit)],
    )
    async def export_markdown(payload: DiffRequest) -> ExportMdResponse:
        snapshot = await _resolve_snapshot_or_409(payload.snapshot_id)
        diff_result, draft_lint, user_count = await _run_heavy(_run_diff, snapshot, payload)
        markdown = render_diff_markdown(
            snapshot,
            payload.cohort,
            diff_result,
            draft_lint,
            actual_cohort_size=user_count,
        )
        return ExportMdResponse(markdown=markdown)

    return app


app = create_app()
