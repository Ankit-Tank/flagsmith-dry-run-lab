# Flagsmith Dry-Run Lab — What-If Impact Report

**Severity:** `[HIGH]` (>30%)

## Simulation Context

| Field | Value |
|---|---|
| Snapshot ID | `a01ba973e7669596` |
| Source | `sandbox` (Dry-Run Lab Sandbox) |
| Synthetic Cohort | `1,000` users (seed `42`, profile `default`) |

## Blast-Radius KPIs

| Metric | Value |
|---|---|
| Impacted Users | 314 / 1,000 |
| Impacted Share | 31.40% |
| Severity | High |
| Variant Migrations | 4 |

## Variant Migrations

| Flag | From | To | Users |
|---|---|---|---:|
| `checkout_flow` | `control` | `variant_b` | 101 |
| `checkout_flow` | `variant_a` | `control` | 63 |
| `checkout_flow` | `variant_a` | `variant_b` | 34 |
| `checkout_flow` | `variant_b` | `variant_a` | 116 |

## Segment Breakdown

_A user counts in every segment they match, so segment totals can exceed the cohort size._

| Segment | Users | Impacted | Impacted % | Shock |
|---|---:|---:|---:|---|
| `beta_testers` | 631 | 204 | 32.33% | HIGH SHOCK |
| `enterprise_users` | 149 | 97 | 65.10% | HIGH SHOCK |
| `india_tier1` | 256 | 103 | 40.23% | HIGH SHOCK |
| `mobile_ios` | 275 | 111 | 40.36% | HIGH SHOCK |
| `Unsegmented` | 231 | 54 | 23.38% | Normal |

## Top Overlap Pairs (Before vs After)

| Flag Pair | Before | After | Delta | Risk After |
|---|---:|---:|---:|---|
| `checkout_flow` x `pricing_layout` | 27.60% | 26.90% | -0.70 pp | Collision risk |
| `checkout_flow` x `onboarding_tour` | 27.00% | 26.60% | -0.40 pp | Collision risk |
| `pricing_layout` x `onboarding_tour` | 21.70% | 21.70% | +0.00 pp | Collision risk |

## Preflight Lint Findings

- **[WARN] `OVERRIDE_DOMINATES_TRAFFIC`** `onboarding_tour` — Segment override 'mobile_ios' absorbs 65.2% of exposed experiment traffic on 'onboarding_tour' (> 50% threshold).
- **[WARN] `OVERRIDE_DOMINATES_TRAFFIC`** `pricing_layout` — Segment override 'india_tier1' absorbs 56.9% of exposed experiment traffic on 'pricing_layout' (> 50% threshold).
- **[INFO] `SPLIT_DEVIATION_HIGH`** `onboarding_tour` — Observed 'control' share on 'onboarding_tour' deviates by -22.20 pp from target, driven by segment override(s): mobile_ios.
- **[INFO] `SPLIT_DEVIATION_HIGH`** `pricing_layout` — Observed 'variant_b' share on 'pricing_layout' deviates by +20.80 pp from target, driven by segment override(s): india_tier1.

---
_Evaluated over a synthetic population, simulated locally with the Flagsmith flag engine, no writes to Flagsmith._
