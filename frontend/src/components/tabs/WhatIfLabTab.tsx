import { EmptyState } from "../EmptyState";
import { useAppState } from "../../state/appState";

export default function WhatIfLabTab() {
  const { state, checkHealth, runSync } = useAppState();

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

  return (
    <EmptyState
      variant="phase-placeholder"
      title="What-If Lab — Phase 6 placeholder"
      description={`Snapshot ${state.snapshot.snapshot_id} (${state.snapshot.environment_name}) is ready for in-memory draft edits, blast-radius diffing, and Markdown PR export in Phase 6.`}
    />
  );
}
