import { EmptyState } from "../EmptyState";
import { OverlapHeatmap } from "../OverlapHeatmap";
import { useAppState } from "../../state/appState";

export default function OverlapExposureTab() {
  const { state, checkHealth, runSync, runSimulation, setActiveTab } = useAppState();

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

  const mvCount = state.snapshot.multivariate_flags?.length ?? 0;
  if (mvCount === 0) {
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

  const overlapFlags = state.simulation.overlap.flags ?? [];
  if (overlapFlags.length === 0) {
    return <EmptyState variant="no-multivariate" />;
  }

  if (overlapFlags.length === 1) {
    return (
      <EmptyState
        variant="single-multivariate"
        actionLabel="View in Population Flow"
        onAction={() => setActiveTab("population-flow")}
      />
    );
  }

  return <OverlapHeatmap overlap={state.simulation.overlap} />;
}
