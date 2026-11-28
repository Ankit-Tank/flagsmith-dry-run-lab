import type { ReactNode } from "react";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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
    <div data-testid="mock-plotly-chart" aria-label={ariaLabel}>
      <div data-testid="plotly-text-alternative">{textAlternative}</div>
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

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("App shell", () => {
  it("shows WakeBanner after 3s delay when a request stalls (fake timers)", async () => {
    vi.useFakeTimers();

    const resolvers: Array<(res: Response) => void> = [];
    const fetchMock = vi.fn<typeof fetch>(
      () =>
        new Promise<Response>((resolve) => {
          resolvers.push(resolve);
        }),
    );

    render(<App clientConfig={{ fetchFn: fetchMock }} />);

    expect(screen.queryByText(/Waking up simulation engine/i)).not.toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2999);
    });
    expect(screen.queryByText(/Waking up simulation engine/i)).not.toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(screen.getByText(/Waking up simulation engine \(~30-60s\)\.\.\./i)).toBeInTheDocument();

    await act(async () => {
      resolvers[0]?.(
        jsonResponse({
          status: "ok",
          version: "0.1.0",
          engine_version: "11.1.2",
          default_mode: "sandbox",
          live_available: false,
        }),
      );
    });

    expect(screen.queryByText(/Waking up simulation engine/i)).not.toBeInTheDocument();
  });

  it("keeps WakeBanner visible across a >30s cold-start timeout and recovers on /health poll", async () => {
    vi.useFakeTimers();

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(
        (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(new DOMException("Aborted", "AbortError"));
            });
          }),
      )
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
      .mockResolvedValueOnce(jsonResponse(sandboxFixture.simulate));

    render(<App clientConfig={{ fetchFn: fetchMock }} />);

    // First /health aborts at 30s; WakeBanner should remain visible while polling retries.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(screen.getByText(/Waking up simulation engine \(~30-60s\)\.\.\./i)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    // After the 5s poll delay, /health succeeds, WakeBanner hides, and Sandbox views populate.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(screen.queryByText(/Waking up simulation engine/i)).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("renders backend-unreachable, not-synced, and no-multivariate EmptyState variants", async () => {
    const user = userEvent.setup();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error("connect ECONNREFUSED"))
      .mockResolvedValueOnce(
        jsonResponse({
          status: "ok",
          version: "0.1.0",
          engine_version: "11.1.2",
          default_mode: "sandbox",
          live_available: false,
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          snapshot_id: "snap-empty",
          source: "sandbox",
          fetched_at: "2026-11-28T10:00:00Z",
          environment_name: "Empty Env",
          features: [],
          segments: [],
          multivariate_flags: [],
          lint: [],
        }),
      );

    render(<App clientConfig={{ fetchFn: fetchMock }} autoSyncSandbox={false} />);

    expect(
      await screen.findByTestId("empty-state-backend-unreachable", {}, { timeout: 5000 }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /retry connection/i }));
    const notSynced = await screen.findByTestId("empty-state-not-synced", {}, { timeout: 5000 });
    await user.click(within(notSynced).getByRole("button", { name: /sync from flagsmith/i }));
    expect(
      await screen.findByTestId("empty-state-no-multivariate", {}, { timeout: 5000 }),
    ).toBeInTheDocument();
  });

  it("auto-syncs and auto-simulates in Sandbox mode on first load so views are populated", async () => {
    const user = userEvent.setup();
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
      .mockResolvedValueOnce(jsonResponse(sandboxFixture.simulate));

    render(<App clientConfig={{ fetchFn: fetchMock }} />);

    expect(
      await screen.findByLabelText(
        "Population flow Sankey diagram for checkout_flow",
        {},
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Overlap Exposure" }));
    expect(
      await screen.findByLabelText(
        "Overlap exposure heatmap across multivariate flags",
        {},
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();
    expect(screen.getAllByText("29.4% - 2,937 users").length).toBeGreaterThan(0);
  });

  it("shows not-simulated EmptyState after Live sync before running simulation", async () => {
    const user = userEvent.setup();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({
          status: "ok",
          version: "0.1.0",
          engine_version: "11.1.2",
          default_mode: "live",
          live_available: true,
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          ...sandboxFixture.sync,
          source: "live",
        }),
      );

    render(<App clientConfig={{ fetchFn: fetchMock }} />);

    const notSynced = await screen.findByTestId("empty-state-not-synced", {}, { timeout: 5000 });
    await user.click(within(notSynced).getByRole("button", { name: /sync from flagsmith/i }));
    expect(
      await screen.findByTestId("empty-state-not-simulated", {}, { timeout: 5000 }),
    ).toBeInTheDocument();
  });

  it("supports keyboard navigation across the three tabs with proper ARIA roles", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        status: "ok",
        version: "0.1.0",
        engine_version: "11.1.2",
        default_mode: "sandbox",
        live_available: false,
      }),
    );

    render(<App clientConfig={{ fetchFn: fetchMock }} autoSyncSandbox={false} />);

    const flowTab = await screen.findByRole("tab", { name: "Population Flow" });
    const overlapTab = screen.getByRole("tab", { name: "Overlap Exposure" });
    const whatIfTab = screen.getByRole("tab", { name: "What-If Lab" });

    expect(flowTab).toHaveAttribute("aria-selected", "true");
    expect(overlapTab).toHaveAttribute("aria-selected", "false");

    flowTab.focus();
    await user.keyboard("{ArrowRight}");
    expect(overlapTab).toHaveFocus();
    expect(overlapTab).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("tabpanel", {}, { timeout: 5000 })).toHaveAttribute(
      "aria-labelledby",
      overlapTab.id,
    );

    await user.keyboard("{End}");
    expect(whatIfTab).toHaveFocus();
    expect(whatIfTab).toHaveAttribute("aria-selected", "true");

    await user.keyboard("{ArrowRight}");
    expect(flowTab).toHaveFocus();
    expect(flowTab).toHaveAttribute("aria-selected", "true");

    await user.keyboard("{ArrowLeft}");
    expect(whatIfTab).toHaveFocus();
    expect(whatIfTab).toHaveAttribute("aria-selected", "true");

    await user.keyboard("{Home}");
    expect(flowTab).toHaveFocus();
    expect(flowTab).toHaveAttribute("aria-selected", "true");
  });

  it("offers one-click Sandbox fallback when Live sync fails and supports friendly offline retry", async () => {
    const user = userEvent.setup();
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchMock = vi
      .fn<typeof fetch>()
      // /health reports live_available=true & default_mode=live
      .mockResolvedValueOnce(
        jsonResponse({
          status: "ok",
          version: "0.1.0",
          engine_version: "11.1.2",
          default_mode: "live",
          live_available: true,
        }),
      )
      // Live /sync fails with 502 flagsmith_unreachable
      .mockResolvedValueOnce(
        jsonResponse(
          {
            error: {
              code: "flagsmith_unreachable",
              message: "Unable to connect to the configured Flagsmith server.",
              hint: "Start Flagsmith or switch to sandbox mode.",
            },
          },
          502,
        ),
      )
      // One-click Sandbox fallback triggers /sync (sandbox) + /simulate
      .mockResolvedValueOnce(jsonResponse(sandboxFixture.sync))
      .mockResolvedValueOnce(jsonResponse(sandboxFixture.simulate));

    render(<App clientConfig={{ fetchFn: fetchMock }} />);

    const notSynced = await screen.findByTestId("empty-state-not-synced");
    await user.click(within(notSynced).getByRole("button", { name: /sync from flagsmith/i }));

    const liveFailed = await screen.findByTestId("empty-state-live-sync-failed");
    expect(screen.getByRole("alert")).toHaveTextContent("flagsmith_unreachable");

    // Click one-click Sandbox fallback inside the EmptyState
    await user.click(within(liveFailed).getByRole("button", { name: /use sandbox instead/i }));

    expect(
      await screen.findByLabelText("Population flow Sankey diagram for checkout_flow"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });

  it("renders friendly offline state when browser is offline and retries on click", async () => {
    const user = userEvent.setup();
    const originalOnLine = navigator.onLine;
    Object.defineProperty(navigator, "onLine", {
      value: false,
      configurable: true,
    });

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error("offline"))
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
      .mockResolvedValueOnce(jsonResponse(sandboxFixture.simulate));

    try {
      render(<App clientConfig={{ fetchFn: fetchMock }} />);

      const offlineState = await screen.findByTestId("empty-state-offline");
      Object.defineProperty(navigator, "onLine", {
        value: true,
        configurable: true,
      });
      window.dispatchEvent(new Event("online"));

      await user.click(within(offlineState).getByRole("button", { name: /retry connection/i }));
      expect(
        await screen.findByLabelText("Population flow Sankey diagram for checkout_flow"),
      ).toBeInTheDocument();
    } finally {
      Object.defineProperty(navigator, "onLine", {
        value: originalOnLine,
        configurable: true,
      });
    }
  });
});
