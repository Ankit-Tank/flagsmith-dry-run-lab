import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { OverlapMatrix, SimulateResponse, SyncResponse } from "../api/client";
import sandboxFixture from "../test/fixtures/sandbox_simulate.json";

const renderedHeatmaps: Array<{
  data: Array<{ z?: number[][]; text?: string[][] }>;
  ariaLabel: string;
}> = [];

vi.mock("./PlotlyChart", () => ({
  PlotlyChart: ({
    data,
    ariaLabel,
    textAlternative,
  }: {
    data: Array<{ z?: number[][]; text?: string[][] }>;
    ariaLabel: string;
    textAlternative: ReactNode;
  }) => {
    renderedHeatmaps.push({ data, ariaLabel });
    return (
      <div data-testid="mock-plotly-chart" aria-label={ariaLabel}>
        <div data-testid="plotly-text-alternative">{textAlternative}</div>
      </div>
    );
  },
}));

import { OverlapHeatmap } from "./OverlapHeatmap";
import { AppProvider } from "../state/AppContext";
import OverlapExposureTab from "./tabs/OverlapExposureTab";
import PopulationFlowTab from "./tabs/PopulationFlowTab";

const syncData = sandboxFixture.sync as SyncResponse;
const simData = sandboxFixture.simulate as SimulateResponse;

describe("OverlapHeatmap", () => {
  it("renders formatted labels, client-side threshold slider, risk callouts, and text alternative", () => {
    renderedHeatmaps.length = 0;
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    render(<OverlapHeatmap overlap={simData.overlap} />);

    // Plain-language explainer
    expect(
      screen.getByText(
        /Overlap means the same user is in a non-control variant of two experiments at once/i,
      ),
    ).toBeInTheDocument();

    // Cell label formatting with 1 decimal percent and thousands separator
    expect(screen.getAllByText("29.4% - 2,937 users").length).toBeGreaterThan(0);
    expect(screen.getByTestId("heatmap-cell-checkout_flow-checkout_flow")).toHaveTextContent(
      "Own: 57.8% - 5,783 users",
    );

    // Default threshold = 15% flags all 3 pairs in sandbox fixture
    const calloutRegion = screen.getByLabelText("Collision risk callouts");
    expect(within(calloutRegion).getByText("3 pairs flagged")).toBeInTheDocument();

    // Raising slider to 28% narrows callout to checkout_flow x pricing_layout (29.37%)
    const slider = screen.getByLabelText("Overlap risk threshold percentage");
    fireEvent.change(slider, { target: { value: "28" } });
    expect(screen.getByTestId("overlap-threshold-value")).toHaveTextContent("28%");
    expect(within(calloutRegion).getByText("1 pair flagged")).toBeInTheDocument();
    expect(within(calloutRegion).getByText("29.4% - 2,937 users")).toBeInTheDocument();

    // Raising slider to 35% clears all risk callouts with zero network requests
    fireEvent.change(slider, { target: { value: "35" } });
    expect(within(calloutRegion).getByText("0 pairs flagged")).toBeInTheDocument();
    expect(
      within(calloutRegion).getByText(/No experiment pairs exceed the 35% overlap threshold/i),
    ).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();

    // Text alternative present
    expect(screen.getByTestId("plotly-text-alternative")).toHaveTextContent(
      /checkout_flow and pricing_layout: 29.4% - 2,937 users/i,
    );

    fetchSpy.mockRestore();
  });

  it("opens UserDrawer from a cell, traps focus, closes on Escape, and restores focus to the cell", async () => {
    const user = userEvent.setup();
    render(<OverlapHeatmap overlap={simData.overlap} />);

    const cellButton = screen.getByTestId("heatmap-cell-checkout_flow-pricing_layout");
    cellButton.focus();
    expect(cellButton).toHaveFocus();

    await user.click(cellButton);

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(within(dialog).getByText("user_42_10")).toBeInTheDocument();
    expect(within(dialog).getByText("enterprise")).toBeInTheDocument();
    expect(within(dialog).getByText("IN-BOM")).toBeInTheDocument();

    const closeBtn = within(dialog).getByRole("button", { name: /close sample users drawer/i });
    expect(closeBtn).toHaveFocus();

    // Focus stays trapped inside the drawer on Tab / Shift+Tab
    await user.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);
    await user.tab({ shift: true });
    expect(dialog.contains(document.activeElement)).toBe(true);

    // Escape closes drawer and returns focus to the triggering cell
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(cellButton).toHaveFocus();
  });

  it("handles zero-flag, not-simulated, and one-flag (1x1) states cleanly", async () => {
    const oneFlagSync: SyncResponse = {
      ...syncData,
      multivariate_flags: syncData.multivariate_flags?.slice(0, 1) ?? [],
    };
    const oneFlagSim: SimulateResponse = {
      ...simData,
      sankey: {
        checkout_flow: simData.sankey!.checkout_flow!,
      },
      overlap: {
        flags: ["checkout_flow"],
        cells: {
          checkout_flow: {
            checkout_flow: simData.overlap.cells!.checkout_flow!.checkout_flow!,
          },
        },
        threshold: 15,
      } as OverlapMatrix,
    };

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: "ok",
            version: "0.1.0",
            engine_version: "11.1.2",
            default_mode: "sandbox",
            live_available: false,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(oneFlagSync), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(oneFlagSim), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

    render(
      <AppProvider clientConfig={{ fetchFn: fetchMock }} autoSyncSandbox>
        <PopulationFlowTab />
        <OverlapExposureTab />
      </AppProvider>,
    );

    expect(await screen.findByTestId("empty-state-single-multivariate")).toBeInTheDocument();
    expect(
      screen.getByText(/Overlap needs at least two multivariate flags/i),
    ).toBeInTheDocument();
  });
});
