import { EmptyState } from "../EmptyState";
import { useAppState } from "../../state/appState";

export default function PopulationFlowTab() {
  const { state, checkHealth, runSync, runSimulation } = useAppState();

  if (state.healthStatus === "error" && !state.snapshot) {
    return (
      <EmptyState
        variant="backend-unreachable"
        actionLabel="Retry connection"
        onAction={() => {
          void checkHealth();
        }}
        actionDisabled={state.loading.health}
      />
    );
  }

  if (!state.snapshot) {
    return (
      <EmptyState
        variant="not-synced"
        actionLabel="Sync from Flagsmith"
        onAction={() => {
          void runSync();
        }}
        actionDisabled={state.loading.sync}
      />
    );
  }

  if (state.snapshot.multivariate_flags?.length === 0) {
    return <EmptyState variant="no-multivariate" />;
  }

  if (!state.simulation) {
    return (
      <EmptyState
        variant="not-simulated"
        actionLabel="Run simulation"
        onAction={() => {
          void runSimulation();
        }}
        actionDisabled={state.loading.simulate}
      />
    );
  }

  const flagCount = Object.keys(state.simulation.sankey ?? {}).length;

  return (
    <EmptyState
      variant="phase-placeholder"
      title="Population Flow (Sankey) — Phase 5 placeholder"
      description={`Simulated ${state.simulation.cohort_summary.size.toLocaleString()} synthetic population users across ${flagCount} multivariate flag(s) in ${state.simulation.timing_ms.toFixed(2)} ms. Cohort → Segment → Variant Sankey chart will render here in Phase 5.`}
    />
  );
}
