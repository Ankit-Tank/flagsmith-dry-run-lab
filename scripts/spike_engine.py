"""Phase 1 engine spike: verify Flagsmith SDK mappers + flagsmith-flag-engine API and parity."""

from __future__ import annotations

import json
import random
import time
from collections import Counter
from pathlib import Path
from typing import Any

from flag_engine.engine import get_evaluation_result
from flagsmith import Flagsmith
from flagsmith.mappers import (
    map_context_and_identity_data_to_context,
    map_environment_document_to_context,
)
from flagsmith.offline_handlers import LocalFileHandler

FIXTURE_PATH = (
    Path(__file__).resolve().parent.parent
    / "backend"
    / "app"
    / "fixtures"
    / "sandbox_environment.json"
)


def _sample_users(count: int, seed: int = 42) -> list[tuple[str, dict[str, Any]]]:
    rng = random.Random(seed)
    plans = ["free", "pro", "enterprise"]
    plan_weights = [0.6, 0.25, 0.15]
    devices_default = ["web", "android", "ios"]
    countries_default = [
        "US-NYC",
        "US-SFO",
        "GB-LON",
        "DE-BER",
        "SG-SIN",
        "IN-BLR",
        "IN-BOM",
        "IN-DEL",
    ]
    versions = ["2.3.0", "2.4.5", "2.5.0", "2.6.1", "3.0.0"]

    users: list[tuple[str, dict[str, Any]]] = []
    for i in range(count):
        plan = rng.choices(plans, weights=plan_weights, k=1)[0]
        if plan == "enterprise":
            device = rng.choices(devices_default, weights=[0.25, 0.15, 0.60], k=1)[0]
            country = rng.choices(
                countries_default,
                weights=[0.12, 0.10, 0.08, 0.05, 0.05, 0.24, 0.20, 0.16],
                k=1,
            )[0]
        else:
            device = rng.choices(devices_default, weights=[0.45, 0.30, 0.25], k=1)[0]
            country = rng.choices(
                countries_default,
                weights=[0.20, 0.15, 0.15, 0.12, 0.10, 0.10, 0.10, 0.08],
                k=1,
            )[0]
        traits: dict[str, Any] = {
            "plan": plan,
            "device": device,
            "country": country,
            "app_version": rng.choice(versions),
            "account_age_days": rng.randint(1, 1800),
        }
        users.append((f"user_{seed}_{i}", traits))
    return users


def verify_parity(fixture_path: Path, sample_size: int = 25) -> None:
    raw_doc = json.loads(fixture_path.read_text(encoding="utf-8"))
    base_context = map_environment_document_to_context(raw_doc)
    client = Flagsmith(offline_mode=True, offline_handler=LocalFileHandler(str(fixture_path)))

    for identifier, traits in _sample_users(sample_size, seed=7):
        identity_ctx = map_context_and_identity_data_to_context(base_context, identifier, traits)
        engine_res = get_evaluation_result(identity_ctx)
        sdk_flags = client.get_identity_flags(identifier, traits=traits)

        for flag_name, flag_res in engine_res["flags"].items():
            sdk_flag = sdk_flags.get_flag(flag_name)
            assert flag_res["enabled"] == sdk_flag.enabled, f"enabled mismatch on {flag_name}"
            assert flag_res["value"] == sdk_flag.value, f"value mismatch on {flag_name}"


def run_benchmark(fixture_path: Path, sizes: tuple[int, ...] = (1000, 10000)) -> None:
    raw_doc = json.loads(fixture_path.read_text(encoding="utf-8"))
    base_context = map_environment_document_to_context(raw_doc)

    for size in sizes:
        users = _sample_users(size, seed=42)
        t0 = time.perf_counter()
        counts: dict[str, Counter[str]] = {}
        for identifier, traits in users:
            identity_ctx = map_context_and_identity_data_to_context(
                base_context, identifier, traits
            )
            result = get_evaluation_result(identity_ctx)
            for flag_name, flag_res in result["flags"].items():
                variant = flag_res.get("variant")
                if not variant:
                    val = flag_res.get("value")
                    variant = str(val) if val not in (None, "control", "disabled") else "control"
                counts.setdefault(flag_name, Counter())[variant] += 1
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        print(f"Benchmark n={size}: {elapsed_ms:.2f} ms")
        for flag_name, counter in sorted(counts.items()):
            print(f"  {flag_name}: {dict(counter)} (sum={sum(counter.values())})")


if __name__ == "__main__":
    verify_parity(FIXTURE_PATH)
    print("Parity check passed for 25 synthetic users against Flagsmith LocalFileHandler.")
    run_benchmark(FIXTURE_PATH)
