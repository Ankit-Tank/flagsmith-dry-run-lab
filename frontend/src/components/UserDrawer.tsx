import { useCallback, useEffect, useRef, type KeyboardEvent } from "react";
import type { OverlapCell } from "../api/client";
import { formatCellLabel, truncateLabel } from "../utils/formatters";
import { getVariantStyle } from "../utils/variantColors";

export interface UserDrawerProps {
  open: boolean;
  flagA: string;
  flagB: string;
  cell: OverlapCell | null;
  threshold: number;
  returnFocusTo?: HTMLElement | null;
  onClose: () => void;
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

export function UserDrawer({
  open,
  flagA,
  flagB,
  cell,
  threshold,
  returnFocusTo,
  onClose,
}: UserDrawerProps) {
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const restoreFocusAndClose = useCallback(() => {
    const target = returnFocusTo ?? previousFocusRef.current;
    onClose();
    if (target && typeof target.focus === "function") {
      target.focus();
    }
  }, [onClose, returnFocusTo]);

  useEffect(() => {
    if (!open) {
      return;
    }

    previousFocusRef.current =
      returnFocusTo ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);

    closeButtonRef.current?.focus();

    const handleDocumentKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        restoreFocusAndClose();
      }
    };

    document.addEventListener("keydown", handleDocumentKeyDown);
    return () => {
      document.removeEventListener("keydown", handleDocumentKeyDown);
    };
  }, [open, restoreFocusAndClose, returnFocusTo]);

  const handleDrawerKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab" || !drawerRef.current) {
      return;
    }

    const focusable = Array.from(
      drawerRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
    ).filter((el) => el.offsetParent !== null || el === document.activeElement);

    if (focusable.length === 0) {
      event.preventDefault();
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) {
      return;
    }

    if (event.shiftKey) {
      if (document.activeElement === first || !drawerRef.current.contains(document.activeElement)) {
        event.preventDefault();
        last.focus();
      }
    } else if (
      document.activeElement === last ||
      !drawerRef.current.contains(document.activeElement)
    ) {
      event.preventDefault();
      first.focus();
    }
  };

  if (!open || !cell) {
    return null;
  }

  const isDiagonal = flagA === flagB;
  const isAboveThreshold = !isDiagonal && cell.pct > threshold;
  const sampleUsers = cell.sample_users ?? [];

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          restoreFocusAndClose();
        }
      }}
    >
      <div
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="user-drawer-title"
        onKeyDown={handleDrawerKeyDown}
        className="flex h-full w-full max-w-md flex-col border-l border-border bg-surface text-zinc-100 shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3.5">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                  isAboveThreshold
                    ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
                    : "border-indigo-500/40 bg-indigo-500/15 text-indigo-200"
                }`}
              >
                {isDiagonal ? "Own Exposure" : isAboveThreshold ? "▲ Collision Risk" : "Pair Overlap"}
              </span>
              <span className="font-mono text-xs text-zinc-300">
                {formatCellLabel(cell.pct, cell.count)}
              </span>
            </div>

            <h2 id="user-drawer-title" className="text-sm font-semibold text-zinc-100">
              {isDiagonal ? (
                <span title={flagA} className="block truncate font-mono">
                  {truncateLabel(flagA, 36)}
                </span>
              ) : (
                <span className="flex flex-wrap items-center gap-1.5">
                  <code title={flagA} className="max-w-[11rem] truncate font-mono text-indigo-300">
                    {truncateLabel(flagA, 22)}
                  </code>
                  <span aria-hidden="true" className="text-zinc-400">
                    ×
                  </span>
                  <code title={flagB} className="max-w-[11rem] truncate font-mono text-cyan-300">
                    {truncateLabel(flagB, 22)}
                  </code>
                </span>
              )}
            </h2>
          </div>

          <button
            ref={closeButtonRef}
            type="button"
            onClick={restoreFocusAndClose}
            aria-label="Close sample users drawer"
            className="shrink-0 rounded-full border border-border bg-panel px-2.5 py-1 text-xs font-medium text-zinc-200 transition hover:border-zinc-500 hover:text-white"
          >
            Close
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3.5 text-xs">
          <p className="text-zinc-400">
            Showing up to 5 deterministic synthetic users from the simulated cohort{" "}
            {isDiagonal
              ? "exposed to a non-control variant of this flag."
              : "exposed to non-control variants of both flags simultaneously."}
          </p>

          {sampleUsers.length === 0 ? (
            <div className="rounded-md border border-dashed border-border bg-panel/50 p-4 text-center text-zinc-400">
              No colliding synthetic users in this cell (0 users).
            </div>
          ) : (
            <ul className="space-y-3" aria-label="Sample colliding synthetic users">
              {sampleUsers.slice(0, 5).map((user) => {
                const variantA = user.assigned_variants?.[flagA] ?? "control";
                const variantB = user.assigned_variants?.[flagB] ?? "control";
                const styleA = getVariantStyle(variantA);
                const styleB = getVariantStyle(variantB);

                return (
                  <li
                    key={user.identifier}
                    className="space-y-2.5 rounded-md border border-border bg-panel p-3"
                  >
                    <div className="flex items-center justify-between gap-2 border-b border-border/70 pb-2">
                      <code className="font-mono text-xs font-semibold text-zinc-100">
                        {user.identifier}
                      </code>
                      <span className="font-mono text-[11px] text-zinc-400">
                        {user.traits.account_age_days !== undefined &&
                        user.traits.account_age_days !== null
                          ? `${user.traits.account_age_days}d age`
                          : "csv user"}
                      </span>
                    </div>

                    {/* Assigned variants for the selected pair */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          title={flagA}
                          className="max-w-[12rem] truncate font-mono text-[11px] text-zinc-400"
                        >
                          {truncateLabel(flagA, 26)}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 font-mono text-[11px] ${styleA.badgeClass}`}
                        >
                          <span
                            aria-hidden="true"
                            className="h-1.5 w-1.5 rounded-full"
                            style={{ backgroundColor: styleA.dotColor }}
                          />
                          {variantA}
                        </span>
                      </div>
                      {!isDiagonal ? (
                        <div className="flex items-center justify-between gap-2">
                          <span
                            title={flagB}
                            className="max-w-[12rem] truncate font-mono text-[11px] text-zinc-400"
                          >
                            {truncateLabel(flagB, 26)}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 font-mono text-[11px] ${styleB.badgeClass}`}
                          >
                            <span
                              aria-hidden="true"
                              className="h-1.5 w-1.5 rounded-full"
                              style={{ backgroundColor: styleB.dotColor }}
                            />
                            {variantB}
                          </span>
                        </div>
                      ) : null}
                    </div>

                    {/* Traits */}
                    <dl className="grid grid-cols-2 gap-x-3 gap-y-1 rounded border border-border/80 bg-canvas/70 px-2.5 py-2 font-mono text-[11px]">
                      {Object.entries(user.traits)
                        .filter(
                          ([key, val]) =>
                            key !== "account_age_days" && val !== undefined && val !== null,
                        )
                        .map(([key, val]) => (
                          <div key={key}>
                            <dt className="inline text-zinc-400">
                              {key === "app_version" ? "app" : key}:{" "}
                            </dt>
                            <dd className="inline text-zinc-200">{String(val)}</dd>
                          </div>
                        ))}
                    </dl>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
