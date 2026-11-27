import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const capturedProps: Array<{
  data: unknown;
  layout: Record<string, unknown>;
  config: Record<string, unknown>;
  useResizeHandler?: boolean;
}> = [];

vi.mock("./PlotlyPlot", () => ({
  default: (props: {
    data: unknown;
    layout: Record<string, unknown>;
    config: Record<string, unknown>;
    useResizeHandler?: boolean;
  }) => {
    capturedProps.push(props);
    return <div data-testid="plotly-plot-rendered" />;
  },
}));

import { PlotlyChart } from "./PlotlyChart";

describe("PlotlyChart", () => {
  it("shows loading skeleton, then renders dark-themed responsive Plotly with text alternative", async () => {
    capturedProps.length = 0;

    render(
      <PlotlyChart
        data={[{ type: "bar", x: ["a"], y: [1] }]}
        layout={{ title: { text: "Demo" } }}
        height={320}
        ariaLabel="Demo chart"
        textAlternative={<p>Bar value a equals 1.</p>}
      />,
    );

    expect(screen.getByRole("region", { name: "Demo chart" })).toBeInTheDocument();
    expect(screen.getByTestId("plotly-text-alternative")).toHaveTextContent(
      "Bar value a equals 1.",
    );

    await waitFor(() => {
      expect(screen.getByTestId("plotly-plot-rendered")).toBeInTheDocument();
    });

    const last = capturedProps[capturedProps.length - 1];
    expect(last?.useResizeHandler).toBe(true);
    expect(last?.config.responsive).toBe(true);
    expect(last?.config.displaylogo).toBe(false);
    expect(last?.layout.autosize).toBe(true);
    expect(last?.layout.paper_bgcolor).toBe("transparent");
    expect(last?.layout.plot_bgcolor).toBe("transparent");
    expect(last?.layout.height).toBe(320);
  });
});
