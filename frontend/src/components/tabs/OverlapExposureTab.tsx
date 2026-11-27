import { EmptyState } from "../EmptyState";
import { useAppState } from "../../state/appState";

export default function OverlapExposureTab() {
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

  const matrixSize = state.simulation.overlap.flags?.length ?? 0;

  return (
    <EmptyState
      variant="phase-placeholder"
      title="Overlap Exposure Heatmap — Phase 5 placeholder"
      description={`Computed ${matrixSize}×${matrixSize} overlap exposure matrix (threshold ${state.simulation.overlap.threshold}%) for ${state.simulation.cohort_summary.size.toLocaleString()} synthetic population users. Interactive heatmap and sample user drawer will render here in Phase 5.`}
    />
  );
}
