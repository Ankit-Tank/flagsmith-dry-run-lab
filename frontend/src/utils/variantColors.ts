/**
 * Consistent per-variant color palette shared across SankeyFlow, OverlapHeatmap,
 * and UserDrawer. Control is always neutral gray.
 */

export interface VariantBadgeStyle {
  hex: string;
  badgeClass: string;
  dotColor: string;
}

const CONTROL_STYLE: VariantBadgeStyle = {
  hex: "#71717a",
  badgeClass: "border-zinc-500/40 bg-zinc-500/15 text-zinc-200",
  dotColor: "#71717a",
};

const DISABLED_STYLE: VariantBadgeStyle = {
  hex: "#52525b",
  badgeClass: "border-zinc-600/40 bg-zinc-700/20 text-zinc-400",
  dotColor: "#52525b",
};

const KNOWN_VARIANT_STYLES: Record<string, VariantBadgeStyle> = {
  control: CONTROL_STYLE,
  disabled: DISABLED_STYLE,
  variant_a: {
    hex: "#818cf8",
    badgeClass: "border-indigo-400/40 bg-indigo-500/15 text-indigo-200",
    dotColor: "#818cf8",
  },
  variant_b: {
    hex: "#22d3ee",
    badgeClass: "border-cyan-400/40 bg-cyan-500/15 text-cyan-200",
    dotColor: "#22d3ee",
  },
  variant_c: {
    hex: "#a78bfa",
    badgeClass: "border-violet-400/40 bg-violet-500/15 text-violet-200",
    dotColor: "#a78bfa",
  },
  variant_d: {
    hex: "#34d399",
    badgeClass: "border-emerald-400/40 bg-emerald-500/15 text-emerald-200",
    dotColor: "#34d399",
  },
};

const FALLBACK_PALETTE: readonly VariantBadgeStyle[] = [
  {
    hex: "#818cf8",
    badgeClass: "border-indigo-400/40 bg-indigo-500/15 text-indigo-200",
    dotColor: "#818cf8",
  },
  {
    hex: "#22d3ee",
    badgeClass: "border-cyan-400/40 bg-cyan-500/15 text-cyan-200",
    dotColor: "#22d3ee",
  },
  {
    hex: "#a78bfa",
    badgeClass: "border-violet-400/40 bg-violet-500/15 text-violet-200",
    dotColor: "#a78bfa",
  },
  {
    hex: "#34d399",
    badgeClass: "border-emerald-400/40 bg-emerald-500/15 text-emerald-200",
    dotColor: "#34d399",
  },
  {
    hex: "#f472b6",
    badgeClass: "border-pink-400/40 bg-pink-500/15 text-pink-200",
    dotColor: "#f472b6",
  },
  {
    hex: "#60a5fa",
    badgeClass: "border-sky-400/40 bg-sky-500/15 text-sky-200",
    dotColor: "#60a5fa",
  },
];

function hashKey(key: string): number {
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return hash;
}

export function getVariantStyle(variantKey: string): VariantBadgeStyle {
  const normalized = variantKey.trim().toLowerCase();
  const known = KNOWN_VARIANT_STYLES[normalized];
  if (known) {
    return known;
  }
  const index = hashKey(normalized) % FALLBACK_PALETTE.length;
  return FALLBACK_PALETTE[index] ?? CONTROL_STYLE;
}

export function getVariantColor(variantKey: string): string {
  return getVariantStyle(variantKey).hex;
}
