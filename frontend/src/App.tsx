import {
  lazy,
  Suspense,
  useRef,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { ConnectionBar } from "./components/ConnectionBar";
import { LogoMark } from "./components/LogoMark";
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
  hint: string;
  icon: ReactNode;
}

const ICON_PROPS = {
  width: 18,
  height: 18,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.7,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

const TABS: readonly TabDefinition[] = [
  {
    id: "population-flow",
    label: "Population Flow",
    hint: "Cohort to segment to variant",
    icon: (
      <svg {...ICON_PROPS}>
        <path d="M3 6h5c4 0 4 12 8 12h5" />
        <path d="M3 12h6c3 0 3-6 7-6h5" />
        <circle cx="3" cy="6" r="1" />
        <circle cx="21" cy="18" r="1" />
      </svg>
    ),
  },
  {
    id: "overlap-exposure",
    label: "Overlap Exposure",
    hint: "Experiment collision matrix",
    icon: (
      <svg {...ICON_PROPS}>
        <circle cx="9" cy="12" r="6" />
        <circle cx="15" cy="12" r="6" />
      </svg>
    ),
  },
  {
    id: "what-if-lab",
    label: "What-If Lab",
    hint: "Blast radius before you ship",
    icon: (
      <svg {...ICON_PROPS}>
        <path d="M9 3h6" />
        <path d="M10 3v6L4.5 19a1.5 1.5 0 0 0 1.3 2.2h12.4a1.5 1.5 0 0 0 1.3-2.2L14 9V3" />
        <path d="M7.5 15h9" />
      </svg>
    ),
  },
];

function TabLoadingFallback() {
  return (
    <div
      role="status"
      className="flex items-center justify-center gap-3 rounded-lg border border-border bg-surface/60 px-4 py-12 font-mono text-xs text-zinc-400"
    >
      <span
        aria-hidden="true"
        className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-accent border-t-transparent motion-reduce:animate-none"
      />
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
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (currentIndex + 1) % TABS.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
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

  const snapshot = state.snapshot;

  return (
    <div className="min-h-screen text-zinc-100">
      <WakeBanner visible={state.waking} />

      {/* Brand bar */}
      <div className="rise px-3 pt-4 sm:px-6" style={{ "--d": "0s" } as CSSProperties}>
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <LogoMark size={44} className="shrink-0 drop-shadow-[0_0_14px_rgba(186,249,26,0.45)]" />
            <div className="min-w-0">
              <h1 className="truncate text-lg font-medium tracking-tight text-white sm:text-xl">
                Flagsmith Dry-Run Lab
              </h1>
              <p className="truncate text-xs text-zinc-400">
                Simulate the blast radius of a flag change before you ship it
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs">
            {snapshot ? (
              <span className="hidden items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-zinc-300 sm:inline-flex">
                <span
                  aria-hidden="true"
                  className="inline-block h-2 w-2 animate-glow-pulse rounded-full bg-accent motion-reduce:animate-none"
                />
                {snapshot.features?.length ?? 0} flags &middot; {snapshot.segments?.length ?? 0}{" "}
                segments
              </span>
            ) : null}
            <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/30 bg-accent/10 px-3 py-1.5 text-accent-soft">
              <span aria-hidden="true">&#9679;</span> Read-only
            </span>
          </div>
        </div>
      </div>

      <div className="rise" style={{ "--d": "0.12s" } as CSSProperties}>
        <ConnectionBar />
      </div>
      <div className="rise" style={{ "--d": "0.24s" } as CSSProperties}>
        <PreflightPanel findings={lintFindings} hasSynced={state.snapshot !== null} />
      </div>

      <main className="mx-auto max-w-7xl px-3 pb-36 pt-2 sm:px-6">
        <div
          key={activeTabId}
          id={`tabpanel-${activeTabId}`}
          role="tabpanel"
          aria-labelledby={`tab-${activeTabId}`}
          tabIndex={0}
          className="min-w-0"
        >
          <Suspense fallback={<TabLoadingFallback />}>
            <div className="tab-enter space-y-4">
              {activeTabId === "population-flow" ? <PopulationFlowTab /> : null}
              {activeTabId === "overlap-exposure" ? <OverlapExposureTab /> : null}
              {activeTabId === "what-if-lab" ? <WhatIfLabTab /> : null}
            </div>
          </Suspense>
        </div>
      </main>

      {/* Floating dock navigation */}
      <nav
        aria-label="Primary"
        className="fixed inset-x-0 bottom-4 z-30 flex justify-center px-3"
      >
        <div
          role="tablist"
          aria-label="Simulation views"
          className="relative grid grid-cols-3 gap-1 rounded-full border border-white/10 bg-canvas/80 p-1.5 shadow-[0_20px_60px_-15px_rgba(0,0,0,0.9)] backdrop-blur-xl"
        >
          <span
            aria-hidden="true"
            className="absolute inset-y-1.5 left-1.5 w-[calc((100%-0.75rem-0.5rem)/3)] rounded-full bg-accent shadow-glow transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
            style={{
              transform: `translateX(calc(${TABS.findIndex((t) => t.id === activeTabId)} * (100% + 0.25rem)))`,
            }}
          />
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
                className={`relative z-10 flex items-center justify-center gap-2 rounded-full px-3 py-2.5 text-sm font-medium sm:px-6 ${
                  selected ? "text-ink" : "text-zinc-300 hover:text-white"
                }`}
              >
                {tab.icon}
                <span className="max-sm:sr-only">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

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
