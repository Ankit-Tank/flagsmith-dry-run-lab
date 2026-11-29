import { formatCount, formatPercent, truncateLabel } from "../utils/formatters";
import { getVariantColor, getVariantStyle } from "../utils/variantColors";

type Severity = "Low" | "Moderate" | "High";

const SEVERITY_COLOR: Record<Severity, string> = {
  Low: "#BAF91A",
  Moderate: "#f5a524",
  High: "#f43f5e",
};

const G_CX = 150;
const G_CY = 150;
const G_R = 118;
const ARC_LEN = Math.PI * G_R;

function polar(pct: number, radius: number): [number, number] {
  const theta = Math.PI - (Math.PI * Math.min(100, Math.max(0, pct))) / 100;
  return [G_CX + radius * Math.cos(theta), G_CY - radius * Math.sin(theta)];
}

export interface BlastGaugeProps {
  pct: number;
  severity: Severity;
}

/** Semicircular blast-radius gauge with Low / Moderate / High zones (<10, 10-30, >30). */
export function BlastGauge({ pct, severity }: BlastGaugeProps) {
  const color = SEVERITY_COLOR[severity];
  const clamped = Math.min(100, Math.max(0, pct));
  const [kx, ky] = polar(clamped, G_R);
  const zoneArc = (from: number, to: number) => {
    const [x0, y0] = polar(from, G_R);
    const [x1, y1] = polar(to, G_R);
    return `M${x0},${y0} A${G_R},${G_R} 0 0 1 ${x1},${y1}`;
  };
  return (
    <svg
      viewBox="0 0 300 176"
      role="img"
      aria-label={`Blast radius gauge: ${formatPercent(pct)} of the synthetic population impacted, ${severity} severity`}
      className="h-auto w-full max-w-[320px]"
    >
      <defs>
        <filter id="gauge-glow" x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="5" />
        </filter>
      </defs>
      <path d={zoneArc(0, 10)} fill="none" stroke="#BAF91A" strokeOpacity={0.22} strokeWidth={14} />
      <path d={zoneArc(10, 30)} fill="none" stroke="#f5a524" strokeOpacity={0.22} strokeWidth={14} />
      <path d={zoneArc(30, 100)} fill="none" stroke="#f43f5e" strokeOpacity={0.22} strokeWidth={14} />
      {[10, 30].map((mark) => {
        const [x0, y0] = polar(mark, G_R - 14);
        const [x1, y1] = polar(mark, G_R + 14);
        const [tx, ty] = polar(mark, G_R + 26);
        return (
          <g key={mark}>
            <line x1={x0} y1={y0} x2={x1} y2={y1} stroke="rgba(255,255,255,0.35)" strokeWidth={1.5} />
            <text x={tx} y={ty + 4} textAnchor="middle" className="fill-zinc-500" style={{ fontSize: 10 }}>
              {mark}%
            </text>
          </g>
        );
      })}
      <path
        d={`M${G_CX - G_R},${G_CY} A${G_R},${G_R} 0 0 1 ${G_CX + G_R},${G_CY}`}
        fill="none"
        stroke={color}
        strokeWidth={14}
        strokeLinecap="round"
        strokeDasharray={`${(ARC_LEN * clamped) / 100} ${ARC_LEN}`}
        filter="url(#gauge-glow)"
        opacity={0.55}
        style={{ transition: "stroke-dasharray 0.9s cubic-bezier(0.22,1,0.36,1)" }}
      />
      <path
        d={`M${G_CX - G_R},${G_CY} A${G_R},${G_R} 0 0 1 ${G_CX + G_R},${G_CY}`}
        fill="none"
        stroke={color}
        strokeWidth={14}
        strokeLinecap="round"
        strokeDasharray={`${(ARC_LEN * clamped) / 100} ${ARC_LEN}`}
        style={{ transition: "stroke-dasharray 0.9s cubic-bezier(0.22,1,0.36,1)" }}
      />
      <circle cx={kx} cy={ky} r={7} fill="#101312" stroke={color} strokeWidth={3} />
      <text x={G_CX} y={G_CY - 16} textAnchor="middle" fill="#fff" style={{ fontSize: 38, fontWeight: 500 }}>
        {formatPercent(pct)}
      </text>
      <text x={G_CX} y={G_CY + 8} textAnchor="middle" className="fill-zinc-400" style={{ fontSize: 11 }}>
        of synthetic population
      </text>
    </svg>
  );
}

export interface MigrationBarsProps {
  items: ReadonlyArray<{ flag: string; from: string; to: string; count: number }>;
  otherCount: number;
  otherUsers: number;
}

/** Ranked horizontal "flow ledger": each transition is a gradient bar from source to target variant. */
export function MigrationBars({ items, otherCount, otherUsers }: MigrationBarsProps) {
  const max = Math.max(1, ...items.map((i) => i.count), otherCount > 0 ? otherUsers : 0);
  return (
    <ul aria-label="Variant migration flow" className="space-y-3">
      {items.map((item, idx) => {
        const fromStyle = getVariantStyle(item.from);
        const toStyle = getVariantStyle(item.to);
        const width = Math.max(3, (item.count / max) * 100);
        return (
          <li key={`${item.flag}-${item.from}-${item.to}`}>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="flex min-w-0 flex-wrap items-center gap-1.5 font-mono">
                <span title={item.flag} className="max-w-[9rem] truncate text-zinc-400">
                  {truncateLabel(item.flag, 18)}
                </span>
                <span className={`rounded-full border px-2 py-0.5 text-[11px] ${fromStyle.badgeClass}`}>
                  {item.from}
                </span>
                <span aria-hidden="true" className="text-zinc-500">
                  →
                </span>
                <span className={`rounded-full border px-2 py-0.5 text-[11px] ${toStyle.badgeClass}`}>
                  {item.to}
                </span>
              </span>
              <span className="font-mono text-sm text-white">{formatCount(item.count)}</span>
            </div>
            <div aria-hidden="true" className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-white/5">
              <div
                className="bar-grow h-full rounded-full"
                style={{
                  width: `${width}%`,
                  animationDelay: `${idx * 70}ms`,
                  background: `linear-gradient(90deg, ${getVariantColor(item.from)}, ${getVariantColor(item.to)})`,
                }}
              />
            </div>
          </li>
        );
      })}
      {otherCount > 0 ? (
        <li>
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span className="font-mono">Other ({otherCount} more)</span>
            <span className="font-mono text-zinc-200">{formatCount(otherUsers)}</span>
          </div>
          <div aria-hidden="true" className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-white/5">
            <div
              className="bar-grow h-full rounded-full bg-zinc-500/60"
              style={{ width: `${Math.max(3, (otherUsers / max) * 100)}%` }}
            />
          </div>
        </li>
      ) : null}
    </ul>
  );
}
