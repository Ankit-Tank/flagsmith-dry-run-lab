import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { SimulateResponse, SyncResponse } from "../api/client";
import sandboxFixture from "../test/fixtures/sandbox_simulate.json";

import { SankeyFlow } from "./SankeyFlow";

const syncData = sandboxFixture.sync as SyncResponse;
const simData = sandboxFixture.simulate as SimulateResponse;

describe("SankeyFlow", () => {
  it("renders 3-column Sankey from fixture with neutral gray control, anomaly toggle, caption, and table", async () => {
    const user = userEvent.setup();

    render(
      <SankeyFlow
        simulation={simData}
        multivariateFlags={syncData.multivariate_flags ?? []}
      />,
    );

    expect(
      screen.getByRole("img", { name: "Population flow Sankey diagram for checkout_flow" }),
    ).toBeInTheDocument();

    const nodes = screen.getAllByTestId("flow-node");
    expect(nodes.map((n) => n.getAttribute("data-node-label"))).toEqual([
      "Cohort (10000)",
      "enterprise_users",
      "No segment (split)",
      "control",
      "variant_a",
      "variant_b",
    ]);
    // Control node uses neutral gray; variant nodes keep consistent non-gray colors
    expect(nodes[3]?.getAttribute("data-color")).toBe("#7d857a");
    expect(nodes[4]?.getAttribute("data-color")).toBe("#876DFF");
    expect(nodes[5]?.getAttribute("data-color")).toBe("#BAF91A");

    const anomalyLinks = () =>
      screen
        .getAllByTestId("flow-link")
        .filter((l) => l.getAttribute("data-anomaly") === "true").length;
    const highlightedAnomalyLinks = anomalyLinks();
    expect(highlightedAnomalyLinks).toBeGreaterThan(0);

    // Attribution caption & anomaly list
    expect(screen.getByText(/Segment attribution:/i)).toBeInTheDocument();
    expect(screen.getAllByText(/No segment \(split\)/i).length).toBeGreaterThan(0);
    expect(screen.getByLabelText("Sankey anomalies")).toBeInTheDocument();

    // Target vs observed table uses +X.X pp labels
    const table = screen.getByRole("table");
    expect(within(table).getByText("+11.8 pp")).toBeInTheDocument();
    expect(within(table).getByText("-7.8 pp")).toBeInTheDocument();
    expect(within(table).getByText("-4.0 pp")).toBeInTheDocument();

    // Text alternative present
    expect(screen.getByTestId("flow-text-alternative")).toHaveTextContent(
      "Population flow for checkout_flow across 10,000 synthetic users.",
    );

    // Toggling Highlight anomalies updates link colors and hides anomaly callout box
    const toggle = screen.getByRole("switch", { name: /highlight anomalies/i });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(screen.queryByLabelText("Sankey anomalies")).not.toBeInTheDocument();
    expect(anomalyLinks()).toBe(0);

    // Switching flag selector updates chart to pricing_layout
    await user.selectOptions(screen.getByLabelText("Experiment flag"), "pricing_layout");
    expect(
      screen.getByRole("img", { name: "Population flow Sankey diagram for pricing_layout" }),
    ).toBeInTheDocument();
    expect(within(screen.getByRole("table")).getByText("+21.5 pp")).toBeInTheDocument();
  });

  it("explains sampling noise when deviation exceeds 2 pp without an active override and truncates long flag names", () => {
    const longFlagName = "very_long_experiment_flag_name_for_mobile_checkout_funnel_v2";
    const noiseSim: SimulateResponse = {
      snapshot_id: "snap-noise",
      timing_ms: 12.4,
      cohort_summary: { size: 200, seed: 7, profile: "default", source: "synthetic", segment_counts: {} },
      sankey: {
        [longFlagName]: {
          flag: longFlagName,
          total_users: 200,
          nodes: [
            { id: "cohort", label: "Cohort (200)", level: "cohort" },
            { id: "segment:No segment (split)", label: "No segment (split)", level: "segment" },
            { id: "variant:control", label: "control", level: "variant" },
            { id: "variant:variant_a", label: "variant_a", level: "variant" },
          ],
          links: [
            { source: "cohort", target: "segment:No segment (split)", value: 200 },
            { source: "segment:No segment (split)", target: "variant:control", value: 93 },
            { source: "segment:No segment (split)", target: "variant:variant_a", value: 107 },
          ],
          target_weights: { control: 50, variant_a: 50 },
          observed_weights: { control: 46.5, variant_a: 53.5 },
          deviation_pct: { control: -3.5, variant_a: 3.5 },
          anomalies: [
            {
              code: "DEVIATION_SAMPLE_NOISE",
              variant: "variant_a",
              segment: null,
              message: "'variant_a' deviates +3.50 pp from target with no active segment override.",
            },
          ],
        },
      },
      overlap: { flags: [longFlagName], cells: {}, threshold: 15 },
      lint: [],
    };

    render(
      <SankeyFlow
        simulation={noiseSim}
        multivariateFlags={[
          {
            name: longFlagName,
            enabled: true,
            control_weight: 50,
            variations: [{ key: "variant_a", value: "variant_a", weight: 50 }],
            segment_overrides: [],
          },
        ]}
      />,
    );

    expect(screen.getByLabelText("Experiment flag")).toHaveAttribute("title", longFlagName);
    expect(screen.getAllByText(/may be sampling noise at this cohort size/i).length).toBeGreaterThan(
      0,
    );
    expect(screen.getByText("+3.5 pp")).toBeInTheDocument();
  });
});
