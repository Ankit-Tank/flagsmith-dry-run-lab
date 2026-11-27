export function formatPercent(pct: number): string {
  return `${pct.toFixed(1)}%`;
}

export function formatCount(count: number): string {
  return count.toLocaleString("en-US");
}

export function formatCellLabel(pct: number, count: number): string {
  return `${formatPercent(pct)} - ${formatCount(count)} users`;
}

export function formatPp(pp: number): string {
  const rounded = Math.abs(pp) < 0.05 ? 0 : pp;
  const sign = rounded > 0 ? "+" : "";
  return `${sign}${rounded.toFixed(1)} pp`;
}

export function truncateLabel(label: string, maxLen = 22): string {
  if (label.length <= maxLen) {
    return label;
  }
  if (maxLen <= 1) {
    return label.slice(0, maxLen);
  }
  return `${label.slice(0, maxLen - 1)}…`;
}
