import { useMemo, useRef, useState } from "react";
import type { ColorScale, Data, Layout, PlotMouseEvent } from "plotly.js-dist-min";
import type { OverlapCell, OverlapMatrix } from "../api/client";
import { PlotlyChart } from "./PlotlyChart";
import { UserDrawer } from "./UserDrawer";
import { formatCellLabel, formatPercent, truncateLabel } from "../utils/formatters";

export interface OverlapHeatmapProps {
  overlap: OverlapMatrix;
}

const MIN_THRESHOLD = 1;
const MAX_THRESHOLD = 60;
const DEFAULT_THRESHOLD = 15;

function clampThreshold(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_THRESHOLD;
  }
  return Math.min(MAX_THRESHOLD, Math.max(MIN_THRESHOLD, Math.round(value)));
}

/**
 * Map a cell's percentage to a normalized [0, 1] scale so Plotly renders:
 * - 0.0: distinct dark slate for diagonal (own exposure) cells
 * - 0.08..0.45: calm slate-to-indigo for off-diagonal cells <= threshold
 * - 0.52..1.0: amber-to-red scale for off-diagonal cells > threshold
 */
function normalizeHeatmapZ(pct: number, threshold: number, isDiagonal: boolean): number {
  if (isDiagonal) {
    return 0;
  }
  if (pct <= threshold) {
    const ratio = threshold > 0 ? Math.max(0, pct) / threshold : 0;
    return 0.08 + ratio * 0.37;
  }
  const span = Math.max(1, 100 - threshold);
  const ratio = Math.min(1, (pct - threshold) / span);
  return 0.52 + ratio * 0.48;
}

const OVERLAP_COLORSCALE: ColorScale = [
  [0.0, "#1e293b"],
  [0.07, "#1e293b"],
  [0.08, "#111827"],
  [0.45, "#312e81"],
  [0.52, "#d97706"],
  [0.76, "#ea580c"],
  [1.0, "#dc2626"],
];

interface SelectedPairState {
  flagA: string;
  flagB: string;
  triggerEl: HTMLElement | null;
}

export function OverlapHeatmap({ overlap }: OverlapHeatmapProps) {
  const flags = useMemo(() => overlap.flags ?? [], [overlap.flags]);
  const cellsMap = useMemo(() => overlap.cells ?? {}, [overlap.cells]);

  const [threshold, setThreshold] = useState<number>(() =>
    clampThreshold(overlap.threshold ?? DEFAULT_THRESHOLD),
  );
  const [selectedPair, setSelectedPair] = useState<SelectedPairState | null>(null);
  const cellButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const getCell = (flagA: string, flagB: string): OverlapCell => {
    return (
      cellsMap[flagA]?.[flagB] ?? {
        pct: 0,
        count: 0,
        risk: false,
        sample_users: [],
      }
    );
  };

  const collisionRisks = useMemo(() => {
    const pairs: Array<{ flagA: string; flagB: string; cell: OverlapCell }> = [];
    for (let i = 0; i < flags.length; i += 1) {
      const flagA = flags[i];
      if (!flagA) continue;
      for (let j = i + 1; j < flags.length; j += 1) {
        const flagB = flags[j];
        if (!flagB) continue;
        const cell = cellsMap[flagA]?.[flagB];
        if (cell && cell.pct > threshold) {
          pairs.push({ flagA, flagB, cell });
        }
      }
    }
    return pairs.sort((a, b) => b.cell.pct - a.cell.pct);
  }, [cellsMap, flags, threshold]);

  const { plotData, plotLayout } = useMemo(() => {
    const axisLabels = flags.map((flag) => truncateLabel(flag, 20));
    const zMatrix: number[][] = [];
    const textMatrix: string[][] = [];
    const hoverMatrix: string[][] = [];

    for (let rowIdx = 0; rowIdx < flags.length; rowIdx += 1) {
      const flagRow = flags[rowIdx];
      if (!flagRow) continue;
      const zRow: number[] = [];
      const tRow: string[] = [];
      const hRow: string[] = [];

      for (let colIdx = 0; colIdx < flags.length; colIdx += 1) {
        const flagCol = flags[colIdx];
        if (!flagCol) continue;
        const isDiagonal = rowIdx === colIdx;
        const cell = cellsMap[flagRow]?.[flagCol] ?? {
          pct: 0,
          count: 0,
          risk: false,
          sample_users: [],
        };
        const formatted = formatCellLabel(cell.pct, cell.count);
        const isRisk = !isDiagonal && cell.pct > threshold;

        zRow.push(normalizeHeatmapZ(cell.pct, threshold, isDiagonal));
        if (isDiagonal) {
          tRow.push(`Own: ${formatted}`);
          hRow.push(`${flagRow} (own exposure)<br>${formatted}<br>Click to inspect sample users`);
        } else if (isRisk) {
          tRow.push(`▲ ${formatted}`);
          hRow.push(
            `${flagRow} × ${flagCol}<br><b>Collision risk (&gt; ${threshold}%)</b>: ${formatted}<br>Click to inspect sample users`,
          );
        } else {
          tRow.push(formatted);
          hRow.push(`${flagRow} × ${flagCol}<br>${formatted}<br>Click to inspect sample users`);
        }
      }

      zMatrix.push(zRow);
      textMatrix.push(tRow);
      hoverMatrix.push(hRow);
    }

    const trace: Data = {
      type: "heatmap",
      x: axisLabels,
      y: axisLabels,
      z: zMatrix,
      zmin: 0,
      zmax: 1,
      colorscale: OVERLAP_COLORSCALE,
      showscale: false,
      xgap: 3,
      ygap: 3,
      text: textMatrix,
      texttemplate: "%{text}",
      textfont: {
        color: "#f4f4f5",
        size: 11,
      },
      hovertext: hoverMatrix,
      hoverinfo: "text",
    };

    const layout: Partial<Layout> = {
      margin: { t: 24, r: 20, b: 64, l: 130 },
      xaxis: {
        side: "bottom",
        tickfont: { color: "#d4d4d8", size: 11 },
        fixedrange: true,
      },
      yaxis: {
        autorange: "reversed",
        tickfont: { color: "#d4d4d8", size: 11 },
        fixedrange: true,
      },
    };

    return { plotData: [trace], plotLayout: layout };
  }, [cellsMap, flags, threshold]);

  const openPairDrawer = (flagA: string, flagB: string, explicitTrigger?: HTMLElement | null) => {
    const fallbackBtn = cellButtonRefs.current[`${flagA}::${flagB}`] ?? null;
    setSelectedPair({
      flagA,
      flagB,
      triggerEl: explicitTrigger ?? fallbackBtn,
    });
  };

  const handleHeatmapClick = (event: PlotMouseEvent) => {
    const point = event.points?.[0];
    if (!point) {
      return;
    }
    const pointWithIndices = point as unknown as { pointIndex?: [number, number] };
    const indices = pointWithIndices.pointIndex;
    if (!Array.isArray(indices) || indices.length < 2) {
      return;
    }
    const rowIdx = indices[0];
    const colIdx = indices[1];
    const flagA = flags[rowIdx];
    const flagB = flags[colIdx];
    if (flagA && flagB) {
      openPairDrawer(flagA, flagB);
    }
  };

  const activeCell = selectedPair ? getCell(selectedPair.flagA, selectedPair.flagB) : null;
  const chartHeight = Math.max(320, flags.length * 88 + 90);
  const chartMinWidth = Math.max(480, flags.length * 165);

  return (
    <div className="space-y-4">
      <h2 className="sr-only">Overlap Exposure</h2>
      {/* Explainer + Threshold Slider */}
      <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-3 sm:flex-row sm:items-center sm:justify-between sm:px-4">
        <p className="max-w-2xl text-xs leading-relaxed text-zinc-300">
          Overlap means the same user is in a non-control variant of two experiments at once. It can
          contaminate results; it is a risk to review, not always a bug.
        </p>

        <div className="flex shrink-0 flex-wrap items-center gap-2.5 rounded-md border border-border bg-canvas px-3 py-2">
          <label htmlFor="overlap-threshold-slider" className="text-xs font-medium text-zinc-300">
            Risk threshold
          </label>
          <input
            id="overlap-threshold-slider"
            aria-label="Overlap risk threshold percentage"
            type="range"
            min={MIN_THRESHOLD}
            max={MAX_THRESHOLD}
            step={1}
            value={threshold}
            aria-valuemin={MIN_THRESHOLD}
            aria-valuemax={MAX_THRESHOLD}
            aria-valuenow={threshold}
            aria-valuetext={`${threshold}%`}
            onChange={(e) => setThreshold(clampThreshold(Number(e.target.value)))}
            className="h-1.5 w-28 cursor-pointer accent-amber-500 sm:w-32"
          />
          <span
            data-testid="overlap-threshold-value"
            className="min-w-[3rem] text-right font-mono text-xs font-semibold text-amber-300"
          >
            {threshold}%
          </span>
        </div>
      </div>

      {/* Heatmap Card */}
      <div className="rounded-lg border border-border bg-surface p-3 sm:p-4">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
          <span>
            {flags.length} × {flags.length} overlap matrix — click any cell to inspect 5 sample
            synthetic users
          </span>
          <div className="flex flex-wrap items-center gap-3 font-mono text-[11px]">
            <span className="inline-flex items-center gap-1.5 text-zinc-300">
              <span
                aria-hidden="true"
                className="inline-block h-2.5 w-2.5 rounded-sm bg-slate-800 ring-1 ring-slate-600"
              />
              Own exposure (diagonal)
            </span>
            <span className="inline-flex items-center gap-1.5 text-indigo-200">
              <span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-sm bg-indigo-900" />
              &le; {threshold}%
            </span>
            <span className="inline-flex items-center gap-1.5 text-amber-200">
              <span
                aria-hidden="true"
                className="inline-block h-2.5 w-2.5 rounded-sm bg-gradient-to-r from-amber-500 to-red-600"
              />
              &gt; {threshold}% risk
            </span>
          </div>
        </div>

        <div className="w-full overflow-x-auto">
          <div style={{ minWidth: chartMinWidth }}>
            <PlotlyChart
              data={plotData}
              layout={plotLayout}
              height={chartHeight}
              onClick={handleHeatmapClick}
              ariaLabel="Overlap exposure heatmap across multivariate flags"
              textAlternative={
                <div>
                  <p>
                    Overlap exposure matrix across {flags.length} multivariate flags with{" "}
                    {threshold}% risk threshold.
                  </p>
                  <ul>
                    {flags.flatMap((flagA, i) =>
                      flags.slice(i).map((flagB) => {
                        const cell = getCell(flagA, flagB);
                        const isDiagonal = flagA === flagB;
                        const isRisk = !isDiagonal && cell.pct > threshold;
                        return (
                          <li key={`${flagA}::${flagB}`}>
                            {isDiagonal
                              ? `${flagA} own exposure: ${formatCellLabel(cell.pct, cell.count)}`
                              : `${flagA} and ${flagB}: ${formatCellLabel(cell.pct, cell.count)}${isRisk ? " (collision risk)" : ""}`}
                          </li>
                        );
                      }),
                    )}
                  </ul>
                </div>
              }
            />
          </div>
        </div>
      </div>

      {/* Collision Risk Callout List */}
      <div
        className="rounded-lg border border-border bg-surface p-3 sm:p-4"
        aria-label="Collision risk callouts"
      >
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-200">
            Collision risk (&gt; {formatPercent(threshold).replace(".0%", "%")})
          </h3>
          <span className="font-mono text-[11px] text-zinc-400">
            {collisionRisks.length} {collisionRisks.length === 1 ? "pair" : "pairs"} flagged
          </span>
        </div>

        {collisionRisks.length === 0 ? (
          <p className="rounded border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
            No experiment pairs exceed the {threshold}% overlap threshold.
          </p>
        ) : (
          <ul className="space-y-2">
            {collisionRisks.map(({ flagA, flagB, cell }) => (
              <li
                key={`${flagA}::${flagB}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/40 bg-amber-950/20 px-3 py-2 text-xs"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="inline-flex items-center rounded border border-amber-500/50 bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-200"
                  >
                    ▲ RISK
                  </span>
                  <code title={flagA} className="max-w-[10rem] truncate font-mono text-zinc-100">
                    {truncateLabel(flagA, 24)}
                  </code>
                  <span aria-hidden="true" className="text-zinc-400">
                    ×
                  </span>
                  <code title={flagB} className="max-w-[10rem] truncate font-mono text-zinc-100">
                    {truncateLabel(flagB, 24)}
                  </code>
                  <span className="font-mono text-amber-200">
                    {formatCellLabel(cell.pct, cell.count)}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={(e) => openPairDrawer(flagA, flagB, e.currentTarget)}
                  className="shrink-0 rounded border border-amber-400/50 bg-amber-500/20 px-2.5 py-1 text-xs font-medium text-amber-100 transition hover:bg-amber-500/30"
                >
                  Inspect 5 users
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Accessible Interactive Matrix Grid (Keyboard + Screen Reader + Cell Inspection) */}
      <div className="rounded-lg border border-border bg-surface p-3 sm:p-4">
        <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-zinc-300">
          Overlap Matrix Details
        </h3>
        <div className="w-full overflow-x-auto">
          <table className="w-full min-w-[460px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-border text-zinc-400">
                <th className="py-2 pr-3 font-medium">Experiment</th>
                {flags.map((flagCol) => (
                  <th key={flagCol} title={flagCol} className="px-2 py-2 font-mono font-medium">
                    <span className="block max-w-[10rem] truncate">
                      {truncateLabel(flagCol, 20)}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {flags.map((flagRow, rowIdx) => (
                <tr key={flagRow}>
                  <th
                    scope="row"
                    title={flagRow}
                    className="py-2 pr-3 font-mono font-medium text-zinc-200"
                  >
                    <span className="block max-w-[10rem] truncate">
                      {truncateLabel(flagRow, 20)}
                    </span>
                  </th>
                  {flags.map((flagCol, colIdx) => {
                    const isDiagonal = rowIdx === colIdx;
                    const cell = getCell(flagRow, flagCol);
                    const isRisk = !isDiagonal && cell.pct > threshold;
                    const label = formatCellLabel(cell.pct, cell.count);
                    return (
                      <td key={`${flagRow}::${flagCol}`} className="px-1.5 py-1.5">
                        <button
                          ref={(el) => {
                            cellButtonRefs.current[`${flagRow}::${flagCol}`] = el;
                          }}
                          type="button"
                          data-testid={`heatmap-cell-${flagRow}-${flagCol}`}
                          aria-label={
                            isDiagonal
                              ? `${flagRow} own exposure: ${label}`
                              : `Overlap ${flagRow} and ${flagCol}: ${label}${isRisk ? ", collision risk" : ""}`
                          }
                          onClick={(e) => openPairDrawer(flagRow, flagCol, e.currentTarget)}
                          className={`w-full rounded border px-2 py-1.5 text-left font-mono text-[11px] transition ${
                            isDiagonal
                              ? "border-slate-700 bg-slate-900/80 text-slate-300 hover:border-slate-500"
                              : isRisk
                                ? "border-amber-500/60 bg-gradient-to-r from-amber-500/20 to-rose-600/20 text-amber-100 hover:border-amber-400"
                                : "border-border bg-panel/70 text-zinc-300 hover:border-indigo-400/60"
                          }`}
                        >
                          {isDiagonal ? (
                            <span className="block">
                              <span className="text-[10px] uppercase text-slate-400">Own: </span>
                              {label}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1">
                              {isRisk ? (
                                <span aria-hidden="true" className="text-amber-300">
                                  ▲
                                </span>
                              ) : null}
                              <span>{label}</span>
                            </span>
                          )}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <UserDrawer
        open={selectedPair !== null}
        flagA={selectedPair?.flagA ?? ""}
        flagB={selectedPair?.flagB ?? ""}
        cell={activeCell}
        threshold={threshold}
        returnFocusTo={selectedPair?.triggerEl}
        onClose={() => setSelectedPair(null)}
      />
    </div>
  );
}
