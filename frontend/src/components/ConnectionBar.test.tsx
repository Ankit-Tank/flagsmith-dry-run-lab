import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ConnectionBar } from "./ConnectionBar";
import { AppProvider } from "../state/AppContext";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("ConnectionBar", () => {
  it("disables Live mode with explanatory tooltip when live_available is false", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        status: "ok",
        version: "0.1.0",
        engine_version: "11.1.2",
        default_mode: "sandbox",
        live_available: false,
        max_cohort_size: 25000,
      }),
    );

    render(
      <AppProvider clientConfig={{ fetchFn: fetchMock }}>
        <ConnectionBar />
      </AppProvider>,
    );

    const liveBtn = await screen.findByRole("button", { name: /^live$/i });
    const sandboxBtn = screen.getByRole("button", { name: /^sandbox$/i });

    await waitFor(() => {
      expect(liveBtn).toBeDisabled();
    });
    expect(sandboxBtn).toHaveAttribute("aria-pressed", "true");
    expect(liveBtn).toHaveAttribute("title", expect.stringMatching(/FLAGSMITH_SERVER_KEY/i));
    expect(screen.getByTestId("live-mode-disabled-note")).toHaveTextContent(
      /Live off \(no server key\)/i,
    );
    expect(screen.getByText(/synthetic population/i)).toBeInTheDocument();
    expect(screen.getByText(/never writes to Flagsmith/i)).toBeInTheDocument();
  });

  it("allows switching between Live and Sandbox when live_available is true and clamps cohort size", async () => {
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
          max_cohort_size: 25000,
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          snapshot_id: "snap-abc",
          source: "sandbox",
          fetched_at: "2026-11-28T10:00:00Z",
          environment_name: "Demo Env",
          features: [],
          segments: [],
          multivariate_flags: [
            {
              name: "checkout_flow",
              enabled: true,
              control_weight: 50,
              variations: [],
              segment_overrides: [],
            },
          ],
          lint: [],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          snapshot_id: "snap-abc",
          timing_ms: 99.1,
          cohort_summary: { size: 25000, seed: 42, profile: "default", segment_counts: {} },
          sankey: {},
          overlap: { flags: [], cells: {}, threshold: 15 },
          lint: [],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          snapshot_id: "snap-abc",
          timing_ms: 123.45,
          cohort_summary: { size: 25000, seed: 42, profile: "default", segment_counts: {} },
          sankey: {},
          overlap: { flags: [], cells: {}, threshold: 15 },
          lint: [],
        }),
      );

    render(
      <AppProvider clientConfig={{ fetchFn: fetchMock }} autoSyncSandbox={false}>
        <ConnectionBar />
      </AppProvider>,
    );

    const liveBtn = await screen.findByRole("button", { name: /^live$/i });
    const sandboxBtn = screen.getByRole("button", { name: /^sandbox$/i });

    await waitFor(() => {
      expect(liveBtn).toBeEnabled();
      expect(liveBtn).toHaveAttribute("aria-pressed", "true");
    });

    await user.click(sandboxBtn);
    expect(sandboxBtn).toHaveAttribute("aria-pressed", "true");
    expect(liveBtn).toHaveAttribute("aria-pressed", "false");

    const sizeInput = screen.getByLabelText("Cohort size input") as HTMLInputElement;
    fireEvent.change(sizeInput, { target: { value: "40" } });
    expect(sizeInput.value).toBe("100");

    fireEvent.change(sizeInput, { target: { value: "50000" } });
    expect(sizeInput.value).toBe("25000");

    await user.click(screen.getByRole("button", { name: /sync from flagsmith/i }));
    await screen.findByText("Demo Env");

    await user.click(screen.getByRole("button", { name: /run simulation/i }));
    expect(
      await screen.findByText(/Evaluated 25,000 users in 123\.45 ms, locally/i),
    ).toBeInTheDocument();
  });

  it("uploads CSV cohort, previews first 5 rows, shows active indicator, and resets to synthetic", async () => {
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
          max_cohort_size: 25000,
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          snapshot_id: "snap-abc",
          source: "sandbox",
          fetched_at: "2026-11-28T10:00:00Z",
          environment_name: "Demo Env",
          features: [],
          segments: [],
          multivariate_flags: [
            {
              name: "checkout_flow",
              enabled: true,
              control_weight: 50,
              variations: [],
              segment_overrides: [],
            },
          ],
          lint: [],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          snapshot_id: "snap-abc",
          timing_ms: 40.0,
          cohort_summary: {
            size: 10000,
            seed: 42,
            profile: "default",
            source: "synthetic",
            segment_counts: {},
          },
          sankey: {},
          overlap: { flags: [], cells: {}, threshold: 15 },
          lint: [],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          cohort_id: "csv-123",
          size: 6,
          columns: ["identifier", "plan"],
          inferred_types: { plan: "string" },
          preview_rows: [
            { identifier: "u1", traits: { plan: "enterprise" } },
            { identifier: "u2", traits: { plan: "free" } },
            { identifier: "u3", traits: { plan: "pro" } },
            { identifier: "u4", traits: { plan: "free" } },
            { identifier: "u5", traits: { plan: "enterprise" } },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          snapshot_id: "snap-abc",
          timing_ms: 5.5,
          cohort_summary: {
            size: 6,
            seed: 42,
            profile: "default",
            source: "csv",
            segment_counts: {},
          },
          sankey: {},
          overlap: { flags: [], cells: {}, threshold: 15 },
          lint: [],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          snapshot_id: "snap-abc",
          timing_ms: 41.0,
          cohort_summary: {
            size: 10000,
            seed: 42,
            profile: "default",
            source: "synthetic",
            segment_counts: {},
          },
          sankey: {},
          overlap: { flags: [], cells: {}, threshold: 15 },
          lint: [],
        }),
      );

    render(
      <AppProvider clientConfig={{ fetchFn: fetchMock }}>
        <ConnectionBar />
      </AppProvider>,
    );

    await screen.findByText(/Evaluated 10,000 users/i, {}, { timeout: 5000 });

    const fileInput = screen.getByLabelText(/upload csv cohort/i) as HTMLInputElement;
    const csvFile = new File(["identifier,plan\nu1,enterprise\n"], "users.csv", {
      type: "text/csv",
    });
    await user.upload(fileInput, csvFile);

    expect(await screen.findByTestId("csv-active-indicator")).toHaveTextContent(
      "Using uploaded CSV (6 users)",
    );
    expect(screen.getByRole("table", { name: /uploaded csv cohort preview/i })).toBeInTheDocument();
    expect(screen.getByText(/Evaluated 6 users in 5\.50 ms/i)).toBeInTheDocument();

    // Reset back to synthetic population
    await user.click(screen.getByRole("button", { name: /reset to synthetic/i }));
    await waitFor(() => {
      expect(screen.queryByTestId("csv-active-indicator")).not.toBeInTheDocument();
    });
    expect(await screen.findByText(/Evaluated 10,000 users in 41\.00 ms/i)).toBeInTheDocument();
  });
});
