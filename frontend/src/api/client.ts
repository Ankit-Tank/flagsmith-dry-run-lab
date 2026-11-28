import type { components } from "./types.gen";

export type HealthResponse = components["schemas"]["HealthResponse"];
export type SyncRequest = components["schemas"]["SyncRequest"];
export type SyncResponse = components["schemas"]["SyncResponse"];
export type SimulateRequest = components["schemas"]["SimulateRequest"];
export type SimulateResponse = components["schemas"]["SimulateResponse"];
export type DiffRequest = components["schemas"]["DiffRequest"];
export type DiffResult = components["schemas"]["DiffResult"];
export type MigrationItem = components["schemas"]["MigrationItem"];
export type SegmentImpact = components["schemas"]["SegmentImpact"];
export type ExportMdResponse = components["schemas"]["ExportMdResponse"];
export type CohortSpec = components["schemas"]["CohortSpec"];
export type CohortSummary = components["schemas"]["CohortSummary"];
export type CsvCohortPreviewRow = components["schemas"]["CsvCohortPreviewRow"];
export type CsvCohortUploadResponse = components["schemas"]["CsvCohortUploadResponse"];
export type LintFinding = components["schemas"]["LintFinding"];
export type DraftChange = components["schemas"]["DraftChange"];
export type MultivariateFlagSummary = components["schemas"]["MultivariateFlagSummary"];
export type SankeyNode = components["schemas"]["SankeyNode"];
export type SankeyLink = components["schemas"]["SankeyLink"];
export type SankeyAnomaly = components["schemas"]["SankeyAnomaly"];
export type SankeyData = components["schemas"]["SankeyData"];
export type SampleUser = components["schemas"]["SampleUser"];
export type OverlapCell = components["schemas"]["OverlapCell"];
export type OverlapMatrix = components["schemas"]["OverlapMatrix"];
export type SourceMode = HealthResponse["default_mode"];
export type CohortProfile = CohortSpec["profile"];
export type LintSeverity = LintFinding["severity"];

export interface ApiErrorEnvelope {
  error: {
    code: string;
    message: string;
    hint?: string | null;
    details?: Record<string, unknown> | null;
  };
}

export class ApiError extends Error {
  readonly code: string;
  readonly hint: string | null;
  readonly status: number;
  readonly details: Record<string, unknown> | null;

  constructor(params: {
    code: string;
    message: string;
    hint?: string | null;
    status: number;
    details?: Record<string, unknown> | null;
  }) {
    super(params.message);
    this.name = "ApiError";
    this.code = params.code;
    this.hint = params.hint ?? null;
    this.status = params.status;
    this.details = params.details ?? null;
  }
}

export interface RequestOptions {
  signal?: AbortSignal;
  baseUrl?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  wakeThresholdMs?: number;
  onWakingChange?: (waking: boolean) => void;
}

export interface SnapshotRequestOptions extends RequestOptions {
  mode?: SourceMode;
  onResync?: (snapshot: SyncResponse) => void;
}

export interface ApiClientConfig {
  baseUrl?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  wakeThresholdMs?: number;
  onWakingChange?: (waking: boolean) => void;
}

export interface ApiClient {
  health: (options?: RequestOptions) => Promise<HealthResponse>;
  sync: (mode?: SourceMode, options?: RequestOptions) => Promise<SyncResponse>;
  uploadCsvCohort: (
    file: Blob,
    options?: RequestOptions,
  ) => Promise<CsvCohortUploadResponse>;
  simulate: (
    body: Omit<SimulateRequest, "overlap_threshold"> & { overlap_threshold?: number },
    options?: SnapshotRequestOptions,
  ) => Promise<SimulateResponse>;
  diff: (
    body: Omit<DiffRequest, "overlap_threshold"> & { overlap_threshold?: number },
    options?: SnapshotRequestOptions,
  ) => Promise<DiffResult>;
  exportMd: (
    body: Omit<DiffRequest, "overlap_threshold"> & { overlap_threshold?: number },
    options?: SnapshotRequestOptions,
  ) => Promise<ExportMdResponse>;
}

const DEFAULT_BASE_URL = "http://localhost:8005";
export const REQUEST_TIMEOUT_MS = 30_000;
export const WAKE_THRESHOLD_MS = 3_000;

interface RuntimeAppConfig {
  API_BASE_URL?: string;
}

declare global {
  interface Window {
    __APP_CONFIG__?: RuntimeAppConfig;
  }
}

export function resolveApiBaseUrl(override?: string): string {
  const fallbackBaseUrl =
    typeof window !== "undefined" && window.location.hostname === "127.0.0.1"
      ? "http://127.0.0.1:8005"
      : DEFAULT_BASE_URL;
  const runtimeRaw =
    typeof window !== "undefined" ? window.__APP_CONFIG__?.API_BASE_URL : undefined;
  const runtimeUrl =
    typeof runtimeRaw === "string" && runtimeRaw.trim().length > 0 ? runtimeRaw : undefined;
  const viteRaw = import.meta.env.VITE_API_BASE_URL;
  const viteUrl = typeof viteRaw === "string" && viteRaw.trim().length > 0 ? viteRaw : undefined;
  const raw = override ?? runtimeUrl ?? viteUrl ?? fallbackBaseUrl;
  return raw.trim().replace(/\/+$/, "") || fallbackBaseUrl;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseApiErrorPayload(payload: unknown, status: number): ApiError {
  if (isRecord(payload) && isRecord(payload.error)) {
    const rawError = payload.error;
    const code = typeof rawError.code === "string" && rawError.code ? rawError.code : `http_${status}`;
    const message =
      typeof rawError.message === "string" && rawError.message
        ? rawError.message
        : `Request failed with status ${status}.`;
    const hint = typeof rawError.hint === "string" ? rawError.hint : null;
    const details = isRecord(rawError.details) ? rawError.details : null;
    return new ApiError({ code, message, hint, status, details });
  }

  return new ApiError({
    code: `http_${status}`,
    message: `Request failed with status ${status}.`,
    hint: null,
    status,
  });
}

function combineSignals(
  timeoutSignal: AbortSignal,
  callerSignal?: AbortSignal,
): { signal: AbortSignal; cleanup: () => void } {
  if (!callerSignal) {
    return { signal: timeoutSignal, cleanup: () => {} };
  }

  const combined = new AbortController();
  if (callerSignal.aborted) {
    combined.abort(callerSignal.reason);
    return { signal: combined.signal, cleanup: () => {} };
  }
  if (timeoutSignal.aborted) {
    combined.abort(timeoutSignal.reason);
    return { signal: combined.signal, cleanup: () => {} };
  }

  const onCallerAbort = () => combined.abort(callerSignal.reason);
  const onTimeoutAbort = () => combined.abort(timeoutSignal.reason);

  callerSignal.addEventListener("abort", onCallerAbort, { once: true });
  timeoutSignal.addEventListener("abort", onTimeoutAbort, { once: true });

  return {
    signal: combined.signal,
    cleanup: () => {
      callerSignal.removeEventListener("abort", onCallerAbort);
      timeoutSignal.removeEventListener("abort", onTimeoutAbort);
    },
  };
}

async function requestJson<TResponse>(
  path: string,
  init: { method: "GET" | "POST"; body?: unknown; rawBody?: Blob; contentType?: string },
  options: RequestOptions = {},
): Promise<TResponse> {
  const baseUrl = resolveApiBaseUrl(options.baseUrl);
  const fetchFn = options.fetchFn ?? fetch;
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const wakeThresholdMs = options.wakeThresholdMs ?? WAKE_THRESHOLD_MS;

  const timeoutController = new AbortController();
  let didTimeout = false;
  let didTriggerWaking = false;

  const wakeTimer = setTimeout(() => {
    didTriggerWaking = true;
    options.onWakingChange?.(true);
  }, wakeThresholdMs);

  const timeoutTimer = setTimeout(() => {
    didTimeout = true;
    timeoutController.abort();
  }, timeoutMs);

  const { signal, cleanup } = combineSignals(timeoutController.signal, options.signal);

  try {
    const headers: Record<string, string> = { Accept: "application/json" };
    let requestBody: BodyInit | undefined;
    if (init.rawBody !== undefined) {
      headers["Content-Type"] = init.contentType ?? "text/csv";
      requestBody = init.rawBody;
    } else if (init.body !== undefined) {
      headers["Content-Type"] = "application/json";
      requestBody = JSON.stringify(init.body);
    }

    const response = await fetchFn(`${baseUrl}${path}`, {
      method: init.method,
      headers,
      body: requestBody,
      signal,
    });

    const rawText = await response.text();
    let parsed: unknown = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText) as unknown;
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      throw parseApiErrorPayload(parsed, response.status);
    }

    if (parsed === null) {
      throw new ApiError({
        code: "invalid_json",
        message: "Server returned an empty or non-JSON response.",
        hint: "Verify simulator-api is running and healthy.",
        status: response.status,
      });
    }

    return parsed as TResponse;
  } catch (err: unknown) {
    if (err instanceof ApiError) {
      throw err;
    }
    if (didTimeout) {
      throw new ApiError({
        code: "request_timeout",
        message: `Request timed out after ${Math.round(timeoutMs / 1000)}s.`,
        hint: "The simulation engine may still be waking up; try again shortly.",
        status: 408,
      });
    }
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new ApiError({
        code: "request_aborted",
        message: "Request was cancelled.",
        hint: null,
        status: 0,
      });
    }
    const detail = err instanceof Error ? err.message : "Network request failed.";
    throw new ApiError({
      code: "network_error",
      message: `Unable to reach simulation API (${detail}).`,
      hint: "Ensure simulator-api is running and reachable, or wait for cold start.",
      status: 0,
    });
  } finally {
    clearTimeout(wakeTimer);
    clearTimeout(timeoutTimer);
    cleanup();
    if (didTriggerWaking) {
      options.onWakingChange?.(false);
    }
  }
}

function resolveResyncMode(err: ApiError, explicitMode?: SourceMode): SourceMode {
  if (explicitMode) {
    return explicitMode;
  }
  const source = err.details?.source;
  if (source === "live" || source === "sandbox") {
    return source;
  }
  return "sandbox";
}

async function withSnapshotResync<TBody extends { snapshot_id: string }, TResponse>(
  path: string,
  body: TBody,
  options: SnapshotRequestOptions = {},
): Promise<TResponse> {
  try {
    return await requestJson<TResponse>(path, { method: "POST", body }, options);
  } catch (err: unknown) {
    if (err instanceof ApiError && err.code === "snapshot_expired") {
      const resyncMode = resolveResyncMode(err, options.mode);
      const freshSnapshot = await sync(resyncMode, options);
      options.onResync?.(freshSnapshot);
      return await requestJson<TResponse>(
        path,
        {
          method: "POST",
          body: { ...body, snapshot_id: freshSnapshot.snapshot_id },
        },
        options,
      );
    }
    throw err;
  }
}

export async function health(options?: RequestOptions): Promise<HealthResponse> {
  return requestJson<HealthResponse>("/health", { method: "GET" }, options);
}

export async function sync(mode: SourceMode = "sandbox", options?: RequestOptions): Promise<SyncResponse> {
  const payload: SyncRequest = { mode };
  return requestJson<SyncResponse>("/sync", { method: "POST", body: payload }, options);
}

export async function uploadCsvCohort(
  file: Blob,
  options?: RequestOptions,
): Promise<CsvCohortUploadResponse> {
  return requestJson<CsvCohortUploadResponse>(
    "/cohort/csv",
    { method: "POST", rawBody: file, contentType: "text/csv" },
    options,
  );
}

export async function simulate(
  body: Omit<SimulateRequest, "overlap_threshold"> & { overlap_threshold?: number },
  options?: SnapshotRequestOptions,
): Promise<SimulateResponse> {
  const payload: SimulateRequest = {
    ...body,
    overlap_threshold: body.overlap_threshold ?? 15,
  };
  return withSnapshotResync<SimulateRequest, SimulateResponse>("/simulate", payload, options);
}

export async function diff(
  body: Omit<DiffRequest, "overlap_threshold"> & { overlap_threshold?: number },
  options?: SnapshotRequestOptions,
): Promise<DiffResult> {
  const payload: DiffRequest = {
    ...body,
    overlap_threshold: body.overlap_threshold ?? 15,
  };
  return withSnapshotResync<DiffRequest, DiffResult>("/diff", payload, options);
}

export async function exportMd(
  body: Omit<DiffRequest, "overlap_threshold"> & { overlap_threshold?: number },
  options?: SnapshotRequestOptions,
): Promise<ExportMdResponse> {
  const payload: DiffRequest = {
    ...body,
    overlap_threshold: body.overlap_threshold ?? 15,
  };
  return withSnapshotResync<DiffRequest, ExportMdResponse>("/export-md", payload, options);
}

export function createApiClient(config: ApiClientConfig = {}): ApiClient {
  let activeSlowRequests = 0;

  const trackWaking = (isWaking: boolean) => {
    if (isWaking) {
      activeSlowRequests += 1;
      config.onWakingChange?.(true);
    } else {
      activeSlowRequests = Math.max(0, activeSlowRequests - 1);
      if (activeSlowRequests === 0) {
        config.onWakingChange?.(false);
      }
    }
  };

  const mergeOptions = <T extends RequestOptions>(opts?: T): T =>
    ({
      baseUrl: config.baseUrl,
      fetchFn: config.fetchFn,
      timeoutMs: config.timeoutMs,
      wakeThresholdMs: config.wakeThresholdMs,
      ...opts,
      onWakingChange: (waking: boolean) => {
        trackWaking(waking);
        opts?.onWakingChange?.(waking);
      },
    }) as T;

  return {
    health: (opts) => health(mergeOptions(opts)),
    sync: (mode, opts) => sync(mode, mergeOptions(opts)),
    uploadCsvCohort: (file, opts) => uploadCsvCohort(file, mergeOptions(opts)),
    simulate: (body, opts) => simulate(body, mergeOptions(opts)),
    diff: (body, opts) => diff(body, mergeOptions(opts)),
    exportMd: (body, opts) => exportMd(body, mergeOptions(opts)),
  };
}
