import { lazy, Suspense, useRef, type KeyboardEvent } from "react";
import { ConnectionBar } from "./components/ConnectionBar";
import { ErrorToast } from "./components/ErrorToast";
import { PreflightPanel } from "./components/PreflightPanel";
import { WakeBanner } from "./components/WakeBanner";
import { AppProvider } from "./state/AppContext";
import { useAppState, type LabTabId } from "./state/appState";
import type { ApiClientConfig } from "./api/client";

const PopulationFlowTab = lazy(() => import("./components/tabs/PopulationFlowTab"));
const OverlapExposureTab = lazy(() => import("./components/tabs/OverlapExposureTab"));
const WhatIfLabTab = lazy(() => import("./components/tabs/WhatIfLabTab"));

interface TabDefinition {
  id: LabTabId;
  label: string;
}

const TABS: readonly TabDefinition[] = [
  { id: "population-flow", label: "Population Flow" },
  { id: "overlap-exposure", label: "Overlap Exposure" },
  { id: "what-if-lab", label: "What-If Lab" },
];

function TabLoadingFallback() {
  return (
    <div
      role="status"
      className="flex items-center justify-center rounded-lg border border-border bg-surface/60 px-4 py-12 text-xs font-mono text-zinc-400"
    >
      Loading view...
    </div>
  );
}

export function LabShell() {
  const {
    state,
    lintFindings,
    setActiveTab,
    dismissError,
    retryLastAction,
    switchToSandboxAndSync,
  } = useAppState();
  const tabRefs = useRef<Record<LabTabId, HTMLButtonElement | null>>({
    "population-flow": null,
    "overlap-exposure": null,
    "what-if-lab": null,
  });

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % TABS.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + TABS.length) % TABS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = TABS.length - 1;
    }

    if (nextIndex === null) {
      return;
    }

    const nextTab = TABS[nextIndex];
    if (!nextTab) {
      return;
    }
    event.preventDefault();
    setActiveTab(nextTab.id);
    tabRefs.current[nextTab.id]?.focus();
  };

  const activeTabId = state.activeTab;

  return (
    <div className="min-h-screen bg-canvas text-zinc-100">
      <WakeBanner visible={state.waking} />
      <ConnectionBar />
      <PreflightPanel findings={lintFindings} hasSynced={state.snapshot !== null} />

      <main className="mx-auto max-w-7xl px-3 py-4 sm:px-6">
        <div
          role="tablist"
          aria-label="Simulation views"
          className="mb-4 flex flex-wrap gap-1 border-b border-border"
        >
          {TABS.map((tab, index) => {
            const selected = activeTabId === tab.id;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[tab.id] = el;
                }}
                id={`tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={`tabpanel-${tab.id}`}
                tabIndex={selected ? 0 : -1}
                onClick={() => setActiveTab(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, index)}
                className={`-mb-px border-b-2 px-3 py-2 text-xs font-medium transition sm:px-4 sm:text-sm ${
                  selected
                    ? "border-indigo-400 text-indigo-300"
                    : "border-transparent text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div
          id={`tabpanel-${activeTabId}`}
          role="tabpanel"
          aria-labelledby={`tab-${activeTabId}`}
          tabIndex={0}
          className="min-w-0"
        >
          <Suspense fallback={<TabLoadingFallback />}>
            {activeTabId === "population-flow" ? <PopulationFlowTab /> : null}
            {activeTabId === "overlap-exposure" ? <OverlapExposureTab /> : null}
            {activeTabId === "what-if-lab" ? <WhatIfLabTab /> : null}
          </Suspense>
        </div>
      </main>

      <aside aria-label="Notifications">
        <ErrorToast
          error={state.error}
          onDismiss={dismissError}
          onRetry={
            state.lastFailedAction
              ? () => {
                  void retryLastAction();
                }
              : undefined
          }
          retryDisabled={state.loading.health || state.loading.sync || state.loading.simulate}
          showSandboxFallback={
            state.mode === "live" &&
            (state.lastFailedAction === "sync" ||
              state.error?.code.startsWith("flagsmith_") === true ||
              state.error?.code === "live_not_configured")
          }
          onSwitchToSandbox={() => {
            void switchToSandboxAndSync();
          }}
          sandboxFallbackDisabled={state.loading.sync || state.loading.simulate}
        />
      </aside>
    </div>
  );
}

export interface AppProps {
  clientConfig?: Omit<ApiClientConfig, "onWakingChange">;
  autoCheckHealth?: boolean;
  autoSyncSandbox?: boolean;
}

export function App({
  clientConfig,
  autoCheckHealth = true,
  autoSyncSandbox = true,
}: AppProps) {
  return (
    <AppProvider
      clientConfig={clientConfig}
      autoCheckHealth={autoCheckHealth}
      autoSyncSandbox={autoSyncSandbox}
    >
      <LabShell />
    </AppProvider>
  );
}

export default App;
