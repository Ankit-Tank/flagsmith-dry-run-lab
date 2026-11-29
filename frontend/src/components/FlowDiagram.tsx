import { useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { formatCount, formatPercent, truncateLabel } from "../utils/formatters";

export type FlowLevel = "cohort" | "segment" | "variant";

export interface FlowNodeInput {
  id: string;
  label: string;
  level: FlowLevel;
  color: string;
  /** Optional emphasis ring (e.g. an override that absorbs a large share of traffic). */
  flagged?: boolean;
}

export interface FlowLinkInput {
  source: string;
  target: string;
  value: number;
  /** Fill override (rgba/hex). When omitted a source->target gradient is used. */
  color?: string;
  anomaly?: boolean;
  reason?: string | null;
}

export interface FlowDiagramProps {
  nodes: readonly FlowNodeInput[];
  links: readonly FlowLinkInput[];
  totalUsers: number;
  ariaLabel: string;
  textAlternative: ReactNode;
  /** When true, links without an anomaly are visually muted. */
  muteNormal?: boolean;
}

const VIEW_W = 1000;
const CARD_W = 196;
const COL_X: Record<FlowLevel, number> = { cohort: 0, segment: (VIEW_W - CARD_W) / 2, variant: VIEW_W - CARD_W };
const COLUMN_TITLES: Record<FlowLevel, string> = {
  cohort: "Synthetic cohort",
  segment: "Deciding segment",
  variant: "Variant served",
};
const HEADER_H = 34;
const GAP = 16;
const MIN_CARD_H = 52;
const MAX_COL_H = 360;

interface PlacedNode extends FlowNodeInput {
  value: number;
  x: number;
  y: number;
  h: number;
}

interface PlacedLink extends FlowLinkInput {
  key: string;
  src: PlacedNode;
  tgt: PlacedNode;
  sTop: number;
  sBot: number;
  tTop: number;
  tBot: number;
}

interface Tip {
  x: number;
  y: number;
  title: string;
  body: string;
}

function layoutFlow(nodes: readonly FlowNodeInput[], links: readonly FlowLinkInput[], total: number) {
  const outSum = new Map<string, number>();
  const inSum = new Map<string, number>();
  for (const l of links) {
    if (l.value <= 0) continue;
    outSum.set(l.source, (outSum.get(l.source) ?? 0) + l.value);
    inSum.set(l.target, (inSum.get(l.target) ?? 0) + l.value);
  }

  const levels: FlowLevel[] = ["cohort", "segment", "variant"];
  const columns = new Map<FlowLevel, FlowNodeInput[]>();
  for (const level of levels) columns.set(level, nodes.filter((n) => n.level === level));

  const valueOf = (n: FlowNodeInput): number => {
    const out = outSum.get(n.id) ?? 0;
    const inc = inSum.get(n.id) ?? 0;
    return Math.max(out, inc, n.level === "cohort" ? total : 0);
  };

  let ky = Number.POSITIVE_INFINITY;
  for (const level of levels) {
    const col = columns.get(level) ?? [];
    if (col.length === 0) continue;
    const sum = col.reduce((acc, n) => acc + valueOf(n), 0);
    if (sum > 0) ky = Math.min(ky, (MAX_COL_H - GAP * (col.length - 1)) / sum);
  }
  if (!Number.isFinite(ky)) ky = 1;

  const colHeights = levels.map((level) => {
    const col = columns.get(level) ?? [];
    if (col.length === 0) return 0;
    return col.reduce((acc, n) => acc + Math.max(MIN_CARD_H, valueOf(n) * ky), 0) + GAP * (col.length - 1);
  });
  const bodyH = Math.max(MIN_CARD_H, ...colHeights);

  const placed = new Map<string, PlacedNode>();
  levels.forEach((level, li) => {
    const col = columns.get(level) ?? [];
    let y = HEADER_H + (bodyH - (colHeights[li] ?? 0)) / 2;
    for (const n of col) {
      const h = Math.max(MIN_CARD_H, valueOf(n) * ky);
      placed.set(n.id, { ...n, value: valueOf(n), x: COL_X[level], y, h });
      y += h + GAP;
    }
  });

  const valid = links.filter((l) => l.value > 0 && placed.has(l.source) && placed.has(l.target));
  const outCursor = new Map<string, number>();
  const inCursor = new Map<string, number>();
  const order = (id: string) => placed.get(id)?.y ?? 0;

  const sortedForOut = [...valid].sort((a, b) => order(a.target) - order(b.target));
  const sOffsets = new Map<FlowLinkInput, [number, number]>();
  for (const l of sortedForOut) {
    const src = placed.get(l.source);
    if (!src) continue;
    const th = (l.value / (outSum.get(l.source) ?? l.value)) * src.h;
    const start = outCursor.get(l.source) ?? 0;
    sOffsets.set(l, [src.y + start, src.y + start + th]);
    outCursor.set(l.source, start + th);
  }
  const sortedForIn = [...valid].sort((a, b) => order(a.source) - order(b.source));
  const tOffsets = new Map<FlowLinkInput, [number, number]>();
  for (const l of sortedForIn) {
    const tgt = placed.get(l.target);
    if (!tgt) continue;
    const th = (l.value / (inSum.get(l.target) ?? l.value)) * tgt.h;
    const start = inCursor.get(l.target) ?? 0;
    tOffsets.set(l, [tgt.y + start, tgt.y + start + th]);
    inCursor.set(l.target, start + th);
  }

  const placedLinks: PlacedLink[] = [];
  for (const l of valid) {
    const src = placed.get(l.source);
    const tgt = placed.get(l.target);
    const so = sOffsets.get(l);
    const to = tOffsets.get(l);
    if (!src || !tgt || !so || !to) continue;
    placedLinks.push({
      ...l,
      key: `${l.source}>${l.target}`,
      src,
      tgt,
      sTop: so[0],
      sBot: so[1],
      tTop: to[0],
      tBot: to[1],
    });
  }

  return { nodes: [...placed.values()], links: placedLinks, height: HEADER_H + bodyH + 8 };
}

function bandPath(l: PlacedLink): string {
  const x0 = l.src.x + CARD_W;
  const x1 = l.tgt.x;
  const mx = (x0 + x1) / 2;
  return [
    `M${x0},${l.sTop}`,
    `C${mx},${l.sTop} ${mx},${l.tTop} ${x1},${l.tTop}`,
    `L${x1},${l.tBot}`,
    `C${mx},${l.tBot} ${mx},${l.sBot} ${x0},${l.sBot}`,
    "Z",
  ].join(" ");
}

function centerPath(l: PlacedLink): string {
  const x0 = l.src.x + CARD_W;
  const x1 = l.tgt.x;
  const mx = (x0 + x1) / 2;
  const y0 = (l.sTop + l.sBot) / 2;
  const y1 = (l.tTop + l.tBot) / 2;
  return `M${x0},${y0} C${mx},${y0} ${mx},${y1} ${x1},${y1}`;
}

/**
 * Custom SVG flow diagram: node "cards" connected by flowing, gradient bands with animated
 * direction particles. Hovering a node or band spotlights everything connected to it.
 */
export function FlowDiagram({
  nodes,
  links,
  totalUsers,
  ariaLabel,
  textAlternative,
  muteNormal = false,
}: FlowDiagramProps) {
  const layout = useMemo(() => layoutFlow(nodes, links, totalUsers), [nodes, links, totalUsers]);
  const [hover, setHover] = useState<{ kind: "node" | "link"; id: string } | null>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  const connectedNodeIds = useMemo(() => {
    const ids = new Set<string>();
    if (!hover) return ids;
    if (hover.kind === "node") {
      ids.add(hover.id);
      for (const l of layout.links) {
        if (l.source === hover.id) ids.add(l.target);
        if (l.target === hover.id) ids.add(l.source);
      }
    } else {
      const l = layout.links.find((x) => x.key === hover.id);
      if (l) {
        ids.add(l.source);
        ids.add(l.target);
      }
    }
    return ids;
  }, [hover, layout.links]);

  const trackPointer = (event: MouseEvent, title: string, body: string) => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return;
    setTip({ x: event.clientX - rect.left, y: event.clientY - rect.top, title, body });
  };

  const clearHover = () => {
    setHover(null);
    setTip(null);
  };

  const pct = (v: number) => (totalUsers > 0 ? formatPercent((v / totalUsers) * 100) : "0%");

  return (
    <div ref={wrapRef} className="relative" onMouseLeave={clearHover}>
      <svg
        role="img"
        aria-label={ariaLabel}
        viewBox={`0 0 ${VIEW_W} ${layout.height}`}
        className="block h-auto w-full select-none"
        data-testid="flow-diagram"
      >
        <defs>
          {layout.links.map((l, i) => (
            <linearGradient key={l.key} id={`flow-grad-${i}`} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0%" stopColor={l.src.color} stopOpacity={0.5} />
              <stop offset="100%" stopColor={l.tgt.color} stopOpacity={0.62} />
            </linearGradient>
          ))}
          <filter id="flow-soft-glow" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="6" />
          </filter>
        </defs>

        {(["cohort", "segment", "variant"] as const).map((level) => (
          <text
            key={level}
            x={COL_X[level] + (level === "variant" ? CARD_W : 0)}
            y={14}
            textAnchor={level === "variant" ? "end" : "start"}
            className="fill-zinc-500"
            style={{ fontSize: 11, letterSpacing: "0.16em", textTransform: "uppercase" }}
          >
            {COLUMN_TITLES[level]}
          </text>
        ))}

        <g>
          {layout.links.map((l, i) => {
            const active =
              hover === null ||
              (hover.kind === "link" && hover.id === l.key) ||
              (hover.kind === "node" && (hover.id === l.source || hover.id === l.target));
            const muted = muteNormal && !l.anomaly;
            const baseOpacity = muted ? 0.35 : 1;
            const opacity = active ? baseOpacity : 0.1;
            const fill = l.color ?? `url(#flow-grad-${i})`;
            const body = `${formatCount(l.value)} users · ${pct(l.value)} of cohort${
              l.reason ? ` — ${l.reason}` : ""
            }`;
            const title = `${truncateLabel(l.src.label, 28)} → ${truncateLabel(l.tgt.label, 28)}`;
            return (
              <g
                key={l.key}
                data-testid="flow-link"
                data-source={l.source}
                data-target={l.target}
                data-value={l.value}
                data-anomaly={l.anomaly ? "true" : "false"}
                style={{ opacity, transition: "opacity 0.25s ease" }}
                onMouseEnter={(e) => {
                  setHover({ kind: "link", id: l.key });
                  trackPointer(e, title, body);
                }}
                onMouseMove={(e) => trackPointer(e, title, body)}
              >
                {l.anomaly ? (
                  <path d={bandPath(l)} fill={fill} filter="url(#flow-soft-glow)" opacity={0.55} />
                ) : null}
                <path d={bandPath(l)} fill={fill} />
                <path
                  d={centerPath(l)}
                  fill="none"
                  stroke="#ffffff"
                  strokeOpacity={0.55}
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeDasharray="1 16"
                  className="flow-particles"
                  style={{ animationDelay: `${(i % 5) * -0.6}s` }}
                />
              </g>
            );
          })}
        </g>

        <g>
          {layout.nodes.map((n) => {
            const dim = hover !== null && !connectedNodeIds.has(n.id);
            const body = `${formatCount(n.value)} users · ${pct(n.value)} of cohort`;
            return (
              <g
                key={n.id}
                data-testid="flow-node"
                data-node-id={n.id}
                data-node-label={n.label}
                data-color={n.color}
                transform={`translate(${n.x} ${n.y})`}
                style={{ opacity: dim ? 0.28 : 1, transition: "opacity 0.25s ease", cursor: "default" }}
                onMouseEnter={(e) => {
                  setHover({ kind: "node", id: n.id });
                  trackPointer(e, n.label, body);
                }}
                onMouseMove={(e) => trackPointer(e, n.label, body)}
              >
                <rect
                  width={CARD_W}
                  height={n.h}
                  rx={16}
                  fill="rgba(21,26,23,0.92)"
                  stroke={n.flagged ? "#f5a524" : "rgba(255,255,255,0.1)"}
                  strokeWidth={n.flagged ? 1.6 : 1}
                />
                <rect x={0} y={0} width={5} height={n.h} rx={2.5} fill={n.color} />
                <text
                  x={20}
                  y={n.h / 2 - 3}
                  className="fill-zinc-100"
                  style={{ fontSize: 14, fontWeight: 500 }}
                >
                  {truncateLabel(n.label, 21)}
                </text>
                <text
                  x={20}
                  y={n.h / 2 + 15}
                  className="fill-zinc-400"
                  style={{ fontSize: 12, fontFamily: "ui-monospace, monospace" }}
                >
                  {formatCount(n.value)} · {pct(n.value)}
                </text>
                {n.flagged ? (
                  <text
                    x={CARD_W - 14}
                    y={22}
                    textAnchor="end"
                    fill="#f5a524"
                    style={{ fontSize: 13 }}
                  >
                    ▲
                  </text>
                ) : null}
              </g>
            );
          })}
        </g>
      </svg>

      {tip ? (
        <div
          role="presentation"
          className="pointer-events-none absolute z-20 max-w-[16rem] rounded-xl border border-accent/30 bg-canvas/95 px-3 py-2 text-xs shadow-glow"
          style={{ left: Math.min(tip.x + 14, (wrapRef.current?.clientWidth ?? 600) - 180), top: tip.y + 14 }}
        >
          <p className="font-medium text-white">{tip.title}</p>
          <p className="mt-0.5 text-zinc-300">{tip.body}</p>
        </div>
      ) : null}

      <div className="sr-only" data-testid="flow-text-alternative">
        {textAlternative}
      </div>
    </div>
  );
}
