import { useMemo, useState } from "react";
import type {
  MultivariateFlagSummary,
  SankeyAnomaly,
  SankeyData,
  SimulateResponse,
} from "../api/client";
import { FlowDiagram, type FlowLinkInput, type FlowNodeInput } from "./FlowDiagram";
import { formatCount, formatPercent, formatPp, truncateLabel } from "../utils/formatters";
import { getVariantColor, getVariantStyle } from "../utils/variantColors";

export interface SankeyFlowProps {
  simulation: SimulateResponse;
  multivariateFlags: readonly MultivariateFlagSummary[];
}

const NO_SEGMENT_LABEL = "No segment (split)";
const DEVIATION_HIGHLIGHT_PP = 2.0;

function resolveNodeColor(level: "cohort" | "segment" | "variant", label: string): string {
  if (level === "cohort") {
    return "#E2FF99";
  }
  if (level === "segment") {
    return label === NO_SEGMENT_LABEL ? "#4a554b" : "#BAF91A";
  }
  return getVariantColor(label);
}

interface LinkEmphasis {
  color: string | undefined;
  isAnomaly: boolean;
  reason: string | null;
}

function classifyLinkEmphasis(
  sourceId: string,
  targetId: string,
  sankey: SankeyData,
  highlightAnomalies: boolean,
): LinkEmphasis {
  const largeSegments = new Set(
    (sankey.anomalies ?? [])
      .filter((a): a is SankeyAnomaly & { segment: string } => a.code === "OVERRIDE_LARGE_SHARE" && Boolean(a.segment))
      .map((a) => `segment:${a.segment}`),
  );

  const highDeviationVariants = new Set<string>();
  for (const [variant, dev] of Object.entries(sankey.deviation_pct ?? {})) {
    if (Math.abs(dev) > DEVIATION_HIGHLIGHT_PP) {
      highDeviationVariants.add(`variant:${variant}`);
    }
  }

  const touchesLargeOverride = largeSegments.has(sourceId) || largeSegments.has(targetId);
  const touchesHighDeviation = highDeviationVariants.has(targetId);
  const isAnomaly = touchesLargeOverride || touchesHighDeviation;

  if (!highlightAnomalies) {
    return { color: undefined, isAnomaly, reason: null };
  }

  if (touchesLargeOverride && touchesHighDeviation) {
    return {
      color: "rgba(245, 158, 11, 0.82)",
      isAnomaly: true,
      reason: "Override absorbs large share and shifts variant split > 2 pp",
    };
  }
  if (touchesLargeOverride) {
    return {
      color: "rgba(245, 158, 11, 0.72)",
      isAnomaly: true,
      reason: "Override segment absorbs a large share of traffic",
    };
  }
  if (touchesHighDeviation) {
    return {
      color: "rgba(244, 63, 94, 0.76)",
      isAnomaly: true,
      reason: "Variant split deviates > 2 pp from target",
    };
  }

  return {
    color: undefined,
    isAnomaly: false,
    reason: null,
  };
}

export function SankeyFlow({ simulation, multivariateFlags }: SankeyFlowProps) {
  const flagNames = useMemo(() => {
    const sankeyMap = simulation.sankey ?? {};
    const ordered: string[] = [];
    for (const mv of multivariateFlags) {
      if (mv.name in sankeyMap) {
        ordered.push(mv.name);
      }
    }
    for (const key of Object.keys(sankeyMap)) {
      if (!ordered.includes(key)) {
        ordered.push(key);
      }
    }
    return ordered;
  }, [multivariateFlags, simulation.sankey]);

  const [selectedFlagState, setSelectedFlagState] = useState<string>("");
  const [highlightAnomalies, setHighlightAnomalies] = useState<boolean>(true);

  const selectedFlag =
    selectedFlagState && flagNames.includes(selectedFlagState)
      ? selectedFlagState
      : (flagNames[0] ?? "");

  const currentSankey = selectedFlag ? simulation.sankey?.[selectedFlag] : undefined;
  const currentFlagMeta = multivariateFlags.find((mv) => mv.name === selectedFlag);

  const activeOverrideSegments = useMemo(() => {
    if (!currentSankey) {
      return [];
    }
    return (currentSankey.nodes ?? [])
      .filter((node) => node.level === "segment" && node.label !== NO_SEGMENT_LABEL)
      .map((node) => node.label);
  }, [currentSankey]);

  const variantRows = useMemo(() => {
    if (!currentSankey) {
      return [];
    }
    const targetMap = currentSankey.target_weights ?? {};
    const observedMap = currentSankey.observed_weights ?? {};
    const devMap = currentSankey.deviation_pct ?? {};
    const keys = Array.from(
      new Set([...Object.keys(targetMap), ...Object.keys(observedMap), ...Object.keys(devMap)]),
    );
    return keys.map((variant) => {
      const target = targetMap[variant] ?? 0;
      const observed = observedMap[variant] ?? 0;
      const deviation = devMap[variant] ?? observed - target;
      const highDeviation = Math.abs(deviation) > DEVIATION_HIGHLIGHT_PP;
      const hasOverrideExplanation = activeOverrideSegments.length > 0;
      return {
        variant,
        target,
        observed,
        deviation,
        highDeviation,
        hasOverrideExplanation,
      };
    });
  }, [activeOverrideSegments.length, currentSankey]);


  const { flowNodes, flowLinks } = useMemo<{ flowNodes: FlowNodeInput[]; flowLinks: FlowLinkInput[] }>(() => {
    if (!currentSankey) {
      return { flowNodes: [], flowLinks: [] };
    }
    const largeShareSegments = new Set(
      (currentSankey.anomalies ?? [])
        .filter((a) => a.code === "OVERRIDE_LARGE_SHARE" && a.segment)
        .map((a) => a.segment as string),
    );
    const flowNodes: FlowNodeInput[] = (currentSankey.nodes ?? []).map((node) => ({
      id: node.id,
      label: node.label,
      level: node.level,
      color: resolveNodeColor(node.level, node.label),
      flagged: node.level === "segment" && largeShareSegments.has(node.label),
    }));
    const flowLinks: FlowLinkInput[] = (currentSankey.links ?? [])
      .filter((link) => link.value > 0)
      .map((link) => {
        const emphasis = classifyLinkEmphasis(
          link.source,
          link.target,
          currentSankey,
          highlightAnomalies,
        );
        return {
          source: link.source,
          target: link.target,
          value: link.value,
          color: emphasis.color,
          anomaly: highlightAnomalies && emphasis.isAnomaly,
          reason: emphasis.reason,
        };
      });
    return { flowNodes, flowLinks };
  }, [currentSankey, highlightAnomalies]);

  const largestShift = useMemo(() => {
    let best: { variant: string; deviation: number } | null = null;
    for (const row of variantRows) {
      if (best === null || Math.abs(row.deviation) > Math.abs(best.deviation)) {
        best = { variant: row.variant, deviation: row.deviation };
      }
    }
    return best;
  }, [variantRows]);

  if (!currentSankey) {
    return null;
  }

  const anomalies = currentSankey.anomalies ?? [];

  return (
    <div className="space-y-4">
      <h2 className="sr-only">Population Flow</h2>

      {/* Flag picker + insight tiles */}
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,2fr)]">
        <div className="glass-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4">
          <div className="min-w-0 space-y-1.5">
            <label
              htmlFor="sankey-flag-select"
              className="block text-[10px] font-medium uppercase tracking-[0.18em] text-zinc-500"
            >
              Experiment flag
            </label>
            <select
              id="sankey-flag-select"
              value={selectedFlag}
              title={selectedFlag}
              onChange={(e) => setSelectedFlagState(e.target.value)}
              className="max-w-[240px] truncate rounded-full border border-border bg-canvas px-3.5 py-2 font-mono text-xs text-zinc-100"
            >
              {flagNames.map((name) => (
                <option key={name} value={name} title={name}>
                  {truncateLabel(name, 32)}
                </option>
              ))}
            </select>
            {currentFlagMeta && !currentFlagMeta.enabled ? (
              <p className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 font-mono text-[11px] text-amber-200">
                Disabled (resolves to control)
              </p>
            ) : null}
          </div>
          <button
            id="sankey-highlight-anomalies"
            type="button"
            role="switch"
            aria-checked={highlightAnomalies}
            onClick={() => setHighlightAnomalies((prev) => !prev)}
            className={`group inline-flex items-center gap-2.5 rounded-full border py-1.5 pl-3 pr-1.5 text-xs font-medium ${
              highlightAnomalies
                ? "border-amber-500/50 bg-amber-500/10 text-amber-100"
                : "border-border bg-panel text-zinc-300 hover:border-zinc-500"
            }`}
          >
            Highlight anomalies
            <span
              aria-hidden="true"
              className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                highlightAnomalies ? "bg-amber-400" : "bg-zinc-700"
              }`}
            >
              <span
                className={`absolute h-4.5 w-4.5 rounded-full bg-canvas transition-transform duration-300 ${
                  highlightAnomalies ? "translate-x-[22px]" : "translate-x-[3px]"
                }`}
                style={{ height: 18, width: 18 }}
              />
            </span>
          </button>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <StatTile label="Synthetic users" value={formatCount(currentSankey.total_users)} hint="in this cohort" />
          <StatTile
            label="Largest shift"
            value={largestShift ? formatPp(largestShift.deviation) : "-"}
            hint={largestShift ? largestShift.variant : "no variants"}
            tone={largestShift && Math.abs(largestShift.deviation) > DEVIATION_HIGHLIGHT_PP ? "warn" : "ok"}
          />
          <StatTile
            label="Active overrides"
            value={String(activeOverrideSegments.length)}
            hint={activeOverrideSegments.length > 0 ? activeOverrideSegments.join(", ") : "pure split"}
          />
        </div>
      </div>

      {/* Flow diagram */}
      <div className="glass-card rounded-2xl p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
          <span>
            Population flow for{" "}
            <code title={selectedFlag} className="font-mono text-accent-soft">
              {truncateLabel(selectedFlag, 32)}
            </code>{" "}
            ({formatCount(currentSankey.total_users)} synthetic users)
          </span>
          {anomalies.length > 0 ? (
            <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-0.5 font-mono text-[11px] text-amber-200">
              {anomalies.length} {anomalies.length === 1 ? "anomaly" : "anomalies"} detected
            </span>
          ) : (
            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[11px] text-emerald-200">
              Split within ±2.0 pp
            </span>
          )}
        </div>

        <div className="w-full overflow-x-auto">
          <div className="min-w-[640px]">
            <FlowDiagram
              nodes={flowNodes}
              links={flowLinks}
              totalUsers={currentSankey.total_users}
              muteNormal={highlightAnomalies && anomalies.length > 0}
              ariaLabel={`Population flow Sankey diagram for ${selectedFlag}`}
              textAlternative={
                <div>
                  <p>
                    Population flow for {selectedFlag} across{" "}
                    {formatCount(currentSankey.total_users)} synthetic users.
                  </p>
                  <ul>
                    {variantRows.map((row) => (
                      <li key={row.variant}>
                        {row.variant}: target {formatPercent(row.target)}, observed{" "}
                        {formatPercent(row.observed)}, deviation {formatPp(row.deviation)}
                      </li>
                    ))}
                  </ul>
                  {anomalies.length > 0 ? (
                    <ul>
                      {anomalies.map((anomaly, idx) => (
                        <li key={`${anomaly.code}-${idx}`}>{anomaly.message}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              }
            />
          </div>
        </div>

        <p className="mt-3 border-t border-white/5 pt-3 text-xs leading-relaxed text-zinc-400">
          <span className="font-medium text-zinc-300">Segment attribution:</span> Users are
          attributed to the deciding segment whose override determined the flag value (if multiple
          segments match, the winning override segment); otherwise{" "}
          <code className="rounded-md bg-white/5 px-1.5 py-0.5 font-mono text-zinc-200">
            No segment (split)
          </code>
          .
        </p>

        {highlightAnomalies && anomalies.length > 0 ? (
          <ul
            aria-label="Sankey anomalies"
            className="mt-3 grid gap-2 md:grid-cols-2"
          >
            {anomalies.map((anomaly, idx) => (
              <li
                key={`${anomaly.code}-${idx}`}
                className="flex items-start gap-2.5 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-3 py-2.5 text-xs leading-relaxed text-amber-100"
              >
                <span aria-hidden="true" className="mt-0.5 font-mono text-amber-300">
                  ▲
                </span>
                <span>{anomaly.message}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      {/* Target vs Observed */}
      <div className="glass-card rounded-2xl p-4 sm:p-5">
        <h3 className="mb-3 text-[10px] font-medium uppercase tracking-[0.18em] text-zinc-500">
          Target vs Observed Split
        </h3>
        <div className="w-full overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse text-left text-xs">
            <thead>
              <tr className="text-zinc-500">
                <th className="pb-2 pr-3 font-medium">Variant</th>
                <th className="pb-2 pr-3 font-medium">Target weight</th>
                <th className="pb-2 pr-3 font-medium">Observed weight</th>
                <th className="pb-2 pr-3 font-medium">Deviation</th>
                <th className="pb-2 font-medium">Attribution &amp; Notes</th>
              </tr>
            </thead>
            <tbody>
              {variantRows.map((row) => {
                const style = getVariantStyle(row.variant);
                const deviationBadgeClass = row.highDeviation
                  ? "border-rose-500/40 bg-rose-500/15 text-rose-200"
                  : "border-white/10 bg-white/5 text-zinc-300";
                return (
                  <tr key={row.variant} className="border-t border-white/5">
                    <td className="py-3 pr-3">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium ${style.badgeClass}`}
                      >
                        <span
                          aria-hidden="true"
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: style.dotColor }}
                        />
                        {row.variant}
                      </span>
                    </td>
                    <td className="py-3 pr-3 font-mono text-zinc-300">
                      {formatPercent(row.target)}
                    </td>
                    <td className="py-3 pr-3">
                      <div className="font-mono text-zinc-100">{formatPercent(row.observed)}</div>
                      <div
                        aria-hidden="true"
                        className="relative mt-1.5 h-1.5 w-36 rounded-full bg-white/10"
                      >
                        <div
                          className="h-full rounded-full transition-[width] duration-700"
                          style={{
                            width: `${Math.min(100, Math.max(0, row.observed))}%`,
                            backgroundColor: style.dotColor,
                          }}
                        />
                        <div
                          className="absolute -top-1 h-3.5 w-0.5 rounded bg-white"
                          style={{ left: `${Math.min(100, Math.max(0, row.target))}%` }}
                        />
                      </div>
                    </td>
                    <td className="py-3 pr-3">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold ${deviationBadgeClass}`}
                      >
                        {row.highDeviation ? <span aria-hidden="true">▲</span> : null}
                        <span>{formatPp(row.deviation)}</span>
                      </span>
                    </td>
                    <td className="py-3 text-zinc-400">
                      {row.highDeviation ? (
                        row.hasOverrideExplanation ? (
                          <span>
                            Shifted by active segment override (
                            {activeOverrideSegments.join(", ")}).
                          </span>
                        ) : (
                          <span className="text-amber-200">
                            No segment override explains this shift — it may be sampling noise at
                            this cohort size ({formatCount(currentSankey.total_users)} users).
                          </span>
                        )
                      ) : (
                        <span>Within ±2.0 pp of target weight.</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function StatTile({
  label,
  value,
  hint,
  tone = "ok",
}: {
  label: string;
  value: string;
  hint: string;
  tone?: "ok" | "warn";
}) {
  return (
    <div className="glass-card flex min-w-0 flex-col justify-between rounded-2xl p-4">
      <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-zinc-500">{label}</p>
      <p
        className={`mt-2 truncate text-2xl font-medium tracking-tight sm:text-3xl ${
          tone === "warn" ? "text-amber-300" : "text-white"
        }`}
      >
        {value}
      </p>
      <p className="mt-1 truncate text-[11px] text-zinc-400" title={hint}>
        {hint}
      </p>
    </div>
  );
}
