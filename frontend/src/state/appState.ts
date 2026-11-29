import { createContext, useContext } from "react";
import type {
  ApiError,
  CohortProfile,
  CohortSpec,
  CsvCohortUploadResponse,
  DiffResult,
  DraftChange,
  ExportMdResponse,
  HealthResponse,
  LintFinding,
  SimulateResponse,
  SourceMode,
  SyncResponse,
} from "../api/client";

export type LabTabId = "population-flow" | "overlap-exposure" | "what-if-lab";

export const COHORT_MIN_SIZE = 100;
export const COHORT_MAX_SIZE = 25_000;
export const COHORT_DEFAULT_SIZE = 10_000;
export const COHORT_DEFAULT_SEED = 42;

export function clampCohortSize(raw: number, max: number = COHORT_MAX_SIZE): number {
  const ceiling = Math.min(COHORT_MAX_SIZE, Math.max(COHORT_MIN_SIZE, max));
  if (!Number.isFinite(raw)) {
    return Math.min(COHORT_DEFAULT_SIZE, ceiling);
  }
  return Math.min(ceiling, Math.max(COHORT_MIN_SIZE, Math.round(raw)));
}

/** Server-advertised cohort cap (from /health), falling back to the global maximum. */
export function effectiveMaxCohortSize(health: HealthResponse | null): number {
  const advertised = health?.max_cohort_size;
  return typeof advertised === "number" && Number.isFinite(advertised)
    ? Math.min(COHORT_MAX_SIZE, advertised)
    : COHORT_MAX_SIZE;
}

export function mergeLintFindings(
  syncFindings: readonly LintFinding[],
  simFindings: readonly LintFinding[],
): LintFinding[] {
  const seen = new Set<string>();
  const merged: LintFinding[] = [];
  for (const item of [...syncFindings, ...simFindings]) {
    const key = `${item.code}::${item.flag ?? ""}::${item.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(item);
    }
  }
  return merged;
}

export type FailedActionKind = "health" | "sync" | "simulate" | "csv";

export interface AppState {
  health: HealthResponse | null;
  healthStatus: "idle" | "loading" | "ready" | "error";
  isOffline: boolean;
  mode: SourceMode;
  snapshot: SyncResponse | null;
  cohort: CohortSpec;
  csvCohort: CsvCohortUploadResponse | null;
  simulation: SimulateResponse | null;
  syncLint: LintFinding[];
  simLint: LintFinding[];
  loading: {
    health: boolean;
    sync: boolean;
    simulate: boolean;
    csvUpload: boolean;
  };
  waking: boolean;
  error: ApiError | null;
  lastFailedAction: FailedActionKind | null;
  activeTab: LabTabId;
}

export const initialAppState: AppState = {
  health: null,
  healthStatus: "idle",
  isOffline: false,
  mode: "sandbox",
  snapshot: null,
  cohort: {
    size: COHORT_DEFAULT_SIZE,
    seed: COHORT_DEFAULT_SEED,
    profile: "default",
  },
  csvCohort: null,
  simulation: null,
  syncLint: [],
  simLint: [],
  loading: {
    health: false,
    sync: false,
    simulate: false,
    csvUpload: false,
  },
  waking: false,
  error: null,
  lastFailedAction: null,
  activeTab: "population-flow",
};

export type AppAction =
  | { type: "SET_OFFLINE"; offline: boolean }
  | { type: "HEALTH_START" }
  | { type: "HEALTH_SUCCESS"; payload: HealthResponse }
  | { type: "HEALTH_WAKE_RETRY" }
  | { type: "HEALTH_ERROR"; error: ApiError }
  | { type: "SET_MODE"; mode: SourceMode }
  | { type: "SET_COHORT_SIZE"; size: number }
  | { type: "SET_COHORT_SEED"; seed: number }
  | { type: "SET_COHORT_PROFILE"; profile: CohortProfile }
  | { type: "CSV_UPLOAD_START" }
  | { type: "CSV_UPLOAD_SUCCESS"; payload: CsvCohortUploadResponse }
  | { type: "CSV_UPLOAD_ERROR"; error: ApiError }
  | { type: "CLEAR_CSV_COHORT" }
  | { type: "SYNC_START" }
  | { type: "SYNC_SUCCESS"; payload: SyncResponse }
  | { type: "SYNC_ERROR"; error: ApiError }
  | { type: "SIMULATE_START" }
  | { type: "SIMULATE_SUCCESS"; payload: SimulateResponse }
  | { type: "SIMULATE_ERROR"; error: ApiError }
  | { type: "RESYNC_OBSERVED"; payload: SyncResponse }
  | { type: "SET_WAKING"; waking: boolean }
  | { type: "SET_TAB"; tab: LabTabId }
  | { type: "DISMISS_ERROR" };

export function appReducer(state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case "SET_OFFLINE":
      return {
        ...state,
        isOffline: action.offline,
      };
    case "HEALTH_START":
      return {
        ...state,
        healthStatus: state.health ? "ready" : "loading",
        loading: { ...state.loading, health: true },
      };
    case "HEALTH_SUCCESS": {
      const nextMode: SourceMode =
        state.health === null
          ? action.payload.live_available
            ? action.payload.default_mode
            : "sandbox"
          : !action.payload.live_available && state.mode === "live"
            ? "sandbox"
            : state.mode;
      return {
        ...state,
        cohort: {
          ...state.cohort,
          size: clampCohortSize(state.cohort.size, effectiveMaxCohortSize(action.payload)),
        },
        health: action.payload,
        healthStatus: "ready",
        mode: nextMode,
        loading: { ...state.loading, health: false },
        waking: false,
        error: state.error?.code === "network_error" || state.error?.code === "request_timeout" ? null : state.error,
        lastFailedAction:
          state.error?.code === "network_error" || state.error?.code === "request_timeout"
            ? null
            : state.lastFailedAction,
      };
    }
    case "HEALTH_WAKE_RETRY":
      return {
        ...state,
        healthStatus: state.health ? "ready" : "loading",
        loading: { ...state.loading, health: false },
        waking: true,
      };
    case "HEALTH_ERROR":
      return {
        ...state,
        healthStatus: "error",
        loading: { ...state.loading, health: false },
        error: action.error,
        lastFailedAction: "health",
      };
    case "SET_MODE":
      if (action.mode === "live" && state.health && !state.health.live_available) {
        return state;
      }
      return { ...state, mode: action.mode };
    case "SET_COHORT_SIZE":
      return {
        ...state,
        cohort: {
          ...state.cohort,
          size: clampCohortSize(action.size, effectiveMaxCohortSize(state.health)),
        },
      };
    case "SET_COHORT_SEED":
      return {
        ...state,
        cohort: {
          ...state.cohort,
          seed: Number.isFinite(action.seed) ? Math.trunc(action.seed) : COHORT_DEFAULT_SEED,
        },
      };
    case "SET_COHORT_PROFILE":
      return {
        ...state,
        cohort: { ...state.cohort, profile: action.profile },
      };
    case "CSV_UPLOAD_START":
      return {
        ...state,
        loading: { ...state.loading, csvUpload: true },
        error: null,
        lastFailedAction: null,
      };
    case "CSV_UPLOAD_SUCCESS":
      return {
        ...state,
        csvCohort: action.payload,
        cohort: { ...state.cohort, cohort_id: action.payload.cohort_id },
        loading: { ...state.loading, csvUpload: false },
        lastFailedAction: null,
      };
    case "CSV_UPLOAD_ERROR":
      return {
        ...state,
        loading: { ...state.loading, csvUpload: false },
        error: action.error,
        lastFailedAction: "csv",
      };
    case "CLEAR_CSV_COHORT": {
      const nextCohort: CohortSpec = {
        size: state.cohort.size,
        seed: state.cohort.seed,
        profile: state.cohort.profile,
      };
      return {
        ...state,
        csvCohort: null,
        cohort: nextCohort,
      };
    }
    case "SYNC_START":
      return {
        ...state,
        loading: { ...state.loading, sync: true },
        error: null,
        lastFailedAction: null,
      };
    case "SYNC_SUCCESS":
      return {
        ...state,
        snapshot: action.payload,
        simulation: null,
        syncLint: action.payload.lint ?? [],
        simLint: [],
        loading: { ...state.loading, sync: false },
        lastFailedAction: null,
      };
    case "SYNC_ERROR":
      return {
        ...state,
        loading: { ...state.loading, sync: false },
        error: action.error,
        lastFailedAction: "sync",
      };
    case "SIMULATE_START":
      return {
        ...state,
        loading: { ...state.loading, simulate: true },
        error: null,
        lastFailedAction: null,
      };
    case "SIMULATE_SUCCESS":
      return {
        ...state,
        simulation: action.payload,
        simLint: action.payload.lint ?? [],
        loading: { ...state.loading, simulate: false },
        lastFailedAction: null,
      };
    case "SIMULATE_ERROR":
      return {
        ...state,
        loading: { ...state.loading, simulate: false },
        error: action.error,
        lastFailedAction: "simulate",
      };
    case "RESYNC_OBSERVED":
      return {
        ...state,
        snapshot: action.payload,
        syncLint: action.payload.lint ?? [],
      };
    case "SET_WAKING":
      return { ...state, waking: action.waking };
    case "SET_TAB":
      return { ...state, activeTab: action.tab };
    case "DISMISS_ERROR":
      return { ...state, error: null, lastFailedAction: null };
  }
}

export interface AppContextValue {
  state: AppState;
  lintFindings: LintFinding[];
  checkHealth: () => Promise<void>;
  setMode: (mode: SourceMode) => void;
  setCohortSize: (size: number) => void;
  setCohortSeed: (seed: number) => void;
  randomizeSeed: () => void;
  setCohortProfile: (profile: CohortProfile) => void;
  uploadCsv: (file: File) => Promise<void>;
  clearCsvCohort: () => Promise<void>;
  runSync: (modeOverride?: SourceMode) => Promise<void>;
  runSimulation: () => Promise<void>;
  switchToSandboxAndSync: () => Promise<void>;
  retryLastAction: () => Promise<void>;
  runDiff: (draft: Record<string, DraftChange>, overlapThreshold?: number) => Promise<DiffResult>;
  exportMarkdown: (
    draft: Record<string, DraftChange>,
    overlapThreshold?: number,
  ) => Promise<ExportMdResponse>;
  setActiveTab: (tab: LabTabId) => void;
  dismissError: () => void;
}

export const AppContext = createContext<AppContextValue | null>(null);

export function useAppState(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error("useAppState must be used within an AppProvider");
  }
  return ctx;
}
