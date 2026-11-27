import { COHORT_MAX_SIZE, COHORT_MIN_SIZE, useAppState } from "../state/appState";
import type { CohortProfile } from "../api/client";

const COHORT_PRESETS = [
  { label: "1k", value: 1_000 },
  { label: "5k", value: 5_000 },
  { label: "10k", value: 10_000 },
  { label: "25k", value: 25_000 },
] as const;

const PROFILE_OPTIONS: readonly { label: string; value: CohortProfile }[] = [
  { label: "Default", value: "default" },
  { label: "Enterprise heavy", value: "enterprise_heavy" },
  { label: "Mobile heavy", value: "mobile_heavy" },
];

function formatTimestamp(isoString: string): string {
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) {
    return isoString;
  }
  return parsed.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function ConnectionBar() {
  const {
    state,
    setMode,
    setCohortSize,
    setCohortSeed,
    randomizeSeed,
    setCohortProfile,
    runSync,
    runSimulation,
  } = useAppState();

  const { health, mode, snapshot, cohort, simulation, loading } = state;
  const liveDisabled = health !== null && !health.live_available;
  const liveDisabledReason =
    "Live mode unavailable: FLAGSMITH_SERVER_KEY is not configured on the backend.";

  return (
    <header className="border-b border-border bg-surface">
      <div className="mx-auto max-w-7xl space-y-3 px-3 py-3 sm:px-6">
        {/* Top row: brand, mode switch, snapshot badge, action buttons */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="inline-flex h-6 w-6 items-center justify-center rounded border border-indigo-400/40 bg-indigo-500/20 font-mono text-xs font-bold text-indigo-300"
              >
                DR
              </span>
              <h1 className="text-sm font-semibold tracking-tight text-zinc-100 sm:text-base">
                Flagsmith Dry-Run Lab
              </h1>
            </div>

            {/* Mode segmented switch */}
            <div
              role="group"
              aria-label="Environment source mode"
              className="inline-flex rounded-md border border-border bg-canvas p-0.5"
            >
              <button
                type="button"
                aria-pressed={mode === "live"}
                disabled={liveDisabled}
                title={liveDisabled ? liveDisabledReason : "Use live Flagsmith instance"}
                aria-describedby={liveDisabled ? "live-mode-hint" : undefined}
                onClick={() => setMode("live")}
                className={`rounded px-2.5 py-1 text-xs font-medium transition ${
                  mode === "live"
                    ? "bg-indigo-600 text-white"
                    : "text-zinc-300 hover:text-white"
                } disabled:cursor-not-allowed disabled:text-zinc-500`}
              >
                Live
              </button>
              <button
                type="button"
                aria-pressed={mode === "sandbox"}
                onClick={() => setMode("sandbox")}
                className={`rounded px-2.5 py-1 text-xs font-medium transition ${
                  mode === "sandbox"
                    ? "bg-indigo-600 text-white"
                    : "text-zinc-300 hover:text-white"
                }`}
              >
                Sandbox
              </button>
            </div>
            {liveDisabled ? (
              <span id="live-mode-hint" className="sr-only">
                {liveDisabledReason}
              </span>
            ) : null}

            {/* Environment & source badge */}
            <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-md border border-border bg-panel px-2.5 py-1 text-xs">
              {snapshot ? (
                <>
                  <span className="inline-flex items-center gap-1 rounded border border-indigo-400/40 bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-indigo-200">
                    {snapshot.source}
                  </span>
                  <span className="truncate font-mono text-zinc-100">
                    {snapshot.environment_name}
                  </span>
                  <span className="font-mono text-zinc-400" title={snapshot.fetched_at}>
                    @{formatTimestamp(snapshot.fetched_at)}
                  </span>
                </>
              ) : (
                <span className="font-mono text-zinc-400">Not synced</span>
              )}
            </div>
          </div>

          {/* Primary actions */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                void runSync();
              }}
              disabled={loading.sync}
              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-panel px-3 py-1.5 text-xs font-medium text-zinc-100 transition hover:border-indigo-400/60 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loading.sync ? "Syncing..." : "Sync from Flagsmith"}
            </button>
            <button
              type="button"
              onClick={() => {
                void runSimulation();
              }}
              disabled={!snapshot || loading.simulate}
              className="inline-flex items-center gap-1.5 rounded-md border border-indigo-400/50 bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loading.simulate ? "Simulating..." : "Run simulation"}
            </button>
          </div>
        </div>

        {/* Bottom row: cohort controls, seed, profile, read-only & timing summary */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/80 pt-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            {/* Cohort size presets + slider + numeric input */}
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="cohort-size-number" className="font-medium text-zinc-300">
                Cohort size
              </label>
              <div className="inline-flex rounded border border-border bg-canvas p-0.5">
                {COHORT_PRESETS.map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    onClick={() => setCohortSize(preset.value)}
                    aria-pressed={cohort.size === preset.value}
                    className={`rounded px-2 py-0.5 font-mono text-[11px] transition ${
                      cohort.size === preset.value
                        ? "bg-indigo-600 text-white"
                        : "text-zinc-300 hover:text-white"
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <input
                aria-label="Cohort size slider"
                type="range"
                min={COHORT_MIN_SIZE}
                max={COHORT_MAX_SIZE}
                step={100}
                value={cohort.size}
                onChange={(e) => setCohortSize(Number(e.target.value))}
                className="h-1.5 w-24 cursor-pointer accent-indigo-500 sm:w-32"
              />
              <input
                id="cohort-size-number"
                aria-label="Cohort size input"
                type="number"
                min={COHORT_MIN_SIZE}
                max={COHORT_MAX_SIZE}
                value={cohort.size}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  if (!Number.isNaN(next)) {
                    setCohortSize(next);
                  }
                }}
                className="w-20 rounded border border-border bg-canvas px-2 py-1 font-mono text-xs text-zinc-100"
              />
              <span className="text-zinc-400">synthetic population</span>
            </div>

            {/* Seed input + button */}
            <div className="flex items-center gap-1.5">
              <label htmlFor="cohort-seed-input" className="font-medium text-zinc-300">
                Seed
              </label>
              <input
                id="cohort-seed-input"
                aria-label="Cohort seed"
                type="number"
                value={cohort.seed}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  if (!Number.isNaN(next)) {
                    setCohortSeed(next);
                  }
                }}
                className="w-20 rounded border border-border bg-canvas px-2 py-1 font-mono text-xs text-zinc-100"
              />
              <button
                type="button"
                onClick={randomizeSeed}
                className="rounded border border-border bg-panel px-2 py-1 text-xs text-zinc-200 transition hover:border-indigo-400/60 hover:text-white"
              >
                New seed
              </button>
            </div>

            {/* Profile select */}
            <div className="flex items-center gap-1.5">
              <label htmlFor="cohort-profile-select" className="font-medium text-zinc-300">
                Profile
              </label>
              <select
                id="cohort-profile-select"
                value={cohort.profile}
                onChange={(e) => setCohortProfile(e.target.value as CohortProfile)}
                className="rounded border border-border bg-canvas px-2 py-1 font-mono text-xs text-zinc-100"
              >
                {PROFILE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Read-only notice + measured timing */}
          <div className="flex flex-wrap items-center gap-3 text-zinc-400">
            {simulation ? (
              <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] text-emerald-200">
                Evaluated {simulation.cohort_summary.size.toLocaleString()} users in{" "}
                {simulation.timing_ms.toFixed(2)} ms, locally
              </span>
            ) : null}
            <span>Read-only: never writes to Flagsmith.</span>
          </div>
        </div>
      </div>
    </header>
  );
}
