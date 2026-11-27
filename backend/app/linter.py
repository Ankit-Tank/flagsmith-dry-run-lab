"""Preflight configuration linter (Phase 2 stub; full rules implemented in Phase 3)."""

from __future__ import annotations

from app.schemas import EnvironmentSnapshot, LintFinding


def lint_environment(snapshot: EnvironmentSnapshot) -> list[LintFinding]:
    """Inspect an EnvironmentSnapshot for risky configurations.

    Phase 2 stub hook invoked during /sync; full preflight rules arrive in Phase 3.
    """
    _ = snapshot
    return []
