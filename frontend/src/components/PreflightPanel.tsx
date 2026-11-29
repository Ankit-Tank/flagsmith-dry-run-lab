import { useState } from "react";
import type { LintFinding, LintSeverity } from "../api/client";

export interface PreflightPanelProps {
  findings: readonly LintFinding[];
  hasSynced: boolean;
}

const SEVERITY_ORDER: readonly LintSeverity[] = ["error", "warn", "info"];

const SEVERITY_META: Record<
  LintSeverity,
  { label: string; icon: string; badgeClass: string; borderClass: string }
> = {
  error: {
    label: "ERROR",
    icon: "✕",
    badgeClass: "border-rose-500/40 bg-rose-500/15 text-rose-200",
    borderClass: "border-rose-500/30",
  },
  warn: {
    label: "WARN",
    icon: "▲",
    badgeClass: "border-amber-500/40 bg-amber-500/15 text-amber-200",
    borderClass: "border-amber-500/30",
  },
  info: {
    label: "INFO",
    icon: "i",
    badgeClass: "border-sky-500/40 bg-sky-500/15 text-sky-200",
    borderClass: "border-sky-500/30",
  },
};

export function PreflightPanel({ findings, hasSynced }: PreflightPanelProps) {
  const [expanded, setExpanded] = useState(true);

  const grouped: Record<LintSeverity, LintFinding[]> = {
    error: [],
    warn: [],
    info: [],
  };
  for (const finding of findings) {
    grouped[finding.severity].push(finding);
  }

  const totalCount = findings.length;

  return (
    <section
      aria-label="Preflight Linter"
      className="animate-fade-up"
    >
      <div className="mx-auto max-w-7xl px-3 py-3 sm:px-6">
        <div className="glass-card rounded-2xl">
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls="preflight-panel-body"
            onClick={() => setExpanded((prev) => !prev)}
            className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left text-xs transition hover:bg-white/[0.03]"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span aria-hidden="true" className="font-mono text-zinc-400">
                {expanded ? "▾" : "▸"}
              </span>
              <span className="font-semibold text-zinc-100">Preflight Linter</span>
              {!hasSynced ? (
                <span className="font-mono text-zinc-400">Waiting for sync</span>
              ) : totalCount === 0 ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-200">
                  <span aria-hidden="true">✓</span>
                  All clear
                </span>
              ) : (
                <span className="font-mono text-zinc-400">
                  {totalCount} {totalCount === 1 ? "finding" : "findings"}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {SEVERITY_ORDER.map((sev) => {
                const count = grouped[sev].length;
                const meta = SEVERITY_META[sev];
                return (
                  <span
                    key={sev}
                    className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 font-mono text-[11px] ${
                      count > 0
                        ? meta.badgeClass
                        : "border-border bg-canvas text-zinc-400"
                    }`}
                  >
                    <span aria-hidden="true">{meta.icon}</span>
                    <span>{meta.label}</span>
                    <span>{count}</span>
                  </span>
                );
              })}
            </div>
          </button>

          {expanded ? (
            <div id="preflight-panel-body" className="border-t border-white/5 px-4 py-4 text-xs">
              {!hasSynced ? (
                <p className="text-zinc-400">
                  Sync an environment snapshot to inspect static and simulation-aware flag rules.
                </p>
              ) : totalCount === 0 ? (
                <div className="flex items-center gap-2 text-emerald-200">
                  <span aria-hidden="true" className="font-mono font-bold">
                    ✓
                  </span>
                  <span>All clear — no preflight issues detected.</span>
                </div>
              ) : (
                <div className="space-y-3">
                  {SEVERITY_ORDER.map((sev) => {
                    const items = grouped[sev];
                    if (items.length === 0) {
                      return null;
                    }
                    const meta = SEVERITY_META[sev];
                    return (
                      <div key={sev} className="space-y-1.5">
                        <div className="flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-wide text-zinc-300">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 ${meta.badgeClass}`}
                          >
                            <span aria-hidden="true">{meta.icon}</span>
                            {meta.label}
                          </span>
                          <span>({items.length})</span>
                        </div>
                        <ul className="grid gap-2 md:grid-cols-2">
                          {items.map((finding, idx) => (
                            <li
                              key={`${finding.code}-${finding.flag ?? "env"}-${idx}`}
                              className={`rounded-2xl border border-l-4 bg-white/[0.03] px-3.5 py-3 transition hover:bg-white/[0.06] ${meta.borderClass}`}
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${meta.badgeClass}`}
                                >
                                  <span aria-hidden="true">{meta.icon}</span>
                                  {meta.label}
                                </span>
                                {finding.flag ? (
                                  <code className="rounded bg-canvas px-1.5 py-0.5 font-mono text-indigo-300">
                                    {finding.flag}
                                  </code>
                                ) : (
                                  <code className="rounded bg-canvas px-1.5 py-0.5 font-mono text-zinc-400">
                                    environment
                                  </code>
                                )}
                                <code className="font-mono text-[11px] text-zinc-400">
                                  {finding.code}
                                </code>
                              </div>
                              <p className="mt-1 text-zinc-200">{finding.message}</p>
                              {finding.fix_hint ? (
                                <p className="mt-1 text-zinc-400">
                                  <span className="font-semibold text-zinc-300">Fix: </span>
                                  {finding.fix_hint}
                                </p>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
