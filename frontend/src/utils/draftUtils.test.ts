import { describe, expect, it } from "vitest";
import type { DraftChange, MigrationItem, MultivariateFlagSummary } from "../api/client";
import {
  adjustVariationWeight,
  buildDraftPayload,
  buildMarkdownFilename,
  canUseDemoDraft,
  capMigrations,
  classifyBlastSeverity,
  computeControlRemainder,
  createBaselineFlagDraft,
  createDemoDraftState,
  normalizeVariationWeights,
} from "./draftUtils";

const CHECKOUT_FLAG: MultivariateFlagSummary = {
  name: "checkout_flow",
  enabled: true,
  control_value: "control",
  control_weight: 50,
  variations: [
    { key: "variant_a", value: "variant_a", weight: 25 },
    { key: "variant_b", value: "variant_b", weight: 25 },
  ],
  segment_overrides: ["enterprise_users"],
};

const SINGLE_VAR_FLAG: MultivariateFlagSummary = {
  name: "onboarding_tour",
  enabled: true,
  control_value: "control",
  control_weight: 80,
  variations: [{ key: "variant_a", value: "variant_a", weight: 20 }],
  segment_overrides: ["mobile_ios"],
};

describe("draftUtils", () => {
  it("normalizes variation weights for all zero, under 100, over 100, and single variation", () => {
    // All zero -> control receives 100%
    const zeros = normalizeVariationWeights({ variant_a: 0, variant_b: 0 });
    expect(zeros).toEqual({ variant_a: 0, variant_b: 0 });
    expect(computeControlRemainder(zeros)).toBe(100);

    // Sum <= 100 -> preserved and control gets remainder
    const under = normalizeVariationWeights({ variant_a: 35, variant_b: 25 });
    expect(under).toEqual({ variant_a: 35, variant_b: 25 });
    expect(computeControlRemainder(under)).toBe(40);

    // Sum > 100 -> proportionally scaled to 100 (control = 0)
    const over = normalizeVariationWeights({ variant_a: 80, variant_b: 40 });
    expect(over.variant_a).toBeCloseTo(66.7, 1);
    expect(over.variant_b).toBeCloseTo(33.3, 1);
    expect((over.variant_a ?? 0) + (over.variant_b ?? 0)).toBeLessThanOrEqual(100);
    expect(computeControlRemainder(over)).toBe(0);

    // Single variation <= 100 and > 100
    expect(normalizeVariationWeights({ variant_a: 75 })).toEqual({ variant_a: 75 });
    expect(computeControlRemainder({ variant_a: 75 })).toBe(25);
    expect(normalizeVariationWeights({ variant_a: 150 })).toEqual({ variant_a: 100 });
    expect(computeControlRemainder({ variant_a: 150 })).toBe(0);

    // Negative and non-finite inputs clamped to 0
    expect(normalizeVariationWeights({ variant_a: -10, variant_b: Number.NaN })).toEqual({
      variant_a: 0,
      variant_b: 0,
    });
  });

  it("adjusts individual slider weights while keeping total <= 100", () => {
    const start = { variant_a: 25, variant_b: 25 };

    // Raising variant_a to 80 scales variant_b down to 20
    const raised = adjustVariationWeight(start, "variant_a", 80);
    expect(raised).toEqual({ variant_a: 80, variant_b: 20 });
    expect(computeControlRemainder(raised)).toBe(0);

    // Lowering variant_a to 10 keeps variant_b at 25 with 65% control remainder
    const lowered = adjustVariationWeight(start, "variant_a", 10);
    expect(lowered).toEqual({ variant_a: 10, variant_b: 25 });
    expect(computeControlRemainder(lowered)).toBe(65);

    // Single variation clamped at 100
    expect(adjustVariationWeight({ variant_a: 20 }, "variant_a", 120)).toEqual({ variant_a: 100 });
  });

  it("builds DraftChange payloads matching API schema and omits unchanged flags", () => {
    const flags = [CHECKOUT_FLAG, SINGLE_VAR_FLAG];
    const baseline = {
      checkout_flow: createBaselineFlagDraft(CHECKOUT_FLAG),
      onboarding_tour: createBaselineFlagDraft(SINGLE_VAR_FLAG),
    };
    expect(buildDraftPayload(flags, baseline)).toEqual({});

    const demoDraft = createDemoDraftState(flags);
    const payload: Record<string, DraftChange> = buildDraftPayload(flags, demoDraft);

    expect(payload).toEqual({
      checkout_flow: {
        variation_weights: { variant_a: 10, variant_b: 10 },
        segment_overrides: { enterprise_users: false },
      },
    });
    expect("control" in (payload.checkout_flow?.variation_weights ?? {})).toBe(false);
  });

  it("classifies KPI severity thresholds accurately at 9.9, 10, 30, and 30.1 percent", () => {
    expect(classifyBlastSeverity(9.9)).toBe("Low");
    expect(classifyBlastSeverity(10)).toBe("Moderate");
    expect(classifyBlastSeverity(30)).toBe("Moderate");
    expect(classifyBlastSeverity(30.1)).toBe("High");
  });

  it("caps migration lists to top 12 plus an aggregated other bucket", () => {
    const items: MigrationItem[] = Array.from({ length: 15 }, (_, idx) => ({
      flag: "checkout_flow",
      from: "control",
      to: `variant_${idx + 1}`,
      count: (idx + 1) * 10,
    }));

    const capped = capMigrations(items, 12);
    expect(capped.items).toHaveLength(12);
    expect(capped.items[0]?.count).toBe(150);
    expect(capped.otherCount).toBe(3);
    expect(capped.otherUsers).toBe(10 + 20 + 30);
    expect(capped.totalCount).toBe(15);
  });

  it("detects demo availability and builds sanitized markdown filenames with flag and seed", () => {
    expect(canUseDemoDraft([CHECKOUT_FLAG, SINGLE_VAR_FLAG])).toBe(true);
    expect(canUseDemoDraft([SINGLE_VAR_FLAG])).toBe(false);

    expect(
      buildMarkdownFilename({ checkout_flow: { enabled: false } }, 42),
    ).toBe("dry-run-checkout_flow-seed-42.md");
    expect(
      buildMarkdownFilename(
        { checkout_flow: { enabled: false }, onboarding_tour: { enabled: false } },
        99,
      ),
    ).toBe("dry-run-checkout_flow-plus-1-seed-99.md");
  });
});
