import { useMemo, useState } from "react";
import type { Data, Layout } from "plotly.js-dist-min";
import type {
  MultivariateFlagSummary,
  SankeyAnomaly,
  SankeyData,
  SimulateResponse,
} from "../api/client";
import { PlotlyChart } from "./PlotlyChart";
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
    return "#6366f1";
  }
  if (level === "segment") {
    return label === NO_SEGMENT_LABEL ? "#475569" : "#0ea5e9";
  }
  return getVariantColor(label);
}

interface LinkEmphasis {
  color: string;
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
    if (targetId.startsWith("variant:")) {
      const variantKey = targetId.slice("variant:".length);
      const base = getVariantColor(variantKey);
      return {
        color: variantKey === "control" ? "rgba(113, 113, 122, 0.35)" : `${base}59`,
        isAnomaly,
        reason: null,
      };
    }
    return {
      color: "rgba(99, 102, 241, 0.32)",
      isAnomaly,
      reason: null,
    };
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
    color: "rgba(148, 163, 184, 0.14)",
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

  const { plotData, plotLayout } = useMemo<{ data: Data[]; layout: Partial<Layout> } extends infer R
    ? { plotData: R extends { data: infer D } ? D : never; plotLayout: R extends { layout: infer L } ? L : never }
    : never>(() => {
    if (!currentSankey) {
      return { plotData: [], plotLayout: {} };
    }

    const nodes = currentSankey.nodes ?? [];
    const links = currentSankey.links ?? [];
    const indexById = new Map<string, number>();
    nodes.forEach((node, idx) => {
      indexById.set(node.id, idx);
    });

    const levelCounts = { cohort: 0, segment: 0, variant: 0 };
    for (const node of nodes) {
      levelCounts[node.level] += 1;
    }
    const levelSeen = { cohort: 0, segment: 0, variant: 0 };

    const nodeX: number[] = [];
    const nodeY: number[] = [];
    const nodeLabels: string[] = [];
    const nodeColors: string[] = [];
    const nodeCustomData: string[] = [];

    for (const node of nodes) {
      const pos = levelSeen[node.level];
      levelSeen[node.level] += 1;
      const totalInLevel = Math.max(1, levelCounts[node.level]);

      nodeX.push(node.level === "cohort" ? 0.02 : node.level === "segment" ? 0.5 : 0.98);
      nodeY.push((pos + 0.5) / totalInLevel);
      nodeLabels.push(truncateLabel(node.label, 24));
      nodeCustomData.push(node.label);
      nodeColors.push(resolveNodeColor(node.level, node.label));
    }

    const linkSources: number[] = [];
    const linkTargets: number[] = [];
    const linkValues: number[] = [];
    const linkColors: string[] = [];
    const linkCustomData: string[] = [];

    for (const link of links) {
      const sIdx = indexById.get(link.source);
      const tIdx = indexById.get(link.target);
      if (sIdx === undefined || tIdx === undefined || link.value <= 0) {
        continue;
      }
      const emphasis = classifyLinkEmphasis(link.source, link.target, currentSankey, highlightAnomalies);
      const pctOfCohort =
        currentSankey.total_users > 0 ? (link.value / currentSankey.total_users) * 100 : 0;
      const note = emphasis.reason ? `<br>${emphasis.reason}` : "";

      linkSources.push(sIdx);
      linkTargets.push(tIdx);
      linkValues.push(link.value);
      linkColors.push(emphasis.color);
      linkCustomData.push(
        `${formatCount(link.value)} users (${formatPercent(pctOfCohort)})${note}`,
      );
    }

    const sankeyTrace: Data = {
      type: "sankey",
      arrangement: "snap",
      orientation: "h",
      node: {
        pad: 18,
        thickness: 18,
        line: { color: "#252b38", width: 1 },
        label: nodeLabels,
        color: nodeColors,
        x: nodeX,
        y: nodeY,
        customdata: nodeCustomData,
        hovertemplate: "%{customdata}<br>%{value:,} users<extra></extra>",
      },
      link: {
        source: linkSources,
        target: linkTargets,
        value: linkValues,
        color: linkColors,
        customdata: linkCustomData,
        hovertemplate:
          "%{source.customdata} → %{target.customdata}<br>%{customdata}<extra></extra>",
      },
    };

    const layout: Partial<Layout> = {
      margin: { t: 28, r: 20, b: 18, l: 20 },
      annotations: [
        {
          x: 0.01,
          y: 1.07,
          xref: "paper",
          yref: "paper",
          text: "Cohort",
          showarrow: false,
          font: { color: "#a1a1aa", size: 11 },
          xanchor: "left",
        },
        {
          x: 0.5,
          y: 1.07,
          xref: "paper",
          yref: "paper",
          text: "Matched segment",
          showarrow: false,
          font: { color: "#a1a1aa", size: 11 },
          xanchor: "center",
        },
        {
          x: 0.99,
          y: 1.07,
          xref: "paper",
          yref: "paper",
          text: "Variant",
          showarrow: false,
          font: { color: "#a1a1aa", size: 11 },
          xanchor: "right",
        },
      ],
    };

    return { plotData: [sankeyTrace], plotLayout: layout };
  }, [currentSankey, highlightAnomalies]);

  if (!currentSankey) {
    return null;
  }

  const anomalies = currentSankey.anomalies ?? [];

  return (
    <div className="space-y-4">
      <h2 className="sr-only">Population Flow</h2>
      {/* Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface p-3 sm:px-4">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <label htmlFor="sankey-flag-select" className="text-xs font-medium text-zinc-300">
            Experiment flag
          </label>
          <select
            id="sankey-flag-select"
            value={selectedFlag}
            title={selectedFlag}
            onChange={(e) => setSelectedFlagState(e.target.value)}
            className="max-w-[220px] truncate rounded border border-border bg-canvas px-2.5 py-1.5 font-mono text-xs text-zinc-100 sm:max-w-xs"
          >
            {flagNames.map((name) => (
              <option key={name} value={name} title={name}>
                {truncateLabel(name, 32)}
              </option>
            ))}
          </select>
          <span
            title={selectedFlag}
            className="hidden max-w-[16rem] truncate font-mono text-xs text-indigo-300 sm:inline-block"
          >
            {selectedFlag}
          </span>
          {currentFlagMeta && !currentFlagMeta.enabled ? (
            <span className="rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] text-amber-200">
              Disabled (resolves to control)
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-2.5">
          <button
            id="sankey-highlight-anomalies"
            type="button"
            role="switch"
            aria-checked={highlightAnomalies}
            onClick={() => setHighlightAnomalies((prev) => !prev)}
            className={`inline-flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs font-medium transition ${
              highlightAnomalies
                ? "border-amber-500/50 bg-amber-500/15 text-amber-200"
                : "border-border bg-panel text-zinc-300 hover:border-zinc-500"
            }`}
          >
            <span
              aria-hidden="true"
              className={`inline-block h-2 w-2 rounded-full ${
                highlightAnomalies ? "bg-amber-400" : "bg-zinc-500"
              }`}
            />
            Highlight anomalies
          </button>
        </div>
      </div>

      {/* Sankey Chart Card */}
      <div className="rounded-lg border border-border bg-surface p-3 sm:p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
          <span>
            Population flow for{" "}
            <code title={selectedFlag} className="font-mono text-zinc-200">
              {truncateLabel(selectedFlag, 32)}
            </code>{" "}
            ({formatCount(currentSankey.total_users)} synthetic users)
          </span>
          {anomalies.length > 0 ? (
            <span className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] text-amber-200">
              {anomalies.length} {anomalies.length === 1 ? "anomaly" : "anomalies"} detected
            </span>
          ) : (
            <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] text-emerald-200">
              Split within ±2.0 pp
            </span>
          )}
        </div>

        <div className="w-full overflow-x-auto">
          <div className="min-w-[540px]">
            <PlotlyChart
              data={plotData}
              layout={plotLayout}
              height={360}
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

        <p className="mt-2 border-t border-border/70 pt-2.5 text-xs text-zinc-400">
          <span className="font-semibold text-zinc-300">Segment attribution:</span> Users are
          attributed to the deciding segment whose override determined the flag value (if multiple
          segments match, the winning override segment); otherwise{" "}
          <code className="rounded bg-panel px-1 py-0.5 font-mono text-zinc-200">
            No segment (split)
          </code>
          .
        </p>

        {highlightAnomalies && anomalies.length > 0 ? (
          <ul
            aria-label="Sankey anomalies"
            className="mt-2.5 space-y-1.5 rounded-md border border-amber-500/30 bg-amber-950/20 px-3 py-2 text-xs text-amber-100"
          >
            {anomalies.map((anomaly, idx) => (
              <li key={`${anomaly.code}-${idx}`} className="flex items-start gap-2">
                <span aria-hidden="true" className="font-mono text-amber-300">
                  ▲
                </span>
                <span>{anomaly.message}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      {/* Target vs Observed Table */}
      <div className="rounded-lg border border-border bg-surface p-3 sm:p-4">
        <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-zinc-300">
          Target vs Observed Split
        </h3>
        <div className="w-full overflow-x-auto">
          <table className="w-full min-w-[480px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-border text-zinc-400">
                <th className="py-2 pr-3 font-medium">Variant</th>
                <th className="py-2 pr-3 font-medium">Target weight</th>
                <th className="py-2 pr-3 font-medium">Observed weight</th>
                <th className="py-2 pr-3 font-medium">Deviation</th>
                <th className="py-2 font-medium">Attribution &amp; Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {variantRows.map((row) => {
                const style = getVariantStyle(row.variant);
                const deviationBadgeClass = row.highDeviation
                  ? "border-rose-500/40 bg-rose-500/15 text-rose-200"
                  : "border-border bg-panel text-zinc-300";
                return (
                  <tr key={row.variant}>
                    <td className="py-2 pr-3">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[11px] font-medium ${style.badgeClass}`}
                      >
                        <span
                          aria-hidden="true"
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: style.dotColor }}
                        />
                        {row.variant}
                      </span>
                    </td>
                    <td className="py-2 pr-3 font-mono text-zinc-300">
                      {formatPercent(row.target)}
                    </td>
                    <td className="py-2 pr-3 font-mono text-zinc-100">
                      {formatPercent(row.observed)}
                    </td>
                    <td className="py-2 pr-3">
                      <span
                        className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold ${deviationBadgeClass}`}
                      >
                        {row.highDeviation ? <span aria-hidden="true">▲</span> : null}
                        <span>{formatPp(row.deviation)}</span>
                      </span>
                    </td>
                    <td className="py-2 text-zinc-400">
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
