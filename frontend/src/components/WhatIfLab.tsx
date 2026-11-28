import { useEffect, useMemo, useRef, useState } from "react";
import type { Data, Layout } from "plotly.js-dist-min";
import { ApiError, type DiffResult, type MultivariateFlagSummary } from "../api/client";
import { useAppState } from "../state/appState";
import {
  adjustVariationWeight,
  buildDraftPayload,
  buildMarkdownFilename,
  canUseDemoDraft,
  capMigrations,
  classifyBlastSeverity,
  computeControlRemainder,
  computeOverlapDeltas,
  createBaselineFlagDraft,
  createDemoDraftState,
  isFlagDraftDirty,
  reconcileDraftWithSnapshot,
  type FlagDraftState,
} from "../utils/draftUtils";
import { formatCount, formatPercent, formatPp, truncateLabel } from "../utils/formatters";
import { getVariantColor, getVariantStyle } from "../utils/variantColors";
import { ExportReportModal } from "./ExportReportModal";
import { PlotlyChart } from "./PlotlyChart";

const SIMULATE_DEBOUNCE_MS = 250;

const SEVERITY_STYLES: Record<
  DiffResult["severity"],
  { badgeClass: string; cardBorder: string; icon: string; rangeLabel: string }
> = {
  Low: {
    badgeClass: "border-emerald-500/40 bg-emerald-500/15 text-emerald-200",
    cardBorder: "border-emerald-500/35",
    icon: "✓",
    rangeLabel: "Low (<10%)",
  },
  Moderate: {
    badgeClass: "border-amber-500/40 bg-amber-500/15 text-amber-200",
    cardBorder: "border-amber-500/40",
    icon: "▲",
    rangeLabel: "Moderate (10-30%)",
  },
  High: {
    badgeClass: "border-rose-500/40 bg-rose-500/15 text-rose-200",
    cardBorder: "border-rose-500/45",
    icon: "◆",
    rangeLabel: "High (>30%)",
  },
};

export function WhatIfLab() {
  const { state, runDiff, exportMarkdown } = useAppState();
  const snapshot = state.snapshot;
  const multivariateFlags: readonly MultivariateFlagSummary[] = useMemo(
    () => snapshot?.multivariate_flags ?? [],
    [snapshot?.multivariate_flags],
  );

  const [selectedFlagName, setSelectedFlagName] = useState<string>(
    () => multivariateFlags[0]?.name ?? "",
  );
  const [draftByFlag, setDraftByFlag] = useState<Record<string, FlagDraftState>>({});
  const [diffResult, setDiffResult] = useState<DiffResult | null>(null);
  const [isSimulating, setIsSimulating] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [labError, setLabError] = useState<ApiError | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [exportModal, setExportModal] = useState<{
    open: boolean;
    markdown: string;
    filename: string;
  }>({ open: false, markdown: "", filename: "" });

  const inFlightDiffRef = useRef(false);
  const lastDiffClickAtRef = useRef(0);
  const exportBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousSnapshotIdRef = useRef<string | null>(snapshot?.snapshot_id ?? null);
  const draftByFlagRef = useRef(draftByFlag);
  draftByFlagRef.current = draftByFlag;

  useEffect(() => {
    const currentSnapshotId = snapshot?.snapshot_id ?? null;
    if (previousSnapshotIdRef.current !== currentSnapshotId) {
      previousSnapshotIdRef.current = currentSnapshotId;
      setDiffResult(null);
    }
  }, [snapshot?.snapshot_id]);

  useEffect(() => {
    const current = draftByFlagRef.current;
    const { nextDraft, removedFlags } = reconcileDraftWithSnapshot(current, multivariateFlags);
    if (removedFlags.length > 0) {
      setDraftByFlag(nextDraft);
      setSyncNotice(
        `Cleared draft edits for ${removedFlags.map((name) => `'${name}'`).join(", ")} because it is no longer present in the synced snapshot.`,
      );
      setDiffResult(null);
    } else if (Object.keys(nextDraft).length !== Object.keys(current).length) {
      setDraftByFlag(nextDraft);
    }
  }, [multivariateFlags]);

  const activeFlag = useMemo(() => {
    const matched = multivariateFlags.find((flag) => flag.name === selectedFlagName);
    return matched ?? multivariateFlags[0];
  }, [multivariateFlags, selectedFlagName]);

  useEffect(() => {
    if (activeFlag && activeFlag.name !== selectedFlagName) {
      setSelectedFlagName(activeFlag.name);
    }
  }, [activeFlag, selectedFlagName]);

  const draftPayload = useMemo(
    () => buildDraftPayload(multivariateFlags, draftByFlag),
    [draftByFlag, multivariateFlags],
  );
  const dirtyFlagCount = Object.keys(draftPayload).length;
  const isDirty = dirtyFlagCount > 0;
  const demoAvailable = useMemo(
    () => canUseDemoDraft(multivariateFlags),
    [multivariateFlags],
  );

  if (!snapshot || !activeFlag) {
    return null;
  }

  const baselineDraft = createBaselineFlagDraft(activeFlag);
  const currentDraft = draftByFlag[activeFlag.name] ?? baselineDraft;
  const currentFlagDirty = isFlagDraftDirty(activeFlag, currentDraft);
  const controlRemainder = computeControlRemainder(currentDraft.variationWeights);
  const baselineControlWeight = computeControlRemainder(baselineDraft.variationWeights);

  const updateActiveFlagDraft = (updater: (prev: FlagDraftState) => FlagDraftState) => {
    setLabError(null);
    setSyncNotice(null);
    setDraftByFlag((prev) => {
      const existing = prev[activeFlag.name] ?? createBaselineFlagDraft(activeFlag);
      const next = updater(existing);
      if (!isFlagDraftDirty(activeFlag, next)) {
        const copy = { ...prev };
        delete copy[activeFlag.name];
        return copy;
      }
      return { ...prev, [activeFlag.name]: next };
    });
  };

  const handleToggleEnabled = () => {
    updateActiveFlagDraft((prev) => ({
      ...prev,
      enabled: !prev.enabled,
    }));
  };

  const handleWeightChange = (variationKey: string, nextValue: number) => {
    updateActiveFlagDraft((prev) => ({
      ...prev,
      variationWeights: adjustVariationWeight(prev.variationWeights, variationKey, nextValue),
    }));
  };

  const handleToggleOverride = (segmentName: string) => {
    updateActiveFlagDraft((prev) => ({
      ...prev,
      segmentOverrides: {
        ...prev.segmentOverrides,
        [segmentName]: !(prev.segmentOverrides[segmentName] ?? true),
      },
    }));
  };

  const handleResetDraft = () => {
    setDraftByFlag({});
    setDiffResult(null);
    setLabError(null);
    setSyncNotice(null);
  };

  const handleApplyDemo = () => {
    const demoState = createDemoDraftState(multivariateFlags);
    setDraftByFlag(demoState);
    if ("checkout_flow" in demoState) {
      setSelectedFlagName("checkout_flow");
    }
    setDiffResult(null);
    setLabError(null);
    setSyncNotice(null);
  };

  const handleSimulateDiff = async () => {
    if (!isDirty || inFlightDiffRef.current) {
      return;
    }
    const now = Date.now();
    if (now - lastDiffClickAtRef.current < SIMULATE_DEBOUNCE_MS) {
      return;
    }
    lastDiffClickAtRef.current = now;
    inFlightDiffRef.current = true;
    setIsSimulating(true);
    setLabError(null);

    try {
      const result = await runDiff(draftPayload);
      setDiffResult(result);
    } catch (err: unknown) {
      const apiErr =
        err instanceof ApiError
          ? err
          : new ApiError({
              code: "diff_failed",
              message: "Failed to simulate blast radius.",
              hint: "Verify simulator-api is reachable and try again.",
              status: 0,
            });
      setLabError(apiErr);
    } finally {
      inFlightDiffRef.current = false;
      setIsSimulating(false);
    }
  };

  const handleExportMd = async () => {
    if (!isDirty || isExporting) {
      return;
    }
    setIsExporting(true);
    setLabError(null);

    try {
      const res = await exportMarkdown(draftPayload);
      setExportModal({
        open: true,
        markdown: res.markdown,
        filename: buildMarkdownFilename(draftPayload, state.cohort.seed, activeFlag.name),
      });
    } catch (err: unknown) {
      const apiErr =
        err instanceof ApiError
          ? err
          : new ApiError({
              code: "export_failed",
              message: "Failed to export Markdown PR report.",
              hint: "Verify simulator-api is reachable and try again.",
              status: 0,
            });
      setLabError(apiErr);
    } finally {
      setIsExporting(false);
    }
  };

  const cappedMigrations = diffResult ? capMigrations(diffResult.migrations ?? [], 12) : null;
  const sortedSegments = diffResult
    ? [...(diffResult.segment_breakdown ?? [])].sort((a, b) => {
        if (b.impacted_pct !== a.impacted_pct) {
          return b.impacted_pct - a.impacted_pct;
        }
        return a.segment.localeCompare(b.segment);
      })
    : [];
  const overlapDeltas = diffResult
    ? computeOverlapDeltas(diffResult.overlap_before, diffResult.overlap_after)
    : [];
  const affectedOverlapDeltas = overlapDeltas.filter((item) => item.changed);
  const displayedOverlapDeltas =
    affectedOverlapDeltas.length > 0 ? affectedOverlapDeltas : overlapDeltas;

  const migrationChart = (() => {
    if (!cappedMigrations || (cappedMigrations.items.length === 0 && cappedMigrations.otherCount === 0)) {
      return null;
    }

    const categories: string[] = cappedMigrations.items.map(
      (item) => `${truncateLabel(item.flag, 18)}: ${item.from} -> ${item.to}`,
    );
    if (cappedMigrations.otherCount > 0) {
      categories.push(`Other (${cappedMigrations.otherCount} more)`);
    }

    const targetVariants = Array.from(
      new Set([
        ...cappedMigrations.items.map((item) => item.to),
        ...(cappedMigrations.otherCount > 0 ? ["other"] : []),
      ]),
    );

    const traces: Data[] = targetVariants.map((toVariant) => {
      const yValues: number[] = cappedMigrations.items.map((item) =>
        item.to === toVariant ? item.count : 0,
      );
      if (cappedMigrations.otherCount > 0) {
        yValues.push(toVariant === "other" ? cappedMigrations.otherUsers : 0);
      }

      return {
        type: "bar",
        name: toVariant,
        x: categories,
        y: yValues,
        marker: {
          color: toVariant === "other" ? "#64748b" : getVariantColor(toVariant),
        },
        hovertemplate: "%{x}<br>%{y:,} synthetic users<extra>%{fullData.name}</extra>",
      };
    });

    const layout: Partial<Layout> = {
      barmode: "stack",
      margin: { t: 20, r: 16, b: 96, l: 56 },
      xaxis: {
        tickangle: -25,
        tickfont: { color: "#d4d4f8", size: 11 },
        fixedrange: true,
      },
      yaxis: {
        title: { text: "Users", font: { color: "#a1a1aa", size: 11 } },
        gridcolor: "#252b38",
        tickfont: { color: "#d4d4d8", size: 11 },
        fixedrange: true,
      },
      legend: {
        orientation: "h",
        y: 1.14,
        font: { color: "#d4d4d8", size: 11 },
      },
    };

    return { traces, layout };
  })();

  const severity = diffResult ? classifyBlastSeverity(diffResult.impacted_pct) : null;
  const severityStyle = severity ? SEVERITY_STYLES[severity] : null;

  return (
    <div className="space-y-4">
      {/* Top Guardrail Badge & Demo Helper Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface px-3 py-2.5 sm:px-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 rounded border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 font-mono text-xs font-medium text-emerald-200">
            <span aria-hidden="true">●</span>
            Draft stays in your browser. Nothing is written to Flagsmith.
          </span>
          {isDirty ? (
            <span
              data-testid="draft-dirty-indicator"
              className="rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-200"
            >
              Unsaved draft ({dirtyFlagCount} {dirtyFlagCount === 1 ? "flag" : "flags"})
            </span>
          ) : (
            <span className="rounded border border-border bg-panel px-2 py-0.5 font-mono text-[11px] text-zinc-400">
              Baseline match
            </span>
          )}
        </div>

        {demoAvailable ? (
          <button
            type="button"
            onClick={handleApplyDemo}
            className="inline-flex items-center gap-1.5 rounded-md border border-indigo-400/50 bg-indigo-500/15 px-3 py-1.5 text-xs font-medium text-indigo-200 transition hover:bg-indigo-500/25"
          >
            Try the demo
          </button>
        ) : null}
      </div>

      {syncNotice ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-xs text-amber-100"
        >
          <span>{syncNotice}</span>
          <button
            type="button"
            onClick={() => setSyncNotice(null)}
            className="rounded border border-amber-500/40 px-2 py-0.5 text-[11px] text-amber-200 hover:bg-amber-500/20"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {/* Two-Pane Responsive Workspace */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left Pane: Draft Editor */}
        <section
          aria-label="Draft Editor"
          className="space-y-4 rounded-lg border border-border bg-surface p-3 sm:p-4 lg:col-span-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">Draft Editor</h2>
              <p className="text-xs text-zinc-400">
                Edit flag state, weights, or overrides in memory.
              </p>
            </div>
            {currentFlagDirty ? (
              <span className="rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] text-amber-200">
                Edited
              </span>
            ) : null}
          </div>

          {/* Flag Selector & Enabled Toggle */}
          <div className="space-y-3">
            <div className="space-y-1.5">
              <label htmlFor="whatif-flag-select" className="block text-xs font-medium text-zinc-300">
                Flag
              </label>
              <select
                id="whatif-flag-select"
                value={activeFlag.name}
                title={activeFlag.name}
                onChange={(e) => setSelectedFlagName(e.target.value)}
                className="w-full rounded border border-border bg-canvas px-2.5 py-1.5 font-mono text-xs text-zinc-100"
              >
                {multivariateFlags.map((flag) => {
                  const flagDirty = isFlagDraftDirty(flag, draftByFlag[flag.name]);
                  return (
                    <option key={flag.name} value={flag.name}>
                      {flag.name}
                      {flagDirty ? " *" : ""}
                    </option>
                  );
                })}
              </select>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-md border border-border bg-panel/70 px-3 py-2.5">
              <div className="space-y-0.5">
                <span className="block text-xs font-medium text-zinc-200">Flag enabled</span>
                <span className="block font-mono text-[11px] text-zinc-400">
                  Baseline: {activeFlag.enabled ? "Enabled" : "Disabled"}
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={currentDraft.enabled}
                aria-label={`Enable ${activeFlag.name}`}
                onClick={handleToggleEnabled}
                className={`inline-flex items-center gap-2 rounded-md border px-2.5 py-1 font-mono text-xs font-medium transition ${
                  currentDraft.enabled
                    ? "border-emerald-500/40 bg-emerald-500/20 text-emerald-200"
                    : "border-rose-500/40 bg-rose-500/20 text-rose-200"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 rounded-full ${
                    currentDraft.enabled ? "bg-emerald-400" : "bg-rose-400"
                  }`}
                />
                {currentDraft.enabled ? "On" : "Off"}
              </button>
            </div>
          </div>

          {/* Multivariate Weight Sliders */}
          <div className="space-y-3 rounded-md border border-border bg-panel/50 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-300">
                Multivariate Weights
              </h3>
              <span
                data-testid="control-remainder-display"
                className="rounded border border-zinc-500/40 bg-zinc-500/15 px-2 py-0.5 font-mono text-[11px] text-zinc-200"
              >
                control: {formatPercent(controlRemainder)}{" "}
                <span className="text-zinc-400">
                  (baseline {formatPercent(baselineControlWeight)})
                </span>
              </span>
            </div>

            {/* Live Allocation Bar */}
            <div
              aria-hidden="true"
              className="flex h-2.5 w-full overflow-hidden rounded-full border border-border bg-canvas"
            >
              {controlRemainder > 0 ? (
                <div
                  style={{ width: `${controlRemainder}%`, backgroundColor: "#71717a" }}
                  title={`control ${controlRemainder.toFixed(1)}%`}
                />
              ) : null}
              {(activeFlag.variations ?? []).map((variation) => {
                const weight = currentDraft.variationWeights[variation.key] ?? 0;
                if (weight <= 0) return null;
                return (
                  <div
                    key={variation.key}
                    style={{
                      width: `${weight}%`,
                      backgroundColor: getVariantColor(variation.key),
                    }}
                    title={`${variation.key} ${weight.toFixed(1)}%`}
                  />
                );
              })}
            </div>

            {(activeFlag.variations ?? []).length === 0 ? (
              <p className="text-xs text-zinc-400">No multivariate variations configured.</p>
            ) : (
              <div className="space-y-3">
                {(activeFlag.variations ?? []).map((variation) => {
                  const weight = currentDraft.variationWeights[variation.key] ?? 0;
                  const baseWeight = baselineDraft.variationWeights[variation.key] ?? 0;
                  const style = getVariantStyle(variation.key);
                  const sliderId = `weight-slider-${activeFlag.name}-${variation.key}`;

                  return (
                    <div key={variation.key} className="space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <label
                          htmlFor={sliderId}
                          className="inline-flex items-center gap-1.5 font-mono font-medium text-zinc-200"
                        >
                          <span
                            aria-hidden="true"
                            className="h-2 w-2 rounded-full"
                            style={{ backgroundColor: style.dotColor }}
                          />
                          {variation.key}
                        </label>
                        <div className="flex items-center gap-2 font-mono text-[11px]">
                          <span className="text-zinc-400">
                            Baseline {formatPercent(baseWeight)}
                          </span>
                          <span className="font-semibold text-zinc-100">
                            {formatPercent(weight)}
                          </span>
                        </div>
                      </div>
                      <input
                        id={sliderId}
                        type="range"
                        min={0}
                        max={100}
                        step={0.1}
                        value={weight}
                        aria-label={`${variation.key} weight percentage`}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={weight}
                        aria-valuetext={`${weight.toFixed(1)}%`}
                        onChange={(e) => handleWeightChange(variation.key, Number(e.target.value))}
                        className="h-1.5 w-full cursor-pointer accent-indigo-500"
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Segment Overrides */}
          <div className="space-y-2.5 rounded-md border border-border bg-panel/50 p-3">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-300">
              Segment Overrides
            </h3>
            {(activeFlag.segment_overrides ?? []).length === 0 ? (
              <p className="text-xs text-zinc-400">
                No segment overrides configured for{" "}
                <code className="font-mono text-zinc-300">{activeFlag.name}</code>.
              </p>
            ) : (
              <ul className="space-y-2">
                {(activeFlag.segment_overrides ?? []).map((segmentName) => {
                  const isOverrideActive = currentDraft.segmentOverrides[segmentName] ?? true;
                  return (
                    <li
                      key={segmentName}
                      className="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-canvas/80 px-2.5 py-2 text-xs"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <code className="block truncate font-mono text-zinc-100">
                          {segmentName}
                        </code>
                        <span className="block text-[11px] text-zinc-400">
                          {isOverrideActive
                            ? "Active in baseline & draft"
                            : "Disabled in draft (falls back to split)"}
                        </span>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={isOverrideActive}
                        aria-label={`Disable this override in the draft: ${segmentName}`}
                        onClick={() => handleToggleOverride(segmentName)}
                        className={`shrink-0 rounded border px-2.5 py-1 text-[11px] font-medium transition ${
                          isOverrideActive
                            ? "border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
                            : "border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
                        }`}
                      >
                        {isOverrideActive ? "Disable this override in the draft" : "Override disabled"}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Editor Actions */}
          <div className="space-y-2 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  void handleSimulateDiff();
                }}
                disabled={!isDirty || isSimulating}
                className="flex-1 rounded-md border border-indigo-400/50 bg-indigo-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSimulating ? "Simulating..." : "Simulate Blast Radius"}
              </button>
              <button
                type="button"
                onClick={handleResetDraft}
                disabled={!isDirty}
                className="rounded-md border border-border bg-panel px-3 py-2 text-xs font-medium text-zinc-200 transition hover:border-zinc-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Reset draft
              </button>
            </div>
            {!isDirty ? (
              <p className="text-xs text-zinc-400">No changes to simulate</p>
            ) : null}
          </div>

          {labError ? (
            <div
              role="alert"
              className="space-y-1 rounded-md border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-100"
            >
              <div className="flex items-center justify-between gap-2">
                <code className="font-mono font-semibold text-rose-300">{labError.code}</code>
                <button
                  type="button"
                  onClick={() => setLabError(null)}
                  className="text-[11px] text-rose-200 underline hover:text-white"
                >
                  Dismiss
                </button>
              </div>
              <p>{labError.message}</p>
              {labError.hint ? (
                <p className="text-rose-200/90">
                  <span className="font-semibold">Hint: </span>
                  {labError.hint}
                </p>
              ) : null}
            </div>
          ) : null}
        </section>

        {/* Right Pane: Impact Readout */}
        <section
          aria-label="Impact Readout"
          className="space-y-4 rounded-lg border border-border bg-surface p-3 sm:p-4 lg:col-span-7"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">Impact Readout</h2>
              <p className="text-xs text-zinc-400">
                Synthetic population diff ({formatCount(state.cohort.size)} users, seed{" "}
                {state.cohort.seed}).
              </p>
            </div>
            <button
              ref={exportBtnRef}
              type="button"
              disabled={!isDirty || isExporting}
              onClick={() => {
                void handleExportMd();
              }}
              className="rounded-md border border-border bg-panel px-3 py-1.5 text-xs font-medium text-zinc-100 transition hover:border-indigo-400/60 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isExporting ? "Exporting..." : "Export PR report"}
            </button>
          </div>

          {!diffResult ? (
            <div className="rounded-md border border-dashed border-border bg-panel/40 px-4 py-10 text-center text-xs text-zinc-400">
              Modify a flag toggle, variation weights, or segment override on the left (or click{" "}
              <strong className="text-zinc-200">Try the demo</strong>), then run{" "}
              <strong className="text-zinc-200">Simulate Blast Radius</strong> to inspect who flips.
            </div>
          ) : (
            <div className="space-y-4">
              {/* (a) Hero KPI Card + (e) timing_ms */}
              {severityStyle && severity ? (
                <div
                  data-testid="blast-radius-kpi-card"
                  className={`rounded-lg border bg-panel/80 p-4 ${severityStyle.cardBorder}`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                        Blast Radius (Synthetic Population)
                      </span>
                      <div className="flex flex-wrap items-baseline gap-3">
                        <span className="font-mono text-2xl font-bold text-zinc-50">
                          {formatCount(diffResult.impacted_users)} users
                        </span>
                        <span className="font-mono text-lg font-semibold text-indigo-300">
                          {formatPercent(diffResult.impacted_pct)}
                        </span>
                      </div>
                    </div>

                    <span
                      data-testid="blast-severity-badge"
                      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-xs font-semibold ${severityStyle.badgeClass}`}
                    >
                      <span aria-hidden="true">{severityStyle.icon}</span>
                      <span>{severityStyle.rangeLabel}</span>
                    </span>
                  </div>

                  <p className="mt-2 font-mono text-[11px] text-zinc-400">
                    Evaluated in {diffResult.timing_ms.toFixed(2)} ms locally (synthetic population,
                    zero writes to Flagsmith).
                  </p>
                </div>
              ) : null}

              {/* (b) Variant Migration View */}
              <div className="space-y-3 rounded-lg border border-border bg-panel/50 p-3 sm:p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-200">
                    Variant Migrations
                  </h3>
                  {cappedMigrations && cappedMigrations.totalCount > 12 ? (
                    <span className="font-mono text-[11px] text-zinc-400">
                      Showing top 12 of {cappedMigrations.totalCount} transitions
                    </span>
                  ) : null}
                </div>

                {!cappedMigrations || cappedMigrations.items.length === 0 ? (
                  <p className="rounded border border-border bg-canvas/70 px-3 py-2 text-xs text-zinc-400">
                    0 synthetic users changed variant assignment under this draft.
                  </p>
                ) : (
                  <>
                    {migrationChart ? (
                      <PlotlyChart
                        data={migrationChart.traces}
                        layout={migrationChart.layout}
                        height={280}
                        ariaLabel="Variant migration bar chart"
                        textAlternative={
                          <ul>
                            {cappedMigrations.items.map((item) => (
                              <li key={`${item.flag}-${item.from}-${item.to}`}>
                                {item.flag}: {item.from} -&gt; {item.to} ({formatCount(item.count)}{" "}
                                users)
                              </li>
                            ))}
                            {cappedMigrations.otherCount > 0 ? (
                              <li>
                                Other ({cappedMigrations.otherCount} more transitions):{" "}
                                {formatCount(cappedMigrations.otherUsers)} users
                              </li>
                            ) : null}
                          </ul>
                        }
                      />
                    ) : null}

                    <div className="w-full overflow-x-auto">
                      <table
                        aria-label="Variant migrations table"
                        className="w-full min-w-[420px] border-collapse text-left text-xs"
                      >
                        <thead>
                          <tr className="border-b border-border text-zinc-400">
                            <th className="py-1.5 pr-3 font-medium">Flag</th>
                            <th className="py-1.5 pr-3 font-medium">Transition</th>
                            <th className="py-1.5 text-right font-medium">Users</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border/60">
                          {cappedMigrations.items.map((item) => {
                            const fromStyle = getVariantStyle(item.from);
                            const toStyle = getVariantStyle(item.to);
                            return (
                              <tr key={`${item.flag}-${item.from}-${item.to}`}>
                                <td className="py-1.5 pr-3 font-mono text-zinc-200">{item.flag}</td>
                                <td className="py-1.5 pr-3">
                                  <span className="inline-flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                                    <span
                                      className={`rounded border px-1.5 py-0.5 ${fromStyle.badgeClass}`}
                                    >
                                      {item.from}
                                    </span>
                                    <span aria-hidden="true" className="text-zinc-400">
                                      -&gt;
                                    </span>
                                    <span
                                      className={`rounded border px-1.5 py-0.5 ${toStyle.badgeClass}`}
                                    >
                                      {item.to}
                                    </span>
                                  </span>
                                </td>
                                <td className="py-1.5 text-right font-mono text-zinc-100">
                                  {formatCount(item.count)}
                                </td>
                              </tr>
                            );
                          })}
                          {cappedMigrations.otherCount > 0 ? (
                            <tr>
                              <td className="py-1.5 pr-3 font-mono text-zinc-400">Other</td>
                              <td className="py-1.5 pr-3 text-zinc-400">
                                {cappedMigrations.otherCount} additional transitions
                              </td>
                              <td className="py-1.5 text-right font-mono text-zinc-200">
                                {formatCount(cappedMigrations.otherUsers)}
                              </td>
                            </tr>
                          ) : null}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>

              {/* (c) Segment Breakdown Table */}
              <div className="space-y-2.5 rounded-lg border border-border bg-panel/50 p-3 sm:p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-200">
                  Segment Breakdown
                </h3>
                {sortedSegments.length === 0 ? (
                  <p className="text-xs text-zinc-400">No segments evaluated.</p>
                ) : (
                  <div className="w-full overflow-x-auto">
                    <table
                      aria-label="Segment impact breakdown"
                      className="w-full min-w-[460px] border-collapse text-left text-xs"
                    >
                      <thead>
                        <tr className="border-b border-border text-zinc-400">
                          <th className="py-1.5 pr-3 font-medium">Segment</th>
                          <th className="py-1.5 pr-3 text-right font-medium">Users</th>
                          <th className="py-1.5 pr-3 text-right font-medium">Impacted</th>
                          <th className="py-1.5 pr-3 text-right font-medium">Share</th>
                          <th className="py-1.5 font-medium">Shock</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60">
                        {sortedSegments.map((seg) => (
                          <tr key={seg.segment}>
                            <td className="py-1.5 pr-3 font-mono text-zinc-200">{seg.segment}</td>
                            <td className="py-1.5 pr-3 text-right font-mono text-zinc-400">
                              {formatCount(seg.total_users)}
                            </td>
                            <td className="py-1.5 pr-3 text-right font-mono text-zinc-100">
                              {formatCount(seg.impacted_users)}
                            </td>
                            <td className="py-1.5 pr-3 text-right font-mono text-zinc-100">
                              {formatPercent(seg.impacted_pct)}
                            </td>
                            <td className="py-1.5">
                              {seg.high_shock ? (
                                <span className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-rose-200">
                                  <span aria-hidden="true">▲</span>
                                  High shock
                                </span>
                              ) : (
                                <span className="font-mono text-[11px] text-zinc-400">Normal</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* (d) Overlap Before vs After */}
              <div className="space-y-2.5 rounded-lg border border-border bg-panel/50 p-3 sm:p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-200">
                    Overlap Before vs After
                  </h3>
                  <span className="font-mono text-[11px] text-zinc-400">
                    {affectedOverlapDeltas.length} affected{" "}
                    {affectedOverlapDeltas.length === 1 ? "pair" : "pairs"}
                  </span>
                </div>

                {overlapDeltas.length === 0 ? (
                  <p className="text-xs text-zinc-400">
                    Fewer than two multivariate flags — no pair overlap to compare.
                  </p>
                ) : (
                  <ul className="space-y-2" aria-label="Overlap before vs after list">
                    {displayedOverlapDeltas.map((pair) => {
                      const riskBadge =
                        pair.beforeRisk && !pair.afterRisk
                          ? {
                              label: "Risk resolved",
                              cls: "border-emerald-500/40 bg-emerald-500/15 text-emerald-200",
                            }
                          : !pair.beforeRisk && pair.afterRisk
                            ? {
                                label: "New collision risk",
                                cls: "border-rose-500/40 bg-rose-500/15 text-rose-200",
                              }
                            : pair.afterRisk
                              ? {
                                  label: "Still at risk",
                                  cls: "border-amber-500/40 bg-amber-500/15 text-amber-200",
                                }
                              : {
                                  label: "Low risk",
                                  cls: "border-border bg-canvas text-zinc-400",
                                };

                      return (
                        <li
                          key={`${pair.flagA}::${pair.flagB}`}
                          className="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-canvas/80 px-3 py-2 text-xs"
                        >
                          <div className="flex min-w-0 flex-wrap items-center gap-1.5 font-mono">
                            <span className="text-zinc-100">{pair.flagA}</span>
                            <span aria-hidden="true" className="text-zinc-400">
                              ×
                            </span>
                            <span className="text-zinc-100">{pair.flagB}</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                            <span className="text-zinc-400">
                              {formatPercent(pair.beforePct)} ({formatCount(pair.beforeCount)})
                            </span>
                            <span aria-hidden="true" className="text-zinc-400">
                              -&gt;
                            </span>
                            <span className="text-zinc-100">
                              {formatPercent(pair.afterPct)} ({formatCount(pair.afterCount)})
                            </span>
                            <span
                              className={`rounded border px-1.5 py-0.5 ${
                                pair.deltaPct < 0
                                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                                  : pair.deltaPct > 0
                                    ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
                                    : "border-border bg-panel text-zinc-400"
                              }`}
                            >
                              {formatPp(pair.deltaPct)}
                            </span>
                            <span className={`rounded border px-1.5 py-0.5 ${riskBadge.cls}`}>
                              {riskBadge.label}
                            </span>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          )}
        </section>
      </div>

      <ExportReportModal
        open={exportModal.open}
        markdown={exportModal.markdown}
        filename={exportModal.filename}
        returnFocusTo={exportBtnRef.current}
        onClose={() => setExportModal((prev) => ({ ...prev, open: false }))}
      />
    </div>
  );
}
