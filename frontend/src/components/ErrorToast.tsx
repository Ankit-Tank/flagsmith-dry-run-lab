import type { ApiError } from "../api/client";

export interface ErrorToastProps {
  error: ApiError | null;
  onDismiss: () => void;
}

export function ErrorToast({ error, onDismiss }: ErrorToastProps) {
  if (!error) {
    return null;
  }

  return (
    <div
      role="alert"
      aria-live="assertive"
      className="fixed bottom-4 right-4 z-50 w-[calc(100vw-2rem)] max-w-md rounded-lg border border-rose-500/50 bg-panel p-4 text-zinc-100 shadow-2xl"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase text-rose-200">
              <span aria-hidden="true">!</span>
              Error
            </span>
            <code className="truncate font-mono text-xs text-rose-300">{error.code}</code>
          </div>
          <p className="text-sm text-zinc-100">{error.message}</p>
          {error.hint ? (
            <p className="rounded border border-border bg-surface px-2.5 py-1.5 text-xs text-zinc-300">
              <span className="font-semibold text-zinc-200">Hint: </span>
              {error.hint}
            </p>
          ) : null}
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss error"
          className="shrink-0 rounded border border-border bg-surface px-2 py-1 text-xs text-zinc-300 transition hover:border-zinc-500 hover:text-white"
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}
