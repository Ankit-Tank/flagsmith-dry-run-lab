export type EmptyStateVariant =
  | "offline"
  | "not-synced"
  | "no-multivariate"
  | "single-multivariate"
  | "backend-unreachable"
  | "live-sync-failed"
  | "not-simulated"
  | "phase-placeholder";

export interface EmptyStateProps {
  variant: EmptyStateVariant;
  title?: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  actionDisabled?: boolean;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
  secondaryActionDisabled?: boolean;
}

const VARIANT_DEFAULTS: Record<
  EmptyStateVariant,
  { badge: string; title: string; description: string }
> = {
  offline: {
    badge: "OFFLINE",
    title: "Your browser appears to be offline",
    description:
      "Network connectivity is unavailable. Reconnect to reach simulator-api, then click Retry connection.",
  },
  "not-synced": {
    badge: "NOT SYNCED",
    title: "Environment not synced yet",
    description:
      "Fetch the read-only Flagsmith Environment Document (or load the offline sandbox fixture) to inspect flags and simulate a synthetic population.",
  },
  "no-multivariate": {
    badge: "NO MULTIVARIATE FLAGS",
    title: "No multivariate flags found",
    description:
      "The synced environment has no multivariate experiments. To create one in Flagsmith, open a feature, add multivariate variation options with percentage allocations totaling 100% or less (control receives the remainder), or switch to Sandbox mode to explore the demo scenario.",
  },
  "single-multivariate": {
    badge: "NEED 2+ EXPERIMENTS",
    title: "Overlap needs at least two multivariate flags",
    description:
      "Only one multivariate experiment is present in this environment. Overlap exposure measures users exposed to non-control variants of two experiments at the same time—inspect this flag in Population Flow, or add a second multivariate flag.",
  },
  "backend-unreachable": {
    badge: "BACKEND UNREACHABLE",
    title: "Simulation API is unreachable",
    description:
      "Could not connect to simulator-api. Confirm the backend is running and reachable, or retry if the hosted service is still waking up.",
  },
  "live-sync-failed": {
    badge: "LIVE SYNC UNAVAILABLE",
    title: "Could not sync from Live Flagsmith",
    description:
      "Live Flagsmith could not be reached or rejected the request. Retry Live sync or switch to the bundled offline Sandbox in one click.",
  },
  "not-simulated": {
    badge: "READY TO SIMULATE",
    title: "Environment synced — ready to simulate",
    description:
      "Configure your synthetic population size and seed above, then click Run simulation to evaluate every user locally.",
  },
  "phase-placeholder": {
    badge: "PREVIEW",
    title: "Visualization coming in next phase",
    description: "Simulation data is loaded and ready for rendering.",
  },
};

export function EmptyState({
  variant,
  title,
  description,
  actionLabel,
  onAction,
  actionDisabled = false,
  secondaryActionLabel,
  onSecondaryAction,
  secondaryActionDisabled = false,
}: EmptyStateProps) {
  const defaults = VARIANT_DEFAULTS[variant];
  const isError =
    variant === "backend-unreachable" || variant === "offline" || variant === "live-sync-failed";

  return (
    <div
      className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/15 bg-white/[0.02] px-4 py-10 text-center sm:px-8"
      data-testid={`empty-state-${variant}`}
    >
      <span
        className={`mb-3 inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wide ${
          isError
            ? "border-rose-500/40 bg-rose-500/10 text-rose-200"
            : "border-indigo-500/30 bg-indigo-500/10 text-indigo-300"
        }`}
      >
        <span aria-hidden="true">{isError ? "!" : "○"}</span>
        {defaults.badge}
      </span>
      <h2 className="text-base font-semibold text-zinc-100">{title ?? defaults.title}</h2>
      <p className="mt-1.5 max-w-xl text-sm text-zinc-400">{description ?? defaults.description}</p>
      {(actionLabel && onAction) || (secondaryActionLabel && onSecondaryAction) ? (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          {actionLabel && onAction ? (
            <button
              type="button"
              onClick={onAction}
              disabled={actionDisabled}
              className="inline-flex items-center gap-2 rounded-full border border-indigo-400/50 bg-indigo-600 px-4 py-2 text-sm font-medium text-ink transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {actionLabel}
            </button>
          ) : null}
          {secondaryActionLabel && onSecondaryAction ? (
            <button
              type="button"
              onClick={onSecondaryAction}
              disabled={secondaryActionDisabled}
              className="inline-flex items-center gap-2 rounded-full border border-border bg-panel px-4 py-2 text-sm font-medium text-zinc-100 transition hover:border-indigo-400/60 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              {secondaryActionLabel}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
