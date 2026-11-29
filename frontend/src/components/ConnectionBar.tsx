import { useRef, useState, type ChangeEvent } from "react";
import { COHORT_MIN_SIZE, effectiveMaxCohortSize, useAppState } from "../state/appState";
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
    uploadCsv,
    clearCsvCohort,
    runSync,
    runSimulation,
  } = useAppState();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [showCsvPreview, setShowCsvPreview] = useState(true);

  const { health, mode, snapshot, cohort, csvCohort, simulation, loading } = state;
  const usingCsv = csvCohort !== null;
  const cohortMax = effectiveMaxCohortSize(health);
  const liveDisabled = health !== null && !health.live_available;
  const liveDisabledReason =
    "Live mode unavailable: FLAGSMITH_SERVER_KEY is not configured on the backend.";

  const handleCsvFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }
    setShowCsvPreview(true);
    void uploadCsv(file);
  };

  const fillPct = ((cohort.size - COHORT_MIN_SIZE) / Math.max(1, cohortMax - COHORT_MIN_SIZE)) * 100;

  return (
    <header className="px-3 pt-4 sm:px-6">
      <div className="mx-auto max-w-7xl animate-fade-up space-y-3">
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.9fr)_minmax(0,1fr)]">
          {/* Tile 1: environment source */}
          <section aria-label="Environment source" className="glass-card flex flex-col justify-between gap-4 rounded-2xl p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-zinc-500">Source</p>
              {snapshot ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-indigo-400/40 bg-indigo-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-indigo-200">
                  {snapshot.source}
                </span>
              ) : null}
            </div>

            {/* Mode segmented switch with sliding thumb */}
            <div
              role="group"
              aria-label="Environment source mode"
              className="relative grid grid-cols-2 rounded-full border border-white/10 bg-canvas/70 p-1"
            >
              <span
                aria-hidden="true"
                className="absolute inset-y-1 left-1 w-[calc(50%-4px)] rounded-full bg-accent shadow-glow transition-transform duration-300 ease-out"
                style={{ transform: mode === "live" ? "translateX(0)" : "translateX(100%)" }}
              />
              <button
                type="button"
                aria-pressed={mode === "live"}
                disabled={liveDisabled}
                title={liveDisabled ? liveDisabledReason : "Use live Flagsmith instance"}
                aria-describedby={liveDisabled ? "live-mode-hint" : undefined}
                onClick={() => setMode("live")}
                className={`relative z-10 rounded-full px-3 py-1.5 text-xs font-medium ${
                  mode === "live" ? "text-ink" : "text-zinc-300 hover:text-white"
                } disabled:cursor-not-allowed disabled:text-zinc-500`}
              >
                Live
              </button>
              <button
                type="button"
                aria-pressed={mode === "sandbox"}
                onClick={() => setMode("sandbox")}
                className={`relative z-10 rounded-full px-3 py-1.5 text-xs font-medium ${
                  mode === "sandbox" ? "text-ink" : "text-zinc-300 hover:text-white"
                }`}
              >
                Sandbox
              </button>
            </div>
            {liveDisabled ? (
              <span
                id="live-mode-hint"
                data-testid="live-mode-disabled-note"
                title={liveDisabledReason}
                className="-mt-2 text-[11px] text-zinc-500"
              >
                Live off (no server key)
              </span>
            ) : null}

            <div className="min-w-0 space-y-0.5 text-xs">
              {snapshot ? (
                <>
                  <p className="truncate font-mono text-sm text-zinc-100">{snapshot.environment_name}</p>
                  <p className="font-mono text-zinc-500" title={snapshot.fetched_at}>
                    synced @{formatTimestamp(snapshot.fetched_at)}
                  </p>
                </>
              ) : (
                <p className="font-mono text-zinc-500">Not synced</p>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                void runSync();
              }}
              disabled={loading.sync}
              className="inline-flex items-center justify-center gap-2 rounded-full border border-white/15 bg-white/5 px-4 py-2 text-xs font-medium text-zinc-100 hover:border-accent/60 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={loading.sync ? "animate-spin" : ""}>
                <path d="M21 12a9 9 0 1 1-3-6.7" />
                <path d="M21 4v5h-5" />
              </svg>
              {loading.sync ? "Syncing..." : "Sync from Flagsmith"}
            </button>
          </section>

          {/* Tile 2: synthetic population */}
          <section aria-label="Synthetic population" className="glass-card space-y-3.5 rounded-2xl p-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <label htmlFor="cohort-size-number" className="text-[10px] font-medium uppercase tracking-[0.18em] text-zinc-500">
                  Cohort size
                </label>
                <div className="flex items-baseline gap-2">
                  <input
                    id="cohort-size-number"
                    aria-label="Cohort size input"
                    type="number"
                    min={COHORT_MIN_SIZE}
                    max={cohortMax}
                    value={cohort.size}
                    disabled={usingCsv}
                    onChange={(e) => {
                      const next = Number(e.target.value);
                      if (!Number.isNaN(next)) {
                        setCohortSize(next);
                      }
                    }}
                    className="w-36 border-0 border-b border-white/15 bg-transparent px-0 pb-0.5 text-4xl font-medium tracking-tight text-white focus:border-accent disabled:cursor-not-allowed disabled:opacity-50"
                  />
                  <span className="text-xs text-zinc-400">synthetic population</span>
                </div>
              </div>

              <div
                role="group"
                aria-label="Cohort size presets"
                className="inline-flex gap-1.5"
              >
                {COHORT_PRESETS.filter((preset) => preset.value <= cohortMax).map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    disabled={usingCsv}
                    onClick={() => setCohortSize(preset.value)}
                    aria-pressed={!usingCsv && cohort.size === preset.value}
                    className={`rounded-full border px-3 py-1 font-mono text-[11px] disabled:cursor-not-allowed disabled:opacity-50 ${
                      !usingCsv && cohort.size === preset.value
                        ? "border-accent bg-accent text-ink"
                        : "border-white/15 text-zinc-300 hover:border-accent/60 hover:text-white"
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <input
              aria-label="Cohort size slider"
              type="range"
              min={COHORT_MIN_SIZE}
              max={cohortMax}
              step={100}
              value={cohort.size}
              disabled={usingCsv}
              aria-valuemin={COHORT_MIN_SIZE}
              aria-valuemax={cohortMax}
              aria-valuenow={cohort.size}
              aria-valuetext={`${cohort.size.toLocaleString()} users`}
              onChange={(e) => setCohortSize(Number(e.target.value))}
              style={{ ["--fill" as string]: `${fillPct}%` }}
              className="block w-full cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
            />

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 text-xs">
              <div className="flex items-center gap-2">
                <label htmlFor="cohort-seed-input" className="text-zinc-400">
                  Seed
                </label>
                <input
                  id="cohort-seed-input"
                  aria-label="Cohort seed"
                  type="number"
                  value={cohort.seed}
                  disabled={usingCsv}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    if (!Number.isNaN(next)) {
                      setCohortSeed(next);
                    }
                  }}
                  className="w-20 rounded-full border border-white/10 bg-canvas/70 px-3 py-1.5 font-mono text-xs text-zinc-100 disabled:cursor-not-allowed disabled:opacity-50"
                />
                <button
                  type="button"
                  disabled={usingCsv}
                  onClick={randomizeSeed}
                  className="rounded-full border border-white/15 px-3 py-1.5 text-xs text-zinc-200 hover:border-accent/60 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
                >
                  New seed
                </button>
              </div>

              <div className="flex items-center gap-2">
                <label htmlFor="cohort-profile-select" className="text-zinc-400">
                  Profile
                </label>
                <select
                  id="cohort-profile-select"
                  value={cohort.profile}
                  disabled={usingCsv}
                  onChange={(e) => setCohortProfile(e.target.value as CohortProfile)}
                  className="rounded-full border border-white/10 bg-canvas/70 px-3 py-1.5 text-xs text-zinc-100 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {PROFILE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,text/csv"
                  aria-label="Upload CSV cohort"
                  onChange={handleCsvFileChange}
                  className="sr-only"
                />
                <button
                  type="button"
                  disabled={loading.csvUpload}
                  onClick={() => fileInputRef.current?.click()}
                  className="rounded-full border border-dashed border-white/25 px-3.5 py-1.5 text-xs font-medium text-zinc-100 hover:border-accent hover:text-accent-soft disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {loading.csvUpload ? "Uploading CSV..." : "Upload CSV"}
                </button>
                {csvCohort ? (
                  <>
                    <span
                      data-testid="csv-active-indicator"
                      className="rounded-full border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 font-mono text-[11px] font-semibold text-cyan-200"
                    >
                      Using uploaded CSV ({csvCohort.size.toLocaleString()} users)
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowCsvPreview((prev) => !prev)}
                      className="rounded-full border border-white/15 px-2.5 py-1 text-[11px] text-zinc-300 hover:text-white"
                    >
                      {showCsvPreview ? "Hide preview" : "Show preview"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void clearCsvCohort();
                      }}
                      className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/25"
                    >
                      Reset to synthetic
                    </button>
                  </>
                ) : null}
              </div>
            </div>
          </section>

          {/* Tile 3: run */}
          <section aria-label="Run simulation" className="relative flex flex-col justify-between gap-4 overflow-hidden rounded-2xl border border-accent/25 bg-gradient-to-br from-accent/[0.14] via-panel/60 to-highlight/[0.12] p-4">
            <span aria-hidden="true" className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-accent/20 blur-3xl" />
            <p className="relative text-[10px] font-medium uppercase tracking-[0.18em] text-zinc-400">Simulation</p>
            <button
              type="button"
              onClick={() => {
                void runSimulation();
              }}
              disabled={!snapshot || loading.simulate}
              className="relative inline-flex items-center justify-center gap-2.5 rounded-full bg-accent px-5 py-3.5 text-sm font-medium text-ink shadow-glow hover:bg-indigo-300 disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5Z" />
              </svg>
              {loading.simulate ? "Simulating..." : "Run simulation"}
            </button>
            <div className="relative space-y-2 text-xs text-zinc-400">
              {simulation ? (
                <p className="rounded-xl border border-accent/25 bg-accent/10 px-2.5 py-1.5 font-mono text-[11px] leading-relaxed text-accent-soft">
                  Evaluated {simulation.cohort_summary.size.toLocaleString()} users in{" "}
                  {simulation.timing_ms.toFixed(2)} ms, locally
                </p>
              ) : null}
              <p>Read-only: never writes to Flagsmith.</p>
            </div>
          </section>
        </div>

        {/* Uploaded CSV 5-row preview */}
        {csvCohort && showCsvPreview ? (
          <div
            data-testid="csv-preview-panel"
            className="rounded-md border border-border bg-panel/70 p-2.5 text-xs"
          >
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-zinc-200">
                CSV Cohort Preview (first {csvCohort.preview_rows?.length ?? 0} of{" "}
                {csvCohort.size.toLocaleString()} rows)
              </span>
              <span className="font-mono text-[11px] text-zinc-400">
                Types:{" "}
                {Object.entries(csvCohort.inferred_types ?? {})
                  .map(([col, kind]) => `${col}: ${kind}`)
                  .join(", ") || "identifier only"}
              </span>
            </div>
            <div className="w-full overflow-x-auto">
              <table
                aria-label="Uploaded CSV cohort preview"
                className="w-full border-collapse text-left font-mono text-[11px]"
              >
                <thead>
                  <tr className="border-b border-border text-zinc-400">
                    {(csvCohort.columns ?? ["identifier"]).map((col) => (
                      <th key={col} className="py-1 pr-3 font-medium">
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {(csvCohort.preview_rows ?? []).map((row, idx) => (
                    <tr key={`${row.identifier}-${idx}`}>
                      {(csvCohort.columns ?? ["identifier"]).map((col) => (
                        <td key={col} className="py-1 pr-3 text-zinc-200">
                          {col === "identifier"
                            ? row.identifier
                            : row.traits?.[col] !== undefined
                              ? String(row.traits[col])
                              : "—"}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </div>
    </header>
  );
}
