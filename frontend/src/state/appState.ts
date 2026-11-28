import { createContext, useContext } from "react";
import type {
  ApiError,
  CohortProfile,
  CohortSpec,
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

export function clampCohortSize(raw: number): number {
  if (!Number.isFinite(raw)) {
    return COHORT_DEFAULT_SIZE;
  }
  return Math.min(COHORT_MAX_SIZE, Math.max(COHORT_MIN_SIZE, Math.round(raw)));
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

export interface AppState {
  health: HealthResponse | null;
  healthStatus: "idle" | "loading" | "ready" | "error";
  mode: SourceMode;
  snapshot: SyncResponse | null;
  cohort: CohortSpec;
  simulation: SimulateResponse | null;
  syncLint: LintFinding[];
  simLint: LintFinding[];
  loading: {
    health: boolean;
    sync: boolean;
    simulate: boolean;
  };
  waking: boolean;
  error: ApiError | null;
  activeTab: LabTabId;
}

export const initialAppState: AppState = {
  health: null,
  healthStatus: "idle",
  mode: "sandbox",
  snapshot: null,
  cohort: {
    size: COHORT_DEFAULT_SIZE,
    seed: COHORT_DEFAULT_SEED,
    profile: "default",
  },
  simulation: null,
  syncLint: [],
  simLint: [],
  loading: {
    health: false,
    sync: false,
    simulate: false,
  },
  waking: false,
  error: null,
  activeTab: "population-flow",
};

export type AppAction =
  | { type: "HEALTH_START" }
  | { type: "HEALTH_SUCCESS"; payload: HealthResponse }
  | { type: "HEALTH_ERROR"; error: ApiError }
  | { type: "SET_MODE"; mode: SourceMode }
  | { type: "SET_COHORT_SIZE"; size: number }
  | { type: "SET_COHORT_SEED"; seed: number }
  | { type: "SET_COHORT_PROFILE"; profile: CohortProfile }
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
        health: action.payload,
        healthStatus: "ready",
        mode: nextMode,
        loading: { ...state.loading, health: false },
        error: state.error?.code === "network_error" ? null : state.error,
      };
    }
    case "HEALTH_ERROR":
      return {
        ...state,
        healthStatus: "error",
        loading: { ...state.loading, health: false },
        error: action.error,
      };
    case "SET_MODE":
      if (action.mode === "live" && state.health && !state.health.live_available) {
        return state;
      }
      return { ...state, mode: action.mode };
    case "SET_COHORT_SIZE":
      return {
        ...state,
        cohort: { ...state.cohort, size: clampCohortSize(action.size) },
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
    case "SYNC_START":
      return {
        ...state,
        loading: { ...state.loading, sync: true },
        error: null,
      };
    case "SYNC_SUCCESS":
      return {
        ...state,
        snapshot: action.payload,
        simulation: null,
        syncLint: action.payload.lint ?? [],
        simLint: [],
        loading: { ...state.loading, sync: false },
      };
    case "SYNC_ERROR":
      return {
        ...state,
        loading: { ...state.loading, sync: false },
        error: action.error,
      };
    case "SIMULATE_START":
      return {
        ...state,
        loading: { ...state.loading, simulate: true },
        error: null,
      };
    case "SIMULATE_SUCCESS":
      return {
        ...state,
        simulation: action.payload,
        simLint: action.payload.lint ?? [],
        loading: { ...state.loading, simulate: false },
      };
    case "SIMULATE_ERROR":
      return {
        ...state,
        loading: { ...state.loading, simulate: false },
        error: action.error,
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
      return { ...state, error: null };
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
  runSync: () => Promise<void>;
  runSimulation: () => Promise<void>;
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
