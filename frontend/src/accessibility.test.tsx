import type { ReactNode } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import sandboxFixture from "./test/fixtures/sandbox_simulate.json";

vi.mock("./components/PlotlyChart", () => ({
  PlotlyChart: ({
    ariaLabel,
    textAlternative,
  }: {
    ariaLabel: string;
    textAlternative: ReactNode;
  }) => (
    <div role="region" aria-label={ariaLabel} data-testid="mock-plotly-chart">
      <div className="sr-only" data-testid="plotly-text-alternative">
        {textAlternative}
      </div>
    </div>
  ),
}));

import { App } from "./App";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function expectNoAxeViolations(container: HTMLElement): Promise<void> {
  const results = await axe.run(container, {
    rules: {
      // jsdom does not compute full layout/canvas pixel colors for contrast evaluation.
      "color-contrast": { enabled: false },
    },
  });
  expect(results.violations).toEqual([]);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("WCAG AA & axe-core accessibility checks", () => {
  it("passes axe-core across Population Flow, Overlap Exposure + UserDrawer, and What-If Lab + ExportModal", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const user = userEvent.setup();
    const diffPayload = {
      snapshot_id: sandboxFixture.sync.snapshot_id,
      impacted_users: 4773,
      impacted_pct: 47.73,
      severity: "High",
      migrations: [
        { flag: "checkout_flow", from: "variant_b", to: "control", count: 2105 },
      ],
      segment_breakdown: [
        {
          segment: "enterprise_users",
          total_users: 1501,
          impacted_users: 1501,
          impacted_pct: 100.0,
          high_shock: true,
        },
      ],
      overlap_before: sandboxFixture.simulate.overlap,
      overlap_after: sandboxFixture.simulate.overlap,
      timing_ms: 90.0,
    };

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({
          status: "ok",
          version: "0.1.0",
          engine_version: "11.1.2",
          default_mode: "sandbox",
          live_available: false,
        }),
      )
      .mockResolvedValueOnce(jsonResponse(sandboxFixture.sync))
      .mockResolvedValueOnce(jsonResponse(sandboxFixture.simulate))
      .mockResolvedValueOnce(jsonResponse(diffPayload))
      .mockResolvedValueOnce(jsonResponse({ markdown: "# Dry-Run Report\n" }));

    const { container } = render(<App clientConfig={{ fetchFn: fetchMock }} />);

    // 1. Population Flow view
    await screen.findByLabelText(
      "Population flow Sankey diagram for checkout_flow",
      {},
      { timeout: 5000 },
    );
    await expectNoAxeViolations(container);

    // 2. Overlap Exposure view + UserDrawer
    await user.click(screen.getByRole("tab", { name: "Overlap Exposure" }));
    await screen.findByLabelText(
      "Overlap exposure heatmap across multivariate flags",
      {},
      { timeout: 5000 },
    );
    const thresholdSlider = screen.getByRole("slider", {
      name: /overlap risk threshold percentage/i,
    });
    expect(thresholdSlider).toHaveAttribute("aria-valuenow", "15");
    await expectNoAxeViolations(container);

    await user.click(screen.getByTestId("heatmap-cell-checkout_flow-pricing_layout"));
    await screen.findByRole("dialog", {}, { timeout: 5000 });
    await expectNoAxeViolations(container);
    await user.keyboard("{Escape}");

    // 3. What-If Lab view + ExportReportModal
    await user.click(screen.getByRole("tab", { name: "What-If Lab" }));
    await screen.findByText(
      "Draft stays in your browser. Nothing is written to Flagsmith.",
      {},
      { timeout: 5000 },
    );
    await user.click(screen.getByRole("button", { name: /try the demo/i }));
    await user.click(screen.getByRole("button", { name: /simulate blast radius/i }));
    await screen.findByTestId("blast-radius-kpi-card", {}, { timeout: 5000 });
    await expectNoAxeViolations(container);

    await user.click(screen.getByRole("button", { name: /export pr report/i }));
    await screen.findByRole("dialog", {}, { timeout: 5000 });
    await expectNoAxeViolations(container);
    await user.keyboard("{Escape}");
  }, 15_000);

  it("passes axe-core on error/offline state with ErrorToast", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new Error("connect ECONNREFUSED"));
    const { container } = render(<App clientConfig={{ fetchFn: fetchMock }} />);

    await screen.findByTestId("empty-state-backend-unreachable", {}, { timeout: 5000 });
    expect(screen.getByRole("alert")).toBeInTheDocument();
    await expectNoAxeViolations(container);
  });
});
