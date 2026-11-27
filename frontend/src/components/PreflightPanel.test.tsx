import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { PreflightPanel } from "./PreflightPanel";
import { mergeLintFindings } from "../state/appState";
import type { LintFinding } from "../api/client";

describe("PreflightPanel", () => {
  it("shows All clear state when synced with zero findings", () => {
    render(<PreflightPanel findings={[]} hasSynced />);

    expect(screen.getByText("All clear")).toBeInTheDocument();
    expect(screen.getByText(/All clear — no preflight issues detected/i)).toBeInTheDocument();
  });

  it("groups findings by severity with counts, non-color labels, flag names, and fix hints", async () => {
    const user = userEvent.setup();
    const syncFindings: LintFinding[] = [
      {
        code: "VARIATION_WEIGHTS_EXCEED_100",
        severity: "error",
        flag: "checkout_flow",
        message: "Variation weights sum to 120%.",
        fix_hint: "Reduce variation weights to <= 100%.",
      },
      {
        code: "FEWER_THAN_TWO_OUTCOMES",
        severity: "warn",
        flag: "onboarding_tour",
        message: "Only 1 positive outcome.",
        fix_hint: "Enable at least 2 outcomes.",
      },
    ];
    const simFindings: LintFinding[] = [
      // Duplicate of sync finding to verify de-duplication
      {
        code: "FEWER_THAN_TWO_OUTCOMES",
        severity: "warn",
        flag: "onboarding_tour",
        message: "Only 1 positive outcome.",
        fix_hint: "Enable at least 2 outcomes.",
      },
      {
        code: "SPLIT_DEVIATION_HIGH",
        severity: "info",
        flag: "pricing_layout",
        message: "Observed split deviates by 2.4pp due to segment override.",
        fix_hint: null,
      },
    ];

    const merged = mergeLintFindings(syncFindings, simFindings);
    expect(merged).toHaveLength(3);

    render(<PreflightPanel findings={merged} hasSynced />);

    expect(screen.getByText("3 findings")).toBeInTheDocument();
    expect(screen.getByText("checkout_flow")).toBeInTheDocument();
    expect(screen.getByText("Variation weights sum to 120%.")).toBeInTheDocument();
    expect(screen.getByText("Reduce variation weights to <= 100%.")).toBeInTheDocument();
    expect(screen.getByText("pricing_layout")).toBeInTheDocument();

    // Non-color severity labels appear both in header counts and group sections
    expect(screen.getAllByText("ERROR").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("WARN").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("INFO").length).toBeGreaterThanOrEqual(2);

    // Collapsible toggle hides details
    const toggleBtn = screen.getByRole("button", { name: /Preflight Linter/i });
    expect(toggleBtn).toHaveAttribute("aria-expanded", "true");
    await user.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Variation weights sum to 120%.")).not.toBeInTheDocument();
  });
});
