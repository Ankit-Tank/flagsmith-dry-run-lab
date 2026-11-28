import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";

export interface ExportReportModalProps {
  open: boolean;
  markdown: string;
  filename: string;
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

function fallbackCopyText(text: string): boolean {
  if (typeof document === "undefined" || typeof document.execCommand !== "function") {
    return false;
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  textarea.style.left = "-9999px";
  document.body.appendChild(textarea);
  textarea.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  } finally {
    document.body.removeChild(textarea);
  }
  return copied;
}

export function ExportReportModal({
  open,
  markdown,
  filename,
  returnFocusTo,
  onClose,
}: ExportReportModalProps) {
  const modalRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "fallback-error">("idle");

  const restoreFocusAndClose = useCallback(() => {
    const target = returnFocusTo ?? previousFocusRef.current;
    onClose();
    if (target && typeof target.focus === "function") {
      target.focus();
    }
  }, [onClose, returnFocusTo]);

  useEffect(() => {
    if (!open) {
      setCopyState("idle");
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

  const handleModalKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab" || !modalRef.current) {
      return;
    }

    const focusable = Array.from(
      modalRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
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
      if (document.activeElement === first || !modalRef.current.contains(document.activeElement)) {
        event.preventDefault();
        last.focus();
      }
    } else if (
      document.activeElement === last ||
      !modalRef.current.contains(document.activeElement)
    ) {
      event.preventDefault();
      first.focus();
    }
  };

  const handleCopy = async () => {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(markdown);
        setCopyState("copied");
        return;
      }
    } catch {
      // Fall through to execCommand fallback
    }

    const copied = fallbackCopyText(markdown);
    setCopyState(copied ? "copied" : "fallback-error");
  };

  const handleDownload = () => {
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  };

  if (!open) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 backdrop-blur-[1px] sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          restoreFocusAndClose();
        }
      }}
    >
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-report-modal-title"
        onKeyDown={handleModalKeyDown}
        className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-lg border border-border bg-surface text-zinc-100 shadow-2xl"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3">
          <div className="min-w-0 space-y-0.5">
            <h2 id="export-report-modal-title" className="text-sm font-semibold text-zinc-100">
              PR Markdown Impact Report
            </h2>
            <p className="truncate font-mono text-xs text-zinc-400" title={filename}>
              {filename}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                void handleCopy();
              }}
              className="rounded border border-indigo-400/50 bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-500"
            >
              {copyState === "copied" ? "Copied!" : "Copy Markdown"}
            </button>
            <button
              type="button"
              onClick={handleDownload}
              className="rounded border border-border bg-panel px-3 py-1.5 text-xs font-medium text-zinc-100 transition hover:border-indigo-400/60"
            >
              Download .md
            </button>
            <button
              ref={closeButtonRef}
              type="button"
              onClick={restoreFocusAndClose}
              aria-label="Close export modal"
              className="rounded border border-border bg-canvas px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-zinc-500 hover:text-white"
            >
              Close
            </button>
          </div>
        </div>

        {copyState === "fallback-error" ? (
          <div
            role="status"
            className="border-b border-amber-500/30 bg-amber-950/30 px-4 py-2 text-xs text-amber-200"
          >
            Automatic clipboard access is unavailable in this browser. Select and copy the Markdown
            text below manually, or use Download .md.
          </div>
        ) : null}

        <div className="flex-1 overflow-auto p-4">
          <pre
            data-testid="export-markdown-text"
            className="whitespace-pre-wrap break-words rounded-md border border-border bg-canvas p-3 font-mono text-xs leading-relaxed text-zinc-200"
          >
            {markdown}
          </pre>
        </div>
      </div>
    </div>
  );
}
