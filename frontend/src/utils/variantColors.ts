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
  hex: "#7d857a",
  badgeClass: "border-zinc-500/40 bg-zinc-500/15 text-zinc-200",
  dotColor: "#7d857a",
};

const DISABLED_STYLE: VariantBadgeStyle = {
  hex: "#4b524a",
  badgeClass: "border-zinc-600/40 bg-zinc-700/20 text-zinc-400",
  dotColor: "#4b524a",
};

const PURPLE: VariantBadgeStyle = {
  hex: "#876DFF",
  badgeClass: "border-violet-400/40 bg-violet-500/15 text-violet-200",
  dotColor: "#876DFF",
};

// `indigo-*` is the lime accent scale (see tailwind.config.ts).
const LIME: VariantBadgeStyle = {
  hex: "#BAF91A",
  badgeClass: "border-indigo-400/40 bg-indigo-500/15 text-indigo-200",
  dotColor: "#BAF91A",
};

const CYAN: VariantBadgeStyle = {
  hex: "#22d3ee",
  badgeClass: "border-cyan-400/40 bg-cyan-500/15 text-cyan-200",
  dotColor: "#22d3ee",
};

const PINK: VariantBadgeStyle = {
  hex: "#f472b6",
  badgeClass: "border-pink-400/40 bg-pink-500/15 text-pink-200",
  dotColor: "#f472b6",
};

const SKY: VariantBadgeStyle = {
  hex: "#60a5fa",
  badgeClass: "border-sky-400/40 bg-sky-500/15 text-sky-200",
  dotColor: "#60a5fa",
};

const KNOWN_VARIANT_STYLES: Record<string, VariantBadgeStyle> = {
  control: CONTROL_STYLE,
  disabled: DISABLED_STYLE,
  variant_a: PURPLE,
  variant_b: LIME,
  variant_c: CYAN,
  variant_d: PINK,
};

const FALLBACK_PALETTE: readonly VariantBadgeStyle[] = [PURPLE, LIME, CYAN, PINK, SKY];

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
