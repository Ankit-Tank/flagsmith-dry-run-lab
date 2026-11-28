import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  type ReactNode,
} from "react";
import {
  ApiError,
  createApiClient,
  type ApiClientConfig,
  type CohortProfile,
  type DiffResult,
  type DraftChange,
  type ExportMdResponse,
  type SourceMode,
  type SyncResponse,
} from "../api/client";
import {
  AppContext,
  appReducer,
  initialAppState,
  mergeLintFindings,
  type AppContextValue,
  type LabTabId,
} from "./appState";

const HEALTH_POLL_INTERVAL_MS = 5_000;

export interface AppProviderProps {
  children: ReactNode;
  clientConfig?: Omit<ApiClientConfig, "onWakingChange">;
  autoCheckHealth?: boolean;
  autoSyncSandbox?: boolean;
}

export function AppProvider({
  children,
  clientConfig,
  autoCheckHealth = true,
  autoSyncSandbox = true,
}: AppProviderProps) {
  const [state, dispatch] = useReducer(appReducer, initialAppState);
  const mountedRef = useRef(true);
  const didAutoSyncRef = useRef(false);
  const cohortRef = useRef(state.cohort);
  cohortRef.current = state.cohort;
  const baseUrl = clientConfig?.baseUrl;
  const fetchFn = clientConfig?.fetchFn;
  const timeoutMs = clientConfig?.timeoutMs;
  const wakeThresholdMs = clientConfig?.wakeThresholdMs;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const api = useMemo(
    () =>
      createApiClient({
        baseUrl,
        fetchFn,
        timeoutMs,
        wakeThresholdMs,
        onWakingChange: (waking) => {
          if (mountedRef.current) {
            dispatch({ type: "SET_WAKING", waking });
          }
        },
      }),
    [baseUrl, fetchFn, timeoutMs, wakeThresholdMs],
  );

  const checkHealth = useCallback(async () => {
    dispatch({ type: "HEALTH_START" });
    try {
      const result = await api.health();
      if (mountedRef.current) {
        dispatch({ type: "HEALTH_SUCCESS", payload: result });
      }
    } catch (err: unknown) {
      if (mountedRef.current) {
        const apiErr =
          err instanceof ApiError
            ? err
            : new ApiError({
                code: "network_error",
                message: "Unable to reach simulation API.",
                status: 0,
              });
        dispatch({ type: "HEALTH_ERROR", error: apiErr });
      }
    }
  }, [api]);

  useEffect(() => {
    if (!autoCheckHealth) {
      return;
    }
    void checkHealth();
  }, [autoCheckHealth, checkHealth]);

  useEffect(() => {
    if (!state.waking || state.loading.health) {
      return;
    }
    const pollTimer = setTimeout(() => {
      void checkHealth();
    }, HEALTH_POLL_INTERVAL_MS);
    return () => clearTimeout(pollTimer);
  }, [state.waking, state.loading.health, checkHealth]);

  const setMode = useCallback((mode: SourceMode) => {
    dispatch({ type: "SET_MODE", mode });
  }, []);

  const setCohortSize = useCallback((size: number) => {
    dispatch({ type: "SET_COHORT_SIZE", size });
  }, []);

  const setCohortSeed = useCallback((seed: number) => {
    dispatch({ type: "SET_COHORT_SEED", seed });
  }, []);

  const randomizeSeed = useCallback(() => {
    const nextSeed = Math.floor(1 + Math.random() * 999_999);
    dispatch({ type: "SET_COHORT_SEED", seed: nextSeed });
  }, []);

  const setCohortProfile = useCallback((profile: CohortProfile) => {
    dispatch({ type: "SET_COHORT_PROFILE", profile });
  }, []);

  const simulateSnapshot = useCallback(
    async (snapshot: SyncResponse, modeForResync: SourceMode) => {
      dispatch({ type: "SIMULATE_START" });
      try {
        const res = await api.simulate(
          {
            snapshot_id: snapshot.snapshot_id,
            cohort: cohortRef.current,
          },
          {
            mode: modeForResync,
            onResync: (fresh) => {
              if (mountedRef.current) {
                dispatch({ type: "RESYNC_OBSERVED", payload: fresh });
              }
            },
          },
        );
        if (mountedRef.current) {
          dispatch({ type: "SIMULATE_SUCCESS", payload: res });
        }
      } catch (err: unknown) {
        if (mountedRef.current) {
          const apiErr =
            err instanceof ApiError
              ? err
              : new ApiError({
                  code: "simulate_failed",
                  message: "Simulation failed.",
                  status: 0,
                });
          dispatch({ type: "SIMULATE_ERROR", error: apiErr });
        }
      }
    },
    [api],
  );

  const runSync = useCallback(async () => {
    dispatch({ type: "SYNC_START" });
    try {
      const res = await api.sync(state.mode);
      if (!mountedRef.current) {
        return;
      }
      dispatch({ type: "SYNC_SUCCESS", payload: res });
      if (res.source === "sandbox" && (res.multivariate_flags?.length ?? 0) > 0) {
        await simulateSnapshot(res, "sandbox");
      }
    } catch (err: unknown) {
      if (mountedRef.current) {
        const apiErr =
          err instanceof ApiError
            ? err
            : new ApiError({
                code: "sync_failed",
                message: "Failed to sync environment.",
                status: 0,
              });
        dispatch({ type: "SYNC_ERROR", error: apiErr });
      }
    }
  }, [api, simulateSnapshot, state.mode]);

  const runSimulation = useCallback(async () => {
    if (!state.snapshot) {
      return;
    }
    await simulateSnapshot(state.snapshot, state.mode);
  }, [simulateSnapshot, state.mode, state.snapshot]);

  const runDiff = useCallback(
    async (
      draft: Record<string, DraftChange>,
      overlapThreshold = 15,
    ): Promise<DiffResult> => {
      if (!state.snapshot) {
        throw new ApiError({
          code: "not_synced",
          message: "Sync an environment snapshot before simulating a blast radius.",
          hint: "Click Sync from Flagsmith first.",
          status: 400,
        });
      }
      return api.diff(
        {
          snapshot_id: state.snapshot.snapshot_id,
          cohort: cohortRef.current,
          draft,
          overlap_threshold: overlapThreshold,
        },
        {
          mode: state.mode,
          onResync: (fresh) => {
            if (mountedRef.current) {
              dispatch({ type: "RESYNC_OBSERVED", payload: fresh });
            }
          },
        },
      );
    },
    [api, state.mode, state.snapshot],
  );

  const exportMarkdown = useCallback(
    async (
      draft: Record<string, DraftChange>,
      overlapThreshold = 15,
    ): Promise<ExportMdResponse> => {
      if (!state.snapshot) {
        throw new ApiError({
          code: "not_synced",
          message: "Sync an environment snapshot before exporting a PR report.",
          hint: "Click Sync from Flagsmith first.",
          status: 400,
        });
      }
      return api.exportMd(
        {
          snapshot_id: state.snapshot.snapshot_id,
          cohort: cohortRef.current,
          draft,
          overlap_threshold: overlapThreshold,
        },
        {
          mode: state.mode,
          onResync: (fresh) => {
            if (mountedRef.current) {
              dispatch({ type: "RESYNC_OBSERVED", payload: fresh });
            }
          },
        },
      );
    },
    [api, state.mode, state.snapshot],
  );

  useEffect(() => {
    if (
      !autoSyncSandbox ||
      didAutoSyncRef.current ||
      state.healthStatus !== "ready" ||
      state.mode !== "sandbox" ||
      state.snapshot !== null
    ) {
      return;
    }
    didAutoSyncRef.current = true;
    void runSync();
  }, [autoSyncSandbox, runSync, state.healthStatus, state.mode, state.snapshot]);

  const setActiveTab = useCallback((tab: LabTabId) => {
    dispatch({ type: "SET_TAB", tab });
  }, []);

  const dismissError = useCallback(() => {
    dispatch({ type: "DISMISS_ERROR" });
  }, []);

  const lintFindings = useMemo(
    () => mergeLintFindings(state.syncLint, state.simLint),
    [state.syncLint, state.simLint],
  );

  const value = useMemo<AppContextValue>(
    () => ({
      state,
      lintFindings,
      checkHealth,
      setMode,
      setCohortSize,
      setCohortSeed,
      randomizeSeed,
      setCohortProfile,
      runSync,
      runSimulation,
      runDiff,
      exportMarkdown,
      setActiveTab,
      dismissError,
    }),
    [
      state,
      lintFindings,
      checkHealth,
      setMode,
      setCohortSize,
      setCohortSeed,
      randomizeSeed,
      setCohortProfile,
      runSync,
      runSimulation,
      runDiff,
      exportMarkdown,
      setActiveTab,
      dismissError,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
