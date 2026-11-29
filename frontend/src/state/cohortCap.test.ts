import { describe, expect, it } from "vitest";
import type { HealthResponse } from "../api/client";
import { clampCohortSize, effectiveMaxCohortSize } from "./appState";

const health = (max: number): HealthResponse => ({
  status: "ok",
  version: "0.1.0",
  engine_version: "x",
  default_mode: "sandbox",
  live_available: false,
  max_cohort_size: max,
});

describe("server-advertised cohort cap", () => {
  it("uses the global max when health is unknown", () => {
    expect(effectiveMaxCohortSize(null)).toBe(25_000);
  });

  it("honours a lower server cap", () => {
    expect(effectiveMaxCohortSize(health(5_000))).toBe(5_000);
    expect(clampCohortSize(25_000, 5_000)).toBe(5_000);
    expect(clampCohortSize(10, 5_000)).toBe(100);
  });

  it("never exceeds the hard 25k ceiling", () => {
    expect(clampCohortSize(99_999, 99_999)).toBe(25_000);
  });
});
