import type {
  DiffResult,
  DraftChange,
  MigrationItem,
  MultivariateFlagSummary,
  OverlapMatrix,
} from "../api/client";

export interface FlagDraftState {
  enabled: boolean;
  variationWeights: Record<string, number>;
  segmentOverrides: Record<string, boolean>;
}

export interface CappedMigrationsResult {
  items: MigrationItem[];
  otherCount: number;
  otherUsers: number;
  totalCount: number;
}

export interface OverlapPairDelta {
  flagA: string;
  flagB: string;
  beforePct: number;
  beforeCount: number;
  beforeRisk: boolean;
  afterPct: number;
  afterCount: number;
  afterRisk: boolean;
  deltaPct: number;
  deltaCount: number;
  changed: boolean;
}

const WEIGHT_EPSILON = 0.05;

export function roundWeight(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.round(value * 10) / 10;
}

function clampSingleWeight(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.min(100, roundWeight(value));
}

/**
 * Normalize multivariate variation weights so their sum never exceeds 100.
 * Per Flagsmith semantics, `control` receives `max(0, 100 - sum(variationWeights))`.
 */
export function normalizeVariationWeights(
  weights: Readonly<Record<string, number>>,
): Record<string, number> {
  const keys = Object.keys(weights);
  if (keys.length === 0) {
    return {};
  }

  const sanitized: Record<string, number> = {};
  let total = 0;
  for (const key of keys) {
    const raw = weights[key] ?? 0;
    const clean = Number.isFinite(raw) && raw > 0 ? raw : 0;
    sanitized[key] = clean;
    total += clean;
  }

  if (total === 0) {
    const zeros: Record<string, number> = {};
    for (const key of keys) {
      zeros[key] = 0;
    }
    return zeros;
  }

  if (total <= 100) {
    const preserved: Record<string, number> = {};
    for (const key of keys) {
      preserved[key] = roundWeight(sanitized[key] ?? 0);
    }
    const roundedSum = keys.reduce((acc, key) => acc + (preserved[key] ?? 0), 0);
    if (roundedSum > 100) {
      const largestKey = keys.reduce((best, key) =>
        (preserved[key] ?? 0) > (preserved[best] ?? 0) ? key : best,
      );
      const others = keys
        .filter((key) => key !== largestKey)
        .reduce((acc, key) => acc + (preserved[key] ?? 0), 0);
      preserved[largestKey] = Math.max(0, roundWeight(100 - others));
    }
    return preserved;
  }

  const scale = 100 / total;
  const scaled: Record<string, number> = {};
  for (const key of keys) {
    scaled[key] = roundWeight((sanitized[key] ?? 0) * scale);
  }
  const scaledSum = keys.reduce((acc, key) => acc + (scaled[key] ?? 0), 0);
  const diff = roundWeight(100 - scaledSum);
  if (diff !== 0) {
    const largestKey = keys.reduce((best, key) =>
      (scaled[key] ?? 0) > (scaled[best] ?? 0) ? key : best,
    );
    const adjusted = (scaled[largestKey] ?? 0) + (scaledSum > 100 ? -(scaledSum - 100) : diff);
    scaled[largestKey] = Math.max(0, roundWeight(adjusted));
  }
  return scaled;
}

/**
 * Interactive slider update: sets `targetKey` to `nextValue` (clamped 0..100)
 * and proportionally scales down other variation weights only when the new total exceeds 100.
 */
export function adjustVariationWeight(
  weights: Readonly<Record<string, number>>,
  targetKey: string,
  nextValue: number,
): Record<string, number> {
  const keys = Object.keys(weights);
  if (!keys.includes(targetKey)) {
    return normalizeVariationWeights(weights);
  }

  const clampedTarget = clampSingleWeight(nextValue);
  const otherKeys = keys.filter((key) => key !== targetKey);
  if (otherKeys.length === 0) {
    return { [targetKey]: clampedTarget };
  }

  const remainingBudget = Math.max(0, roundWeight(100 - clampedTarget));
  const othersSum = otherKeys.reduce((acc, key) => acc + clampSingleWeight(weights[key] ?? 0), 0);

  if (othersSum <= remainingBudget) {
    return normalizeVariationWeights({
      ...weights,
      [targetKey]: clampedTarget,
    });
  }

  const nextWeights: Record<string, number> = {
    [targetKey]: clampedTarget,
  };
  if (remainingBudget === 0 || othersSum === 0) {
    for (const key of otherKeys) {
      nextWeights[key] = 0;
    }
    return nextWeights;
  }

  const scale = remainingBudget / othersSum;
  for (const key of otherKeys) {
    nextWeights[key] = roundWeight(clampSingleWeight(weights[key] ?? 0) * scale);
  }
  const actualOthersSum = otherKeys.reduce((acc, key) => acc + (nextWeights[key] ?? 0), 0);
  if (actualOthersSum > remainingBudget) {
    const largestOther = otherKeys.reduce((best, key) =>
      (nextWeights[key] ?? 0) > (nextWeights[best] ?? 0) ? key : best,
    );
    const excess = actualOthersSum - remainingBudget;
    nextWeights[largestOther] = Math.max(0, roundWeight((nextWeights[largestOther] ?? 0) - excess));
  }
  return normalizeVariationWeights(nextWeights);
}

export function computeControlRemainder(weights: Readonly<Record<string, number>>): number {
  const total = Object.values(weights).reduce(
    (acc, weight) => acc + (Number.isFinite(weight) && weight > 0 ? weight : 0),
    0,
  );
  return Math.max(0, roundWeight(100 - total));
}

export function createBaselineFlagDraft(flag: MultivariateFlagSummary): FlagDraftState {
  const variationWeights: Record<string, number> = {};
  for (const variation of flag.variations ?? []) {
    variationWeights[variation.key] = roundWeight(variation.weight);
  }
  const segmentOverrides: Record<string, boolean> = {};
  for (const segmentName of flag.segment_overrides ?? []) {
    segmentOverrides[segmentName] = true;
  }
  return {
    enabled: flag.enabled,
    variationWeights: normalizeVariationWeights(variationWeights),
    segmentOverrides,
  };
}

export function isFlagDraftDirty(
  baselineFlag: MultivariateFlagSummary,
  draftState: FlagDraftState | undefined,
): boolean {
  if (!draftState) {
    return false;
  }
  const base = createBaselineFlagDraft(baselineFlag);
  if (draftState.enabled !== base.enabled) {
    return true;
  }
  for (const [key, baseWeight] of Object.entries(base.variationWeights)) {
    const currentWeight = draftState.variationWeights[key] ?? baseWeight;
    if (Math.abs(currentWeight - baseWeight) > WEIGHT_EPSILON) {
      return true;
    }
  }
  for (const [seg, baseEnabled] of Object.entries(base.segmentOverrides)) {
    const currentEnabled = draftState.segmentOverrides[seg] ?? baseEnabled;
    if (currentEnabled !== baseEnabled) {
      return true;
    }
  }
  return false;
}

/**
 * Build the API-compatible `{ [flagName]: DraftChange }` map containing only changed fields.
 * Returns `{}` when the draft equals baseline.
 */
export function buildDraftPayload(
  flags: readonly MultivariateFlagSummary[],
  draftByFlag: Readonly<Record<string, FlagDraftState>>,
): Record<string, DraftChange> {
  const payload: Record<string, DraftChange> = {};

  for (const flag of flags) {
    const draftState = draftByFlag[flag.name];
    if (!draftState) {
      continue;
    }
    const base = createBaselineFlagDraft(flag);
    const change: DraftChange = {};
    let hasChanges = false;

    if (draftState.enabled !== base.enabled) {
      change.enabled = draftState.enabled;
      hasChanges = true;
    }

    const weightsChanged = Object.entries(base.variationWeights).some(
      ([key, baseWeight]) =>
        Math.abs((draftState.variationWeights[key] ?? baseWeight) - baseWeight) > WEIGHT_EPSILON,
    );
    if (weightsChanged) {
      const normalized = normalizeVariationWeights(draftState.variationWeights);
      const filteredWeights: Record<string, number> = {};
      for (const variation of flag.variations ?? []) {
        filteredWeights[variation.key] = normalized[variation.key] ?? 0;
      }
      change.variation_weights = filteredWeights;
      hasChanges = true;
    }

    const overridesDelta: Record<string, boolean> = {};
    for (const [segName, baseEnabled] of Object.entries(base.segmentOverrides)) {
      const currentEnabled = draftState.segmentOverrides[segName] ?? baseEnabled;
      if (currentEnabled !== baseEnabled) {
        overridesDelta[segName] = currentEnabled;
      }
    }
    if (Object.keys(overridesDelta).length > 0) {
      change.segment_overrides = overridesDelta;
      hasChanges = true;
    }

    if (hasChanges) {
      payload[flag.name] = change;
    }
  }

  return payload;
}

export function reconcileDraftWithSnapshot(
  draftByFlag: Readonly<Record<string, FlagDraftState>>,
  flags: readonly MultivariateFlagSummary[],
): { nextDraft: Record<string, FlagDraftState>; removedFlags: string[] } {
  const flagMap = new Map(flags.map((flag) => [flag.name, flag]));
  const nextDraft: Record<string, FlagDraftState> = {};
  const removedFlags: string[] = [];

  for (const [flagName, state] of Object.entries(draftByFlag)) {
    const flag = flagMap.get(flagName);
    if (!flag) {
      removedFlags.push(flagName);
      continue;
    }

    const base = createBaselineFlagDraft(flag);
    const nextWeights: Record<string, number> = {};
    for (const key of Object.keys(base.variationWeights)) {
      nextWeights[key] =
        key in state.variationWeights
          ? (state.variationWeights[key] ?? base.variationWeights[key] ?? 0)
          : (base.variationWeights[key] ?? 0);
    }

    const nextOverrides: Record<string, boolean> = {};
    for (const seg of Object.keys(base.segmentOverrides)) {
      nextOverrides[seg] =
        seg in state.segmentOverrides
          ? (state.segmentOverrides[seg] ?? true)
          : (base.segmentOverrides[seg] ?? true);
    }

    const reconciled: FlagDraftState = {
      enabled: state.enabled,
      variationWeights: normalizeVariationWeights(nextWeights),
      segmentOverrides: nextOverrides,
    };

    if (isFlagDraftDirty(flag, reconciled)) {
      nextDraft[flagName] = reconciled;
    }
  }

  return { nextDraft, removedFlags };
}

export function classifyBlastSeverity(impactedPct: number): DiffResult["severity"] {
  if (impactedPct < 10) {
    return "Low";
  }
  if (impactedPct <= 30) {
    return "Moderate";
  }
  return "High";
}

export function capMigrations(
  migrations: readonly MigrationItem[],
  limit = 12,
): CappedMigrationsResult {
  const sorted = [...migrations].sort((a, b) => {
    if (b.count !== a.count) {
      return b.count - a.count;
    }
    const flagCmp = a.flag.localeCompare(b.flag);
    if (flagCmp !== 0) {
      return flagCmp;
    }
    const fromCmp = a.from.localeCompare(b.from);
    if (fromCmp !== 0) {
      return fromCmp;
    }
    return a.to.localeCompare(b.to);
  });

  if (sorted.length <= limit) {
    return {
      items: sorted,
      otherCount: 0,
      otherUsers: 0,
      totalCount: sorted.length,
    };
  }

  const top = sorted.slice(0, limit);
  const rest = sorted.slice(limit);
  const otherUsers = rest.reduce((acc, item) => acc + item.count, 0);
  return {
    items: top,
    otherCount: rest.length,
    otherUsers,
    totalCount: sorted.length,
  };
}

export function computeOverlapDeltas(
  before: OverlapMatrix,
  after: OverlapMatrix,
): OverlapPairDelta[] {
  const flags = before.flags ?? after.flags ?? [];
  const pairs: OverlapPairDelta[] = [];

  for (let i = 0; i < flags.length; i += 1) {
    const flagA = flags[i];
    if (!flagA) continue;
    for (let j = i + 1; j < flags.length; j += 1) {
      const flagB = flags[j];
      if (!flagB) continue;
      const beforeCell = before.cells?.[flagA]?.[flagB];
      const afterCell = after.cells?.[flagA]?.[flagB];
      const beforePct = beforeCell?.pct ?? 0;
      const beforeCount = beforeCell?.count ?? 0;
      const beforeRisk = beforeCell?.risk ?? false;
      const afterPct = afterCell?.pct ?? 0;
      const afterCount = afterCell?.count ?? 0;
      const afterRisk = afterCell?.risk ?? false;
      const deltaPct = Math.round((afterPct - beforePct) * 100) / 100;
      const deltaCount = afterCount - beforeCount;
      const changed =
        beforePct !== afterPct || beforeCount !== afterCount || beforeRisk !== afterRisk;

      pairs.push({
        flagA,
        flagB,
        beforePct,
        beforeCount,
        beforeRisk,
        afterPct,
        afterCount,
        afterRisk,
        deltaPct,
        deltaCount,
        changed,
      });
    }
  }

  return pairs.sort((a, b) => {
    if (a.changed !== b.changed) {
      return a.changed ? -1 : 1;
    }
    const deltaDiff = Math.abs(b.deltaPct) - Math.abs(a.deltaPct);
    if (deltaDiff !== 0) {
      return deltaDiff;
    }
    return b.beforePct - a.beforePct;
  });
}

function sanitizeFilenamePart(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "flag";
}

export function buildMarkdownFilename(
  draft: Readonly<Record<string, DraftChange>>,
  seed: number,
  fallbackFlag?: string,
): string {
  const editedFlags = Object.keys(draft);
  const primary = sanitizeFilenamePart(editedFlags[0] ?? fallbackFlag ?? "what-if");
  const suffix = editedFlags.length > 1 ? `-plus-${editedFlags.length - 1}` : "";
  return `dry-run-${primary}${suffix}-seed-${seed}.md`;
}

export function canUseDemoDraft(flags: readonly MultivariateFlagSummary[]): boolean {
  const checkout = flags.find((flag) => flag.name === "checkout_flow");
  if (!checkout) {
    return false;
  }
  const variationKeys = new Set((checkout.variations ?? []).map((v) => v.key));
  const hasVariants = variationKeys.has("variant_a") && variationKeys.has("variant_b");
  const hasEnterpriseOverride = (checkout.segment_overrides ?? []).includes("enterprise_users");
  return hasVariants && hasEnterpriseOverride;
}

/**
 * SPEC section 11 demo story: move checkout_flow from 50/50 (control 50 / variations 50)
 * to 80/20 (control 80 / variant_a 10 + variant_b 10) and disable enterprise_users override.
 */
export function createDemoDraftState(
  flags: readonly MultivariateFlagSummary[],
): Record<string, FlagDraftState> {
  const checkout = flags.find((flag) => flag.name === "checkout_flow");
  if (!checkout) {
    return {};
  }

  const base = createBaselineFlagDraft(checkout);
  const nextWeights: Record<string, number> = { ...base.variationWeights };
  if ("variant_a" in nextWeights) {
    nextWeights.variant_a = 10;
  }
  if ("variant_b" in nextWeights) {
    nextWeights.variant_b = 10;
  }

  const nextOverrides: Record<string, boolean> = { ...base.segmentOverrides };
  if ("enterprise_users" in nextOverrides) {
    nextOverrides.enterprise_users = false;
  }

  return {
    checkout_flow: {
      enabled: true,
      variationWeights: normalizeVariationWeights(nextWeights),
      segmentOverrides: nextOverrides,
    },
  };
}
