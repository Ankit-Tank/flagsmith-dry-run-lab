import type { ReactNode } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DiffResult, SyncResponse } from "../api/client";
import sandboxFixture from "../test/fixtures/sandbox_simulate.json";

vi.mock("./PlotlyChart", () => ({
  PlotlyChart: ({
    ariaLabel,
    textAlternative,
  }: {
    ariaLabel: string;
    textAlternative: ReactNode;
  }) => (
    <div data-testid="mock-plotly-chart" aria-label={ariaLabel}>
      <div data-testid="plotly-text-alternative">{textAlternative}</div>
    </div>
  ),
}));

import { AppProvider } from "../state/AppContext";
import WhatIfLabTab from "./tabs/WhatIfLabTab";

const sandboxSync = sandboxFixture.sync as SyncResponse;
const sandboxOverlap = sandboxFixture.simulate.overlap;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function buildDiffResult(overrides: Partial<DiffResult> = {}): DiffResult {
  return {
    snapshot_id: sandboxSync.snapshot_id,
    impacted_users: 2840,
    impacted_pct: 28.4,
    severity: "Moderate",
    migrations: [
      { flag: "checkout_flow", from: "variant_a", to: "control", count: 1620 },
      { flag: "checkout_flow", from: "variant_b", to: "control", count: 1220 },
    ],
    segment_breakdown: [
      {
        segment: "enterprise_users",
        total_users: 1501,
        impacted_users: 1501,
        impacted_pct: 100.0,
        high_shock: true,
      },
      {
        segment: "india_tier1",
        total_users: 2576,
        impacted_users: 310,
        impacted_pct: 12.0,
        high_shock: false,
      },
    ],
    overlap_before: sandboxOverlap,
    overlap_after: {
      ...sandboxOverlap,
      cells: {
        ...sandboxOverlap.cells,
        checkout_flow: {
          ...sandboxOverlap.cells.checkout_flow,
          pricing_layout: {
            pct: 11.2,
            count: 1120,
            risk: false,
            sample_users: [],
          },
        },
      },
    },
    timing_ms: 48.75,
    ...overrides,
  };
}

function makeSandboxFetchMock(extraResponses: Array<Response | (() => Promise<Response>)> = []) {
  const queue: Array<Response | (() => Promise<Response>)> = [
    jsonResponse({
      status: "ok",
      version: "0.1.0",
      engine_version: "11.1.2",
      default_mode: "sandbox",
      live_available: false,
    }),
    jsonResponse(sandboxSync),
    jsonResponse(sandboxFixture.simulate),
    ...extraResponses,
  ];

  return vi.fn<typeof fetch>(() => {
    const next = queue.shift();
    if (!next) {
      return Promise.reject(new Error("Unexpected fetch call in test"));
    }
    return typeof next === "function" ? next() : Promise.resolve(next);
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("WhatIfLab", () => {
  it("shows permanent read-only badge, accessible sliders, disabled Simulate when unchanged, and Try the demo flow", async () => {
    const user = userEvent.setup();
    const diffRes = buildDiffResult();
    const fetchMock = makeSandboxFetchMock([jsonResponse(diffRes)]);

    render(
      <AppProvider clientConfig={{ fetchFn: fetchMock }}>
        <WhatIfLabTab />
      </AppProvider>,
    );

    expect(
      await screen.findByText("Draft stays in your browser. Nothing is written to Flagsmith."),
    ).toBeInTheDocument();

    // Simulate disabled when unchanged
    const simulateBtn = screen.getByRole("button", { name: /simulate blast radius/i });
    expect(simulateBtn).toBeDisabled();
    expect(screen.getByText("No changes to simulate")).toBeInTheDocument();

    // Sliders expose role="slider", label, and aria-valuenow
    const variantASlider = screen.getByRole("slider", { name: /variant_a weight percentage/i });
    expect(variantASlider).toHaveAttribute("aria-valuenow", "25");
    expect(screen.getByTestId("control-remainder-display")).toHaveTextContent("control: 50.0%");

    // Try the demo applies 80/20 on checkout_flow and disables enterprise_users override
    const demoBtn = screen.getByRole("button", { name: /try the demo/i });
    await user.click(demoBtn);

    expect(variantASlider).toHaveAttribute("aria-valuenow", "10");
    expect(screen.getByRole("slider", { name: /variant_b weight percentage/i })).toHaveAttribute(
      "aria-valuenow",
      "10",
    );
    expect(screen.getByTestId("control-remainder-display")).toHaveTextContent("control: 80.0%");
    const overrideSwitch = screen.getByRole("switch", {
      name: /disable this override in the draft: enterprise_users/i,
    });
    expect(overrideSwitch).toHaveAttribute("aria-checked", "false");
    expect(simulateBtn).toBeEnabled();

    // Rapid clicks debounce to a single /diff request
    await user.click(simulateBtn);
    await user.click(simulateBtn);

    expect(await screen.findByTestId("blast-radius-kpi-card")).toBeInTheDocument();
    const diffCalls = fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/diff"));
    expect(diffCalls).toHaveLength(1);
    const diffBody = JSON.parse(String(diffCalls[0]?.[1]?.body)) as {
      snapshot_id: string;
      draft: Record<string, unknown>;
    };
    expect(diffBody.snapshot_id).toBe(sandboxSync.snapshot_id);
    expect(diffBody.draft).toEqual({
      checkout_flow: {
        variation_weights: { variant_a: 10, variant_b: 10 },
        segment_overrides: { enterprise_users: false },
      },
    });

    // Verify KPI, Segment High shock, Overlap before/after, and timing_ms
    expect(screen.getByTestId("blast-severity-badge")).toHaveTextContent("Moderate (10-30%)");
    expect(screen.getByText(/Evaluated in 48\.75 ms/i)).toBeInTheDocument();
    expect(screen.getByText("High shock")).toBeInTheDocument();
    expect(screen.getByText("Risk resolved")).toBeInTheDocument();
    expect(within(screen.getByLabelText("Variant migrations table")).getByText("1,620")).toBeInTheDocument();
  });

  it("hides Try the demo when checkout_flow or enterprise_users override is absent", async () => {
    const customSync: SyncResponse = {
      ...sandboxSync,
      multivariate_flags: [
        {
          name: "other_experiment",
          enabled: true,
          control_value: "control",
          control_weight: 60,
          variations: [{ key: "variant_x", value: "variant_x", weight: 40 }],
          segment_overrides: [],
        },
      ],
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
      .mockResolvedValueOnce(jsonResponse(customSync))
      .mockResolvedValueOnce(jsonResponse(sandboxFixture.simulate));

    render(
      <AppProvider clientConfig={{ fetchFn: fetchMock }}>
        <WhatIfLabTab />
      </AppProvider>,
    );

    expect(
      await screen.findByText("Draft stays in your browser. Nothing is written to Flagsmith."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /try the demo/i })).not.toBeInTheDocument();
  });

  it("renders severity badges accurately at 9.9%, 10%, 30%, and 30.1%", async () => {
    const user = userEvent.setup();
    const cases: Array<{ pct: number; expected: string }> = [
      { pct: 9.9, expected: "Low (<10%)" },
      { pct: 10.0, expected: "Moderate (10-30%)" },
      { pct: 30.0, expected: "Moderate (10-30%)" },
      { pct: 30.1, expected: "High (>30%)" },
    ];

    const fetchMock = makeSandboxFetchMock(
      cases.map((c) => jsonResponse(buildDiffResult({ impacted_pct: c.pct, impacted_users: Math.round(c.pct * 100) }))),
    );

    render(
      <AppProvider clientConfig={{ fetchFn: fetchMock }}>
        <WhatIfLabTab />
      </AppProvider>,
    );

    await user.click(await screen.findByRole("button", { name: /try the demo/i }));
    const simulateBtn = screen.getByRole("button", { name: /simulate blast radius/i });

    for (const c of cases) {
      // Wait for debounce window between sequential diff submissions
      await new Promise((resolve) => setTimeout(resolve, 270));
      await user.click(simulateBtn);
      await waitFor(() => {
        expect(screen.getByTestId("blast-severity-badge")).toHaveTextContent(c.expected);
      });
    }
  });

  it("caps >12 migrations to top 12 plus Other and handles zero impacted users", async () => {
    const user = userEvent.setup();
    const manyMigrations = Array.from({ length: 14 }, (_, idx) => ({
      flag: "checkout_flow",
      from: "control",
      to: `variant_${idx + 1}`,
      count: (idx + 1) * 100,
    }));

    const fetchMock = makeSandboxFetchMock([
      jsonResponse(
        buildDiffResult({
          impacted_users: 0,
          impacted_pct: 0,
          severity: "Low",
          migrations: [],
        }),
      ),
      jsonResponse(buildDiffResult({ migrations: manyMigrations })),
    ]);

    render(
      <AppProvider clientConfig={{ fetchFn: fetchMock }}>
        <WhatIfLabTab />
      </AppProvider>,
    );

    await user.click(await screen.findByRole("button", { name: /try the demo/i }));
    const simulateBtn = screen.getByRole("button", { name: /simulate blast radius/i });

    await user.click(simulateBtn);
    expect(
      await screen.findByText(/0 synthetic users changed variant assignment under this draft\./i),
    ).toBeInTheDocument();

    await new Promise((resolve) => setTimeout(resolve, 270));
    await user.click(simulateBtn);
    expect(await screen.findByText("Showing top 12 of 14 transitions")).toBeInTheDocument();
    const migTable = screen.getByRole("table", { name: /variant migrations table/i });
    expect(within(migTable).getByText("2 additional transitions")).toBeInTheDocument();
    const otherRow = within(migTable).getByText("Other").closest("tr");
    expect(otherRow).not.toBeNull();
    expect(within(otherRow as HTMLElement).getByText("300")).toBeInTheDocument();
  });

  it("opens export modal with plain-text Markdown, supports Copy (and fallback) and Download .md", async () => {
    const user = userEvent.setup();
    const rawMarkdown = "# Report\n\n**Bold stays literal** <script>alert(1)</script>";
    const fetchMock = makeSandboxFetchMock([jsonResponse({ markdown: rawMarkdown })]);

    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: writeTextMock },
      configurable: true,
    });

    const createObjectUrlMock = vi.fn(() => "blob:mock-url");
    const revokeObjectUrlMock = vi.fn();
    Object.defineProperty(URL, "createObjectURL", {
      value: createObjectUrlMock,
      configurable: true,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      value: revokeObjectUrlMock,
      configurable: true,
    });

    const anchorClicks: string[] = [];
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tagName: string) => {
      const el = origCreateElement(tagName);
      if (tagName.toLowerCase() === "a") {
        vi.spyOn(el as HTMLAnchorElement, "click").mockImplementation(() => {
          anchorClicks.push((el as HTMLAnchorElement).download);
        });
      }
      return el;
    });

    render(
      <AppProvider clientConfig={{ fetchFn: fetchMock }}>
        <WhatIfLabTab />
      </AppProvider>,
    );

    await user.click(await screen.findByRole("button", { name: /try the demo/i }));
    await user.click(screen.getByRole("button", { name: /export pr report/i }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("dry-run-checkout_flow-seed-42.md")).toBeInTheDocument();

    const pre = within(dialog).getByTestId("export-markdown-text");
    expect(pre.textContent).toBe(rawMarkdown);
    expect(pre.querySelector("script")).toBeNull();
    expect(pre.querySelector("strong")).toBeNull();

    // Copy uses navigator.clipboard.writeText
    await user.click(within(dialog).getByRole("button", { name: /copy markdown/i }));
    expect(writeTextMock).toHaveBeenCalledWith(rawMarkdown);
    expect(await within(dialog).findByRole("button", { name: /copied!/i })).toBeInTheDocument();

    // Download uses filename containing flag name & seed
    await user.click(within(dialog).getByRole("button", { name: /download \.md/i }));
    expect(createObjectUrlMock).toHaveBeenCalledTimes(1);
    expect(anchorClicks).toEqual(["dry-run-checkout_flow-seed-42.md"]);
    expect(revokeObjectUrlMock).toHaveBeenCalledWith("blob:mock-url");

    // Fallback when clipboard rejects and execCommand is unavailable
    writeTextMock.mockRejectedValueOnce(new Error("Clipboard denied"));
    await user.click(within(dialog).getByRole("button", { name: /copied!/i }));
    expect(
      await within(dialog).findByText(/automatic clipboard access is unavailable/i),
    ).toBeInTheDocument();
  });

  it("handles 409 snapshot_expired auto-resync, backend validation hints, and disappeared flag notice", async () => {
    const user = userEvent.setup();
    const expiredSnapshotBody = {
      error: {
        code: "snapshot_expired",
        message: "Snapshot expired.",
        hint: "Retry sync.",
        details: { fresh_snapshot_id: "fresh-snap-2", source: "sandbox" },
      },
    };

    const fetchMock = makeSandboxFetchMock([
      // 1st /diff -> 409 snapshot_expired
      jsonResponse(expiredSnapshotBody, 409),
      // auto /sync returns refreshed snapshot
      jsonResponse({ ...sandboxSync, snapshot_id: "fresh-snap-2" }),
      // retried /diff succeeds
      jsonResponse(buildDiffResult({ snapshot_id: "fresh-snap-2" })),
      // 2nd /diff -> 422 validation error with hint
      jsonResponse(
        {
          error: {
            code: "unknown_variation_key",
            message: "Unknown variation key in draft.",
            hint: "Use valid variation keys from /sync.",
          },
        },
        422,
      ),
    ]);

    render(
      <AppProvider clientConfig={{ fetchFn: fetchMock }}>
        <WhatIfLabTab />
      </AppProvider>,
    );

    await user.click(await screen.findByRole("button", { name: /try the demo/i }));
    const simulateBtn = screen.getByRole("button", { name: /simulate blast radius/i });

    // Auto-resync succeeds on 409
    await user.click(simulateBtn);
    expect(await screen.findByTestId("blast-radius-kpi-card")).toBeInTheDocument();

    // Validation error surfaces hint inline
    await new Promise((resolve) => setTimeout(resolve, 270));
    await user.click(simulateBtn);
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("unknown_variation_key")).toBeInTheDocument();
    expect(within(alert).getByText(/Use valid variation keys from \/sync\./i)).toBeInTheDocument();

    // Also test direct weight slider fireEvent change works smoothly
    const slider = screen.getByRole("slider", { name: /variant_a weight percentage/i });
    fireEvent.change(slider, { target: { value: "30" } });
    expect(slider).toHaveAttribute("aria-valuenow", "30");
  });

  it("clears draft edits with a notice when a referenced flag disappears after re-sync", async () => {
    const user = userEvent.setup();
    const resyncedWithoutCheckout: SyncResponse = {
      ...sandboxSync,
      snapshot_id: "snap-no-checkout",
      multivariate_flags: sandboxSync.multivariate_flags?.filter(
        (flag) => flag.name !== "checkout_flow",
      ),
    };

    const fetchMock = makeSandboxFetchMock([
      // Trigger 409 on /diff whose auto-resync returns snapshot without checkout_flow
      jsonResponse(
        {
          error: {
            code: "snapshot_expired",
            message: "Snapshot expired.",
            hint: "Retry sync.",
            details: { fresh_snapshot_id: "snap-no-checkout", source: "sandbox" },
          },
        },
        409,
      ),
      jsonResponse(resyncedWithoutCheckout),
      jsonResponse(buildDiffResult({ snapshot_id: "snap-no-checkout" })),
    ]);

    render(
      <AppProvider clientConfig={{ fetchFn: fetchMock }}>
        <WhatIfLabTab />
      </AppProvider>,
    );

    await user.click(await screen.findByRole("button", { name: /try the demo/i }));
    await user.click(screen.getByRole("button", { name: /simulate blast radius/i }));

    expect(
      await screen.findByText(
        /Cleared draft edits for 'checkout_flow' because it is no longer present in the synced snapshot\./i,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("No changes to simulate")).toBeInTheDocument();
  });
});
