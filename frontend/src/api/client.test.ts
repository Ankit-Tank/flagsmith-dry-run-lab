import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, createApiClient, health, resolveApiBaseUrl, simulate, sync } from "./client";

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

describe("api client", () => {
  it("parses the backend error envelope into a typed ApiError", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse(
        {
          error: {
            code: "flagsmith_unauthorized",
            message: "Flagsmith rejected the configured server key.",
            hint: "Check FLAGSMITH_SERVER_KEY in backend/.env or switch to sandbox mode.",
          },
        },
        401,
      ),
    );

    let caught: unknown;
    try {
      await sync("live", { baseUrl: "http://localhost:8005", fetchFn: fetchMock });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ApiError);
    const apiErr = caught as ApiError;
    expect(apiErr.code).toBe("flagsmith_unauthorized");
    expect(apiErr.message).toBe("Flagsmith rejected the configured server key.");
    expect(apiErr.hint).toBe(
      "Check FLAGSMITH_SERVER_KEY in backend/.env or switch to sandbox mode.",
    );
    expect(apiErr.status).toBe(401);
  });

  it("triggers exactly one automatic re-sync when simulate returns 409 snapshot_expired", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse(
          {
            error: {
              code: "snapshot_expired",
              message: "Snapshot 'old-id' expired.",
              hint: "Retry with fresh_snapshot_id or call POST /sync.",
              details: { fresh_snapshot_id: "new-id-123", source: "sandbox" },
            },
          },
          409,
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          snapshot_id: "new-id-123",
          source: "sandbox",
          fetched_at: "2026-11-28T00:00:00Z",
          environment_name: "Sandbox",
          features: [],
          segments: [],
          multivariate_flags: [],
          lint: [],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          snapshot_id: "new-id-123",
          timing_ms: 42.5,
          cohort_summary: { size: 1000, seed: 42, profile: "default", segment_counts: {} },
          sankey: {},
          overlap: { flags: [], cells: {}, threshold: 15 },
          lint: [],
        }),
      );

    const onResync = vi.fn();
    const result = await simulate(
      {
        snapshot_id: "old-id",
        cohort: { size: 1000, seed: 42, profile: "default" },
      },
      {
        baseUrl: "http://localhost:8005",
        fetchFn: fetchMock,
        mode: "sandbox",
        onResync,
      },
    );

    expect(result.snapshot_id).toBe("new-id-123");
    expect(onResync).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("http://localhost:8005/simulate");
    expect(fetchMock.mock.calls[1]?.[0]).toBe("http://localhost:8005/sync");
    expect(fetchMock.mock.calls[2]?.[0]).toBe("http://localhost:8005/simulate");

    const retryBody = JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body)) as {
      snapshot_id: string;
    };
    expect(retryBody.snapshot_id).toBe("new-id-123");
  });

  it("does not re-sync more than once if the retried request also returns snapshot_expired", async () => {
    const expiredBody = {
      error: {
        code: "snapshot_expired",
        message: "Snapshot expired.",
        hint: "Retry sync.",
        details: { fresh_snapshot_id: "fresh-1", source: "sandbox" },
      },
    };
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(expiredBody, 409))
      .mockResolvedValueOnce(
        jsonResponse({
          snapshot_id: "fresh-1",
          source: "sandbox",
          fetched_at: "2026-11-28T00:00:00Z",
          environment_name: "Sandbox",
          features: [],
          segments: [],
          multivariate_flags: [],
          lint: [],
        }),
      )
      .mockResolvedValueOnce(jsonResponse(expiredBody, 409));

    await expect(
      simulate(
        { snapshot_id: "old-id", cohort: { size: 100, seed: 1, profile: "default" } },
        { baseUrl: "http://localhost:8005", fetchFn: fetchMock, mode: "sandbox" },
      ),
    ).rejects.toMatchObject({ code: "snapshot_expired" });

    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("sets waking true after 3s delay and resets when request settles", async () => {
    vi.useFakeTimers();

    const resolvers: Array<(res: Response) => void> = [];
    const fetchMock = vi.fn<typeof fetch>(
      () =>
        new Promise<Response>((resolve) => {
          resolvers.push(resolve);
        }),
    );

    const wakingEvents: boolean[] = [];
    const client = createApiClient({
      baseUrl: "http://localhost:8005",
      fetchFn: fetchMock,
      onWakingChange: (waking) => wakingEvents.push(waking),
    });

    const pending = client.health();

    await vi.advanceTimersByTimeAsync(2999);
    expect(wakingEvents).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    expect(wakingEvents).toEqual([true]);

    resolvers[0]?.(
      jsonResponse({
        status: "ok",
        version: "0.1.0",
        engine_version: "11.1.2",
        default_mode: "sandbox",
        live_available: false,
        max_cohort_size: 25000,
      }),
    );
    await pending;

    expect(wakingEvents).toEqual([true, false]);
  });

  it("aborts requests exceeding the 30s timeout", async () => {
    vi.useFakeTimers();

    const fetchMock = vi.fn<typeof fetch>((_input, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    });

    const promise = health({ baseUrl: "http://localhost:8005", fetchFn: fetchMock });
    const assertion = expect(promise).rejects.toMatchObject({ code: "request_timeout", status: 408 });

    await vi.advanceTimersByTimeAsync(30_000);
    await assertion;
  });

  it("resolves API base URL from runtime window.__APP_CONFIG__ with safe fallback", () => {
    const previous = window.__APP_CONFIG__;
    try {
      window.__APP_CONFIG__ = { API_BASE_URL: "https://sim-api.example.com/" };
      expect(resolveApiBaseUrl()).toBe("https://sim-api.example.com");
      expect(resolveApiBaseUrl("http://override.local:9000/")).toBe("http://override.local:9000");

      window.__APP_CONFIG__ = { API_BASE_URL: "   " };
      expect(resolveApiBaseUrl()).toBe("http://localhost:8005");
    } finally {
      window.__APP_CONFIG__ = previous;
    }
  });
});
