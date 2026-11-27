import { EmptyState } from "../EmptyState";
import { SankeyFlow } from "../SankeyFlow";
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

  if ((state.snapshot.multivariate_flags?.length ?? 0) === 0) {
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

  if (Object.keys(state.simulation.sankey ?? {}).length === 0) {
    return <EmptyState variant="no-multivariate" />;
  }

  return (
    <SankeyFlow
      simulation={state.simulation}
      multivariateFlags={state.snapshot.multivariate_flags ?? []}
    />
  );
}
