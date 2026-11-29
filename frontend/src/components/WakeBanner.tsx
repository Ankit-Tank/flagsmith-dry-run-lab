export interface WakeBannerProps {
  visible: boolean;
}

/** Cold-start notice: the free-tier backend sleeps and takes ~30-60 s to wake. */
export function WakeBanner({ visible }: WakeBannerProps) {
  if (!visible) {
    return null;
  }

  return (
    <div className="animate-fade-up px-3 pt-4 sm:px-6">
      <div
        role="status"
        aria-live="polite"
        className="glass-card relative mx-auto flex max-w-7xl flex-wrap items-center gap-4 overflow-hidden rounded-2xl border-amber-400/30 px-4 py-3.5 text-amber-100 sm:px-5"
      >
        {/* Pulsing server icon */}
        <span aria-hidden="true" className="relative inline-flex h-11 w-11 shrink-0 items-center justify-center">
          <span className="absolute inset-0 animate-ping rounded-2xl bg-amber-400/25 motion-reduce:animate-none" />
          <span className="relative inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-amber-300/40 bg-amber-400/15 text-amber-200">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="4" width="18" height="6" rx="2" />
              <rect x="3" y="14" width="18" height="6" rx="2" />
              <path d="M7 7h.01M7 17h.01" className="animate-glow-pulse motion-reduce:animate-none" />
            </svg>
          </span>
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center rounded-full border border-amber-400/40 bg-amber-500/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wide text-amber-200">
              Cold Start
            </span>
            <span className="text-sm font-medium text-white">
              Waking up simulation engine (~30-60s)...
            </span>
          </div>
          <p className="mt-1 text-xs text-amber-100/80">
            Checking <code className="font-mono text-amber-100">/health</code> automatically.
          </p>
        </div>

        {/* Indeterminate progress bar */}
        <span
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 h-[3px] overflow-hidden bg-white/5"
        >
          <span className="wake-bar block h-full w-1/3 rounded-full bg-gradient-to-r from-amber-400 via-accent to-highlight" />
        </span>
      </div>
    </div>
  );
}
