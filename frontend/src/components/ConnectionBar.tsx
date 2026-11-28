import { useRef, useState, type ChangeEvent } from "react";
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
    uploadCsv,
    clearCsvCohort,
    runSync,
    runSimulation,
  } = useAppState();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [showCsvPreview, setShowCsvPreview] = useState(true);

  const { health, mode, snapshot, cohort, csvCohort, simulation, loading } = state;
  const usingCsv = csvCohort !== null;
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
                } disabled:cursor-not-allowed disabled:text-zinc-400`}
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
              <span
                id="live-mode-hint"
                data-testid="live-mode-disabled-note"
                title={liveDisabledReason}
                className="rounded border border-border bg-panel px-2 py-0.5 text-[11px] text-zinc-400"
              >
                Live off (no server key)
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
              <div
                role="group"
                aria-label="Cohort size presets"
                className="inline-flex rounded border border-border bg-canvas p-0.5"
              >
                {COHORT_PRESETS.map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    disabled={usingCsv}
                    onClick={() => setCohortSize(preset.value)}
                    aria-pressed={!usingCsv && cohort.size === preset.value}
                    className={`rounded px-2 py-0.5 font-mono text-[11px] transition disabled:cursor-not-allowed disabled:opacity-50 ${
                      !usingCsv && cohort.size === preset.value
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
                disabled={usingCsv}
                aria-valuemin={COHORT_MIN_SIZE}
                aria-valuemax={COHORT_MAX_SIZE}
                aria-valuenow={cohort.size}
                aria-valuetext={`${cohort.size.toLocaleString()} users`}
                onChange={(e) => setCohortSize(Number(e.target.value))}
                className="h-1.5 w-24 cursor-pointer accent-indigo-500 disabled:cursor-not-allowed disabled:opacity-50 sm:w-32"
              />
              <input
                id="cohort-size-number"
                aria-label="Cohort size input"
                type="number"
                min={COHORT_MIN_SIZE}
                max={COHORT_MAX_SIZE}
                value={cohort.size}
                disabled={usingCsv}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  if (!Number.isNaN(next)) {
                    setCohortSize(next);
                  }
                }}
                className="w-20 rounded border border-border bg-canvas px-2 py-1 font-mono text-xs text-zinc-100 disabled:cursor-not-allowed disabled:opacity-50"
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
                disabled={usingCsv}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  if (!Number.isNaN(next)) {
                    setCohortSeed(next);
                  }
                }}
                className="w-20 rounded border border-border bg-canvas px-2 py-1 font-mono text-xs text-zinc-100 disabled:cursor-not-allowed disabled:opacity-50"
              />
              <button
                type="button"
                disabled={usingCsv}
                onClick={randomizeSeed}
                className="rounded border border-border bg-panel px-2 py-1 text-xs text-zinc-200 transition hover:border-indigo-400/60 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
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
                disabled={usingCsv}
                onChange={(e) => setCohortProfile(e.target.value as CohortProfile)}
                className="rounded border border-border bg-canvas px-2 py-1 font-mono text-xs text-zinc-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {PROFILE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Optional CSV upload */}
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
                className="rounded border border-border bg-panel px-2.5 py-1 text-xs font-medium text-zinc-100 transition hover:border-indigo-400/60 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
              >
                {loading.csvUpload ? "Uploading CSV..." : "Upload CSV"}
              </button>
              {csvCohort ? (
                <>
                  <span
                    data-testid="csv-active-indicator"
                    className="rounded border border-cyan-500/40 bg-cyan-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-cyan-200"
                  >
                    Using uploaded CSV ({csvCohort.size.toLocaleString()} users)
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowCsvPreview((prev) => !prev)}
                    className="rounded border border-border bg-canvas px-2 py-0.5 text-[11px] text-zinc-300 transition hover:text-white"
                  >
                    {showCsvPreview ? "Hide preview" : "Show preview"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void clearCsvCohort();
                    }}
                    className="rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-200 transition hover:bg-amber-500/25"
                  >
                    Reset to synthetic
                  </button>
                </>
              ) : null}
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
