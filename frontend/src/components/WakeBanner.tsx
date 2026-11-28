export interface WakeBannerProps {
  visible: boolean;
}

export function WakeBanner({ visible }: WakeBannerProps) {
  if (!visible) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="border-b border-amber-500/40 bg-amber-950/40 px-3 py-2.5 text-amber-100 sm:px-6"
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2.5 text-xs sm:text-sm">
        <span
          aria-hidden="true"
          className="inline-flex h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-amber-300 border-t-transparent motion-reduce:animate-none"
        />
        <span className="inline-flex items-center rounded border border-amber-400/40 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wide text-amber-200">
          Cold Start
        </span>
        <span className="font-medium">Waking up simulation engine (~30-60s)...</span>
        <span className="text-amber-100">
          Checking <code className="font-mono text-amber-100">/health</code> automatically.
        </span>
      </div>
    </div>
  );
}
