import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { OverlapCell, OverlapMatrix } from "../api/client";
import { UserDrawer } from "./UserDrawer";
import { formatCellLabel, formatPercent, truncateLabel } from "../utils/formatters";

export interface OverlapHeatmapProps {
  overlap: OverlapMatrix;
}

const MIN_THRESHOLD = 1;
const MAX_THRESHOLD = 60;
const DEFAULT_THRESHOLD = 15;

const MAP_W = 760;
const MAP_H = 440;
const CX = MAP_W / 2;
const CY = MAP_H / 2;
const RX = 270;
const RY = 150;
const NODE_R = 38;
const RING_C = 2 * Math.PI * NODE_R;

function clampThreshold(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_THRESHOLD;
  }
  return Math.min(MAX_THRESHOLD, Math.max(MIN_THRESHOLD, Math.round(value)));
}

interface SelectedPairState {
  flagA: string;
  flagB: string;
  triggerEl: HTMLElement | null;
}

interface MapNode {
  flag: string;
  x: number;
  y: number;
  own: OverlapCell;
}

interface MapEdge {
  flagA: string;
  flagB: string;
  cell: OverlapCell;
  isRisk: boolean;
  d: string;
  lx: number;
  ly: number;
  width: number;
}

export function OverlapHeatmap({ overlap }: OverlapHeatmapProps) {
  const flags = useMemo(() => overlap.flags ?? [], [overlap.flags]);
  const cellsMap = useMemo(() => overlap.cells ?? {}, [overlap.cells]);

  const [threshold, setThreshold] = useState<number>(() =>
    clampThreshold(overlap.threshold ?? DEFAULT_THRESHOLD),
  );
  const [selectedPair, setSelectedPair] = useState<SelectedPairState | null>(null);
  const [hoverFlag, setHoverFlag] = useState<string | null>(null);
  const [hoverEdge, setHoverEdge] = useState<string | null>(null);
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

  const { nodes, edges } = useMemo(() => {
    const count = flags.length;
    const start = count === 2 ? Math.PI : -Math.PI / 2;
    const nodes: MapNode[] = flags.map((flag, i) => {
      const angle = start + (i / Math.max(1, count)) * Math.PI * 2;
      return {
        flag,
        x: CX + Math.cos(angle) * RX,
        y: CY + Math.sin(angle) * RY,
        own: cellsMap[flag]?.[flag] ?? { pct: 0, count: 0, risk: false, sample_users: [] },
      };
    });

    let maxPct = 1;
    for (let i = 0; i < count; i += 1) {
      for (let j = i + 1; j < count; j += 1) {
        const a = flags[i];
        const b = flags[j];
        if (a && b) maxPct = Math.max(maxPct, cellsMap[a]?.[b]?.pct ?? 0);
      }
    }

    const edges: MapEdge[] = [];
    for (let i = 0; i < count; i += 1) {
      for (let j = i + 1; j < count; j += 1) {
        const a = nodes[i];
        const b = nodes[j];
        if (!a || !b) continue;
        const cell = cellsMap[a.flag]?.[b.flag] ?? { pct: 0, count: 0, risk: false, sample_users: [] };
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        const cxp = CX + (mx - CX) * 0.35;
        const cyp = CY + (my - CY) * 0.35;
        edges.push({
          flagA: a.flag,
          flagB: b.flag,
          cell,
          isRisk: cell.pct > threshold,
          d: `M${a.x},${a.y} Q${cxp},${cyp} ${b.x},${b.y}`,
          lx: 0.25 * a.x + 0.5 * cxp + 0.25 * b.x,
          ly: 0.25 * a.y + 0.5 * cyp + 0.25 * b.y,
          width: 3 + (cell.pct / maxPct) * 15,
        });
      }
    }
    return { nodes, edges };
  }, [cellsMap, flags, threshold]);

  const openPairDrawer = (flagA: string, flagB: string, explicitTrigger?: HTMLElement | null) => {
    const fallbackBtn = cellButtonRefs.current[`${flagA}::${flagB}`] ?? null;
    setSelectedPair({
      flagA,
      flagB,
      triggerEl: explicitTrigger ?? fallbackBtn,
    });
  };

  const onKeyActivate = (event: KeyboardEvent, action: () => void) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      action();
    }
  };

  const activeCell = selectedPair ? getCell(selectedPair.flagA, selectedPair.flagB) : null;

  return (
    <div className="space-y-4">
      <h2 className="sr-only">Overlap Exposure</h2>

      {/* Explainer + threshold dial */}
      <div className="glass-card flex flex-col gap-4 rounded-2xl p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <p className="max-w-2xl text-sm leading-relaxed text-zinc-300">
          Overlap means the same user is in a non-control variant of two experiments at once. It can
          contaminate results; it is a risk to review, not always a bug.
        </p>

        <div className="flex shrink-0 items-center gap-4 rounded-2xl border border-white/10 bg-canvas/60 px-4 py-3">
          <div>
            <label
              htmlFor="overlap-threshold-slider"
              className="block text-[10px] font-medium uppercase tracking-[0.18em] text-zinc-500"
            >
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
              style={{ ["--fill" as string]: `${((threshold - MIN_THRESHOLD) / (MAX_THRESHOLD - MIN_THRESHOLD)) * 100}%` }}
              className="mt-2 block w-32 cursor-pointer sm:w-40"
            />
          </div>
          <span
            data-testid="overlap-threshold-value"
            className="min-w-[3.5rem] text-right text-3xl font-medium tracking-tight text-amber-300"
          >
            {threshold}%
          </span>
        </div>
      </div>

      {/* Constellation map */}
      <div className="glass-card overflow-hidden rounded-2xl p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
          <span>
            {flags.length} experiments · click a link or a node to inspect 5 sample synthetic users
          </span>
          <div className="flex flex-wrap items-center gap-4 text-[11px]">
            <span className="inline-flex items-center gap-1.5 text-zinc-300">
              <span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-full border-2 border-accent" />
              Own exposure ring
            </span>
            <span className="inline-flex items-center gap-1.5 text-indigo-200">
              <span aria-hidden="true" className="inline-block h-1 w-5 rounded-full bg-indigo-500/70" />
              &le; {threshold}%
            </span>
            <span className="inline-flex items-center gap-1.5 text-amber-200">
              <span
                aria-hidden="true"
                className="inline-block h-1 w-5 rounded-full bg-gradient-to-r from-amber-400 to-rose-500"
              />
              &gt; {threshold}% risk
            </span>
          </div>
        </div>

        <div className="w-full overflow-x-auto">
          <div className="min-w-[560px]">
            <svg
              role="group"
              aria-label="Overlap exposure heatmap across multivariate flags"
              viewBox={`0 0 ${MAP_W} ${MAP_H}`}
              className="block h-auto w-full"
              data-testid="overlap-map"
            >
              <defs>
                <linearGradient id="edge-risk" x1="0" x2="1" y1="0" y2="0">
                  <stop offset="0%" stopColor="#f5a524" />
                  <stop offset="100%" stopColor="#f43f5e" />
                </linearGradient>
                <radialGradient id="map-core" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#BAF91A" stopOpacity="0.1" />
                  <stop offset="100%" stopColor="#BAF91A" stopOpacity="0" />
                </radialGradient>
                <filter id="edge-glow" x="-30%" y="-30%" width="160%" height="160%">
                  <feGaussianBlur stdDeviation="5" />
                </filter>
              </defs>

              <ellipse cx={CX} cy={CY} rx={RX + 40} ry={RY + 40} fill="url(#map-core)" />
              {[0.45, 0.75, 1].map((k) => (
                <ellipse
                  key={k}
                  cx={CX}
                  cy={CY}
                  rx={RX * k}
                  ry={RY * k}
                  fill="none"
                  stroke="rgba(255,255,255,0.05)"
                  strokeDasharray="2 7"
                />
              ))}

              {edges.map((edge) => {
                const key = `${edge.flagA}::${edge.flagB}`;
                const related =
                  hoverFlag === null
                    ? hoverEdge === null || hoverEdge === key
                    : hoverFlag === edge.flagA || hoverFlag === edge.flagB;
                const label = formatCellLabel(edge.cell.pct, edge.cell.count);
                const action = () => openPairDrawer(edge.flagA, edge.flagB);
                return (
                  <g
                    key={key}
                    role="button"
                    tabIndex={0}
                    data-testid={`overlap-link-${edge.flagA}-${edge.flagB}`}
                    data-risk={edge.isRisk ? "true" : "false"}
                    aria-label={`Overlap ${edge.flagA} and ${edge.flagB}: ${label}${edge.isRisk ? ", collision risk" : ""}`}
                    onClick={action}
                    onKeyDown={(e) => onKeyActivate(e, action)}
                    onMouseEnter={() => setHoverEdge(key)}
                    onMouseLeave={() => setHoverEdge(null)}
                    onFocus={() => setHoverEdge(key)}
                    onBlur={() => setHoverEdge(null)}
                    style={{ cursor: "pointer", opacity: related ? 1 : 0.15, transition: "opacity 0.25s ease" }}
                  >
                    {edge.isRisk ? (
                      <path
                        d={edge.d}
                        fill="none"
                        stroke="url(#edge-risk)"
                        strokeWidth={edge.width + 8}
                        strokeLinecap="round"
                        opacity={0.35}
                        filter="url(#edge-glow)"
                      />
                    ) : null}
                    <path
                      d={edge.d}
                      fill="none"
                      stroke={edge.isRisk ? "url(#edge-risk)" : "rgba(186,249,26,0.38)"}
                      strokeWidth={edge.width}
                      strokeLinecap="round"
                    />
                    <path
                      d={edge.d}
                      fill="none"
                      stroke="#fff"
                      strokeOpacity={0.5}
                      strokeWidth={2}
                      strokeLinecap="round"
                      strokeDasharray="1 16"
                      className="flow-particles"
                    />
                    <path d={edge.d} fill="none" stroke="transparent" strokeWidth={edge.width + 22} />
                    <g transform={`translate(${edge.lx} ${edge.ly})`}>
                      <rect
                        x={-34}
                        y={-14}
                        width={68}
                        height={28}
                        rx={14}
                        fill="#101312"
                        stroke={edge.isRisk ? "#f5a524" : "rgba(186,249,26,0.5)"}
                      />
                      <text
                        textAnchor="middle"
                        y={5}
                        fill={edge.isRisk ? "#fcd34d" : "#E2FF99"}
                        style={{ fontSize: 13, fontWeight: 500 }}
                      >
                        {edge.isRisk ? "▲ " : ""}
                        {formatPercent(edge.cell.pct)}
                      </text>
                    </g>
                  </g>
                );
              })}

              {nodes.map((node) => {
                const dim = hoverFlag !== null && hoverFlag !== node.flag;
                const arc = (Math.min(100, node.own.pct) / 100) * RING_C;
                const action = () => openPairDrawer(node.flag, node.flag);
                const label = formatCellLabel(node.own.pct, node.own.count);
                return (
                  <g
                    key={node.flag}
                    role="button"
                    tabIndex={0}
                    data-testid={`overlap-node-${node.flag}`}
                    aria-label={`${node.flag} own exposure: ${label}`}
                    transform={`translate(${node.x} ${node.y})`}
                    onClick={action}
                    onKeyDown={(e) => onKeyActivate(e, action)}
                    onMouseEnter={() => setHoverFlag(node.flag)}
                    onMouseLeave={() => setHoverFlag(null)}
                    onFocus={() => setHoverFlag(node.flag)}
                    onBlur={() => setHoverFlag(null)}
                    style={{ cursor: "pointer", opacity: dim ? 0.4 : 1, transition: "opacity 0.25s ease" }}
                  >
                    <circle r={NODE_R + 9} fill="#101312" />
                    <circle r={NODE_R} fill="rgba(26,33,29,0.95)" stroke="rgba(255,255,255,0.08)" strokeWidth={7} />
                    <circle
                      r={NODE_R}
                      fill="none"
                      stroke="#BAF91A"
                      strokeWidth={7}
                      strokeLinecap="round"
                      strokeDasharray={`${arc} ${RING_C}`}
                      transform="rotate(-90)"
                      style={{ transition: "stroke-dasharray 0.8s ease" }}
                    />
                    <text textAnchor="middle" y={5} fill="#fff" style={{ fontSize: 15, fontWeight: 500 }}>
                      {formatPercent(node.own.pct)}
                    </text>
                    <text
                      textAnchor="middle"
                      y={NODE_R + 28}
                      className="fill-zinc-200"
                      style={{ fontSize: 13, fontFamily: "ui-monospace, monospace" }}
                    >
                      {truncateLabel(node.flag, 22)}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </div>

        <div className="sr-only" data-testid="overlap-text-alternative">
          <p>
            Overlap exposure matrix across {flags.length} multivariate flags with {threshold}% risk
            threshold.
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
      </div>

      {/* Collision risk callouts */}
      <div className="glass-card rounded-2xl p-4 sm:p-5" aria-label="Collision risk callouts">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[10px] font-medium uppercase tracking-[0.18em] text-zinc-500">
            Collision risk (&gt; {formatPercent(threshold).replace(".0%", "%")})
          </h3>
          <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 font-mono text-[11px] text-zinc-300">
            {collisionRisks.length} {collisionRisks.length === 1 ? "pair" : "pairs"} flagged
          </span>
        </div>

        {collisionRisks.length === 0 ? (
          <p className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 text-xs text-emerald-200">
            No experiment pairs exceed the {threshold}% overlap threshold.
          </p>
        ) : (
          <ul className="grid gap-2.5 md:grid-cols-2 xl:grid-cols-3">
            {collisionRisks.map(({ flagA, flagB, cell }) => (
              <li
                key={`${flagA}::${flagB}`}
                className="relative overflow-hidden rounded-2xl border border-amber-500/25 bg-gradient-to-br from-amber-500/10 to-rose-500/5 p-3.5 text-xs"
              >
                <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1 bg-gradient-to-b from-amber-400 to-rose-500" />
                <div className="flex items-center gap-2 text-amber-200">
                  <span aria-hidden="true" className="font-mono text-[10px] font-bold">
                    ▲ RISK
                  </span>
                </div>
                <div className="mt-2 flex min-w-0 flex-wrap items-center gap-1.5">
                  <code title={flagA} className="max-w-[9rem] truncate font-mono text-zinc-100">
                    {truncateLabel(flagA, 24)}
                  </code>
                  <span aria-hidden="true" className="text-zinc-500">
                    ×
                  </span>
                  <code title={flagB} className="max-w-[9rem] truncate font-mono text-zinc-100">
                    {truncateLabel(flagB, 24)}
                  </code>
                </div>
                <p className="mt-1.5 font-mono text-sm text-amber-100">
                  {formatCellLabel(cell.pct, cell.count)}
                </p>
                <button
                  type="button"
                  onClick={(e) => openPairDrawer(flagA, flagB, e.currentTarget)}
                  className="mt-3 rounded-full border border-amber-400/50 bg-amber-500/15 px-3 py-1 text-xs font-medium text-amber-100 hover:bg-amber-500/30"
                >
                  Inspect 5 users
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Bubble matrix (keyboard + screen reader friendly cell inspection) */}
      <div className="glass-card rounded-2xl p-4 sm:p-5">
        <h3 className="mb-3 text-[10px] font-medium uppercase tracking-[0.18em] text-zinc-500">
          Overlap Matrix Details
        </h3>
        <div className="w-full overflow-x-auto">
          <table className="w-full min-w-[460px] border-collapse text-left text-xs">
            <thead>
              <tr className="text-zinc-500">
                <th className="pb-2 pr-3 font-medium">Experiment</th>
                {flags.map((flagCol) => (
                  <th key={flagCol} title={flagCol} className="px-2 pb-2 font-mono font-medium">
                    <span className="block max-w-[10rem] truncate">
                      {truncateLabel(flagCol, 20)}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {flags.map((flagRow, rowIdx) => (
                <tr key={flagRow} className="border-t border-white/5">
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
                    const size = 14 + Math.min(100, cell.pct) * 0.28;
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
                          className={`flex w-full items-center gap-2.5 rounded-full border py-1.5 pl-2 pr-3.5 text-left font-mono text-[11px] ${
                            isDiagonal
                              ? "border-white/10 bg-white/[0.03] text-zinc-300 hover:border-accent/50"
                              : isRisk
                                ? "border-amber-500/50 bg-amber-500/10 text-amber-100 hover:border-amber-400"
                                : "border-white/10 bg-white/[0.03] text-zinc-300 hover:border-accent/50"
                          }`}
                        >
                          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center">
                            <span
                              aria-hidden="true"
                              className="rounded-full"
                              style={{
                                width: size,
                                height: size,
                                maxWidth: 36,
                                maxHeight: 36,
                                background: isDiagonal
                                  ? "#BAF91A"
                                  : isRisk
                                    ? "linear-gradient(135deg,#f5a524,#f43f5e)"
                                    : "rgba(186,249,26,0.45)",
                                opacity: isDiagonal ? 0.85 : 1,
                              }}
                            />
                          </span>
                          {isDiagonal ? (
                            <span className="block">
                              <span className="text-[10px] uppercase text-zinc-500">Own: </span>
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
