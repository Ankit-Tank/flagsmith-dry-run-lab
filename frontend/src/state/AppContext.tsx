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
const MAX_COLD_START_RETRIES = 2;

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
  const wakeRetryCountRef = useRef(0);
  const simulateSeqRef = useRef(0);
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

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const syncOnlineStatus = () => {
      if (!mountedRef.current) {
        return;
      }
      const offline = typeof navigator !== "undefined" ? !navigator.onLine : false;
      dispatch({ type: "SET_OFFLINE", offline });
    };
    syncOnlineStatus();
    window.addEventListener("offline", syncOnlineStatus);
    window.addEventListener("online", syncOnlineStatus);
    return () => {
      window.removeEventListener("offline", syncOnlineStatus);
      window.removeEventListener("online", syncOnlineStatus);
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
        wakeRetryCountRef.current = 0;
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
        if (
          apiErr.code === "request_timeout" &&
          wakeRetryCountRef.current < MAX_COLD_START_RETRIES
        ) {
          wakeRetryCountRef.current += 1;
          dispatch({ type: "HEALTH_WAKE_RETRY" });
          return;
        }
        wakeRetryCountRef.current = 0;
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
    async (
      snapshot: SyncResponse,
      modeForResync: SourceMode,
      cohortOverride?: typeof cohortRef.current,
    ) => {
      simulateSeqRef.current += 1;
      const seq = simulateSeqRef.current;
      dispatch({ type: "SIMULATE_START" });
      try {
        const res = await api.simulate(
          {
            snapshot_id: snapshot.snapshot_id,
            cohort: cohortOverride ?? cohortRef.current,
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
        if (mountedRef.current && seq === simulateSeqRef.current) {
          dispatch({ type: "SIMULATE_SUCCESS", payload: res });
        }
      } catch (err: unknown) {
        if (mountedRef.current && seq === simulateSeqRef.current) {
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

  const uploadCsv = useCallback(
    async (file: File) => {
      const maxBytes = 2 * 1024 * 1024;
      if (file.size === 0) {
        dispatch({
          type: "CSV_UPLOAD_ERROR",
          error: new ApiError({
            code: "csv_empty",
            message: "Selected CSV file is empty.",
            hint: "Choose a UTF-8 CSV file with an 'identifier' header and user rows.",
            status: 422,
          }),
        });
        return;
      }
      if (file.size > maxBytes) {
        dispatch({
          type: "CSV_UPLOAD_ERROR",
          error: new ApiError({
            code: "payload_too_large",
            message: "CSV file exceeds the 2 MB maximum upload size.",
            hint: "Keep CSV uploads at or below 2 MB (2,097,152 bytes).",
            status: 413,
          }),
        });
        return;
      }

      dispatch({ type: "CSV_UPLOAD_START" });
      try {
        const uploaded = await api.uploadCsvCohort(file);
        if (!mountedRef.current) {
          return;
        }
        dispatch({ type: "CSV_UPLOAD_SUCCESS", payload: uploaded });
        if (state.snapshot && (state.snapshot.multivariate_flags?.length ?? 0) > 0) {
          await simulateSnapshot(state.snapshot, state.mode, {
            ...cohortRef.current,
            cohort_id: uploaded.cohort_id,
          });
        }
      } catch (err: unknown) {
        if (mountedRef.current) {
          const apiErr =
            err instanceof ApiError
              ? err
              : new ApiError({
                  code: "csv_upload_failed",
                  message: "Failed to upload CSV cohort.",
                  status: 0,
                });
          dispatch({ type: "CSV_UPLOAD_ERROR", error: apiErr });
        }
      }
    },
    [api, simulateSnapshot, state.mode, state.snapshot],
  );

  const clearCsvCohort = useCallback(async () => {
    dispatch({ type: "CLEAR_CSV_COHORT" });
    const nextCohort = {
      size: cohortRef.current.size,
      seed: cohortRef.current.seed,
      profile: cohortRef.current.profile,
    };
    if (state.snapshot && (state.snapshot.multivariate_flags?.length ?? 0) > 0) {
      await simulateSnapshot(state.snapshot, state.mode, nextCohort);
    }
  }, [simulateSnapshot, state.mode, state.snapshot]);

  const runSync = useCallback(
    async (modeOverride?: SourceMode) => {
      const targetMode = modeOverride ?? state.mode;
      dispatch({ type: "SYNC_START" });
      try {
        const res = await api.sync(targetMode);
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
    },
    [api, simulateSnapshot, state.mode],
  );

  const runSimulation = useCallback(async () => {
    if (!state.snapshot) {
      return;
    }
    await simulateSnapshot(state.snapshot, state.mode);
  }, [simulateSnapshot, state.mode, state.snapshot]);

  const switchToSandboxAndSync = useCallback(async () => {
    dispatch({ type: "SET_MODE", mode: "sandbox" });
    await runSync("sandbox");
  }, [runSync]);

  const retryLastAction = useCallback(async () => {
    if (state.lastFailedAction === "sync") {
      await runSync();
      return;
    }
    if (state.lastFailedAction === "simulate" && state.snapshot) {
      await runSimulation();
      return;
    }
    await checkHealth();
  }, [checkHealth, runSimulation, runSync, state.lastFailedAction, state.snapshot]);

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
    if (!autoSyncSandbox || didAutoSyncRef.current || state.healthStatus !== "ready") {
      return;
    }
    didAutoSyncRef.current = true;
    if (state.mode === "sandbox" && state.snapshot === null && !state.loading.sync) {
      void runSync("sandbox");
    }
  }, [autoSyncSandbox, runSync, state.healthStatus, state.loading.sync, state.mode, state.snapshot]);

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
      uploadCsv,
      clearCsvCohort,
      runSync,
      runSimulation,
      switchToSandboxAndSync,
      retryLastAction,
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
      uploadCsv,
      clearCsvCohort,
      runSync,
      runSimulation,
      switchToSandboxAndSync,
      retryLastAction,
      runDiff,
      exportMarkdown,
      setActiveTab,
      dismissError,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
