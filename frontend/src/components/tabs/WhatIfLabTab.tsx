import { EmptyState } from "../EmptyState";
import { WhatIfLab } from "../WhatIfLab";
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

  if ((state.snapshot.multivariate_flags?.length ?? 0) === 0) {
    return <EmptyState variant="no-multivariate" />;
  }

  return <WhatIfLab />;
}
