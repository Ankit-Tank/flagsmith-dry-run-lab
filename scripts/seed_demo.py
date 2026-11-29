"""Idempotent Flagsmith OSS seeding script for Dry-Run Lab (SPEC section 11).

Creates/verifies the demo organisation, project, environment, 4 segments,
4 features (3 overlapping multivariate experiments + 1 disabled toggle),
segment overrides, and a server-side environment API key written exclusively
to KEY_OUTPUT_FILE on the shared volume (never printed to logs or committed).
"""

from __future__ import annotations

import argparse
import os
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx


@dataclass(frozen=True)
class SegmentSpec:
    name: str
    prop: str
    operator: str
    value: str


@dataclass(frozen=True)
class FeatureSpec:
    name: str
    enabled: bool
    initial_value: str
    variations: tuple[tuple[str, float], ...]
    override: tuple[str, str] | None = None


SEGMENTS: tuple[SegmentSpec, ...] = (
    SegmentSpec("enterprise_users", "plan", "EQUAL", "enterprise"),
    SegmentSpec("india_tier1", "country", "IN", "IN-BLR,IN-BOM,IN-DEL"),
    SegmentSpec("mobile_ios", "device", "EQUAL", "ios"),
    SegmentSpec("beta_testers", "app_version", "GREATER_THAN_INCLUSIVE", "2.5.0:semver"),
)

FEATURES: tuple[FeatureSpec, ...] = (
    FeatureSpec(
        name="checkout_flow",
        enabled=True,
        initial_value="control",
        variations=(("variant_a", 25.0), ("variant_b", 25.0)),
        override=("enterprise_users", "variant_a"),
    ),
    FeatureSpec(
        name="pricing_layout",
        enabled=True,
        initial_value="control",
        variations=(("variant_a", 15.0), ("variant_b", 15.0)),
        override=("india_tier1", "variant_b"),
    ),
    FeatureSpec(
        name="onboarding_tour",
        enabled=True,
        initial_value="control",
        variations=(("variant_a", 20.0),),
        override=("mobile_ios", "variant_a"),
    ),
    FeatureSpec(
        name="dark_mode_v2",
        enabled=False,
        initial_value="disabled",
        variations=(),
        override=None,
    ),
)


def _items(payload: Any) -> list[dict[str, Any]]:
    if isinstance(payload, list):
        return [item for item in payload if isinstance(item, dict)]
    if isinstance(payload, dict):
        results = payload.get("results")
        if isinstance(results, list):
            return [item for item in results if isinstance(item, dict)]
    return []


def _wait_for_flagsmith(client: httpx.Client, timeout_seconds: int) -> None:
    deadline = time.monotonic() + timeout_seconds
    while time.monotonic() < deadline:
        try:
            res = client.get("/api/v1/version/", timeout=5.0)
            if res.status_code == 200:
                return
        except httpx.HTTPError:
            pass
        time.sleep(2.0)
    raise RuntimeError(f"Flagsmith did not become ready within {timeout_seconds}s.")


def _authenticate(client: httpx.Client, email: str, password: str) -> str:
    reg_payload = {
        "email": email,
        "password": password,
        "re_password": password,
        "first_name": "DryRun",
        "last_name": "Admin",
    }
    reg_res = client.post("/api/v1/auth/users/", json=reg_payload)
    if reg_res.status_code in (200, 201):
        data = reg_res.json()
        if isinstance(data, dict) and data.get("key"):
            return str(data["key"])

    login_res = client.post(
        "/api/v1/auth/login/",
        json={"email": email, "password": password},
    )
    if login_res.status_code != 200:
        raise RuntimeError(
            "Flagsmith auth failed "
            f"(register={reg_res.status_code}, login={login_res.status_code})."
        )
    token = login_res.json().get("key")
    if not token:
        raise RuntimeError("Flagsmith login succeeded without returning an auth token.")
    return str(token)


def _ensure_organisation(client: httpx.Client, name: str) -> int:
    res = client.get("/api/v1/organisations/")
    res.raise_for_status()
    for org in _items(res.json()):
        if org.get("name") == name:
            return int(org["id"])

    created = client.post("/api/v1/organisations/", json={"name": name})
    created.raise_for_status()
    return int(created.json()["id"])


def _ensure_project(client: httpx.Client, org_id: int, name: str) -> int:
    res = client.get("/api/v1/projects/", params={"organisation": org_id})
    res.raise_for_status()
    for project in _items(res.json()):
        if project.get("name") == name and int(project.get("organisation", org_id)) == org_id:
            return int(project["id"])

    created = client.post("/api/v1/projects/", json={"name": name, "organisation": org_id})
    created.raise_for_status()
    return int(created.json()["id"])


def _ensure_environment(client: httpx.Client, project_id: int, env_name: str) -> dict[str, Any]:
    res = client.get("/api/v1/environments/", params={"project": project_id})
    res.raise_for_status()
    envs = _items(res.json())
    for env in envs:
        if env.get("name") == env_name:
            return env
    if envs:
        return envs[0]

    created = client.post(
        "/api/v1/environments/",
        json={"name": env_name, "project": project_id},
    )
    created.raise_for_status()
    return dict(created.json())


def _ensure_segments(client: httpx.Client, project_id: int) -> dict[str, int]:
    res = client.get(f"/api/v1/projects/{project_id}/segments/")
    res.raise_for_status()
    seg_ids: dict[str, int] = {
        str(seg["name"]): int(seg["id"]) for seg in _items(res.json()) if seg.get("name")
    }

    for spec in SEGMENTS:
        if spec.name in seg_ids:
            continue
        payload = {
            "name": spec.name,
            "project": project_id,
            "rules": [
                {
                    "type": "ALL",
                    "rules": [],
                    "conditions": [
                        {
                            "property": spec.prop,
                            "operator": spec.operator,
                            "value": spec.value,
                        }
                    ],
                }
            ],
        }
        created = client.post(f"/api/v1/projects/{project_id}/segments/", json=payload)
        created.raise_for_status()
        seg_ids[spec.name] = int(created.json()["id"])
    return seg_ids


def _ensure_feature_and_options(
    client: httpx.Client,
    project_id: int,
    spec: FeatureSpec,
    existing_features: dict[str, dict[str, Any]],
) -> tuple[int, dict[str, int]]:
    feat = existing_features.get(spec.name)
    if feat is None:
        create_payload: dict[str, Any] = {
            "name": spec.name,
            "project": project_id,
            "type": "MULTIVARIATE" if spec.variations else "STANDARD",
            "default_enabled": spec.enabled,
            "initial_value": spec.initial_value,
        }
        created = client.post(f"/api/v1/projects/{project_id}/features/", json=create_payload)
        created.raise_for_status()
        feat = dict(created.json())
        existing_features[spec.name] = feat

    feature_id = int(feat["id"])
    option_ids: dict[str, int] = {}
    if not spec.variations:
        return feature_id, option_ids

    opt_res = client.get(f"/api/v1/projects/{project_id}/features/{feature_id}/mv-options/")
    opt_res.raise_for_status()
    for opt in _items(opt_res.json()):
        val = opt.get("string_value") or opt.get("key")
        if val:
            option_ids[str(val)] = int(opt["id"])

    for var_key, weight in spec.variations:
        if var_key in option_ids:
            continue
        opt_create = client.post(
            f"/api/v1/projects/{project_id}/features/{feature_id}/mv-options/",
            json={
                "feature": feature_id,
                "type": "unicode",
                "string_value": var_key,
                "key": var_key,
                "default_percentage_allocation": weight,
            },
        )
        opt_create.raise_for_status()
        option_ids[var_key] = int(opt_create.json()["id"])

    return feature_id, option_ids


def _ensure_environment_state(
    client: httpx.Client,
    env_id: int,
    env_api_key: str,
    feature_id: int,
    option_ids: dict[str, int],
    spec: FeatureSpec,
    segment_ids: dict[str, int],
) -> None:
    fs_res = client.get(
        f"/api/v1/environments/{env_api_key}/featurestates/",
        params={"feature": feature_id},
    )
    fs_res.raise_for_status()
    feature_states = _items(fs_res.json())

    default_fs = next(
        (fs for fs in feature_states if fs.get("feature_segment") is None),
        None,
    )
    if default_fs is not None:
        mv_payload: list[dict[str, Any]] = []
        existing_mv_by_opt: dict[int, int] = {}
        for mv in default_fs.get("multivariate_feature_state_values") or []:
            if isinstance(mv, dict) and mv.get("multivariate_feature_option") is not None:
                opt_val = mv["multivariate_feature_option"]
                opt_id = int(opt_val["id"] if isinstance(opt_val, dict) else opt_val)
                existing_mv_by_opt[opt_id] = int(mv["id"])

        for var_key, weight in spec.variations:
            opt_id = option_ids[var_key]
            entry: dict[str, Any] = {
                "multivariate_feature_option": opt_id,
                "percentage_allocation": weight,
            }
            if opt_id in existing_mv_by_opt:
                entry["id"] = existing_mv_by_opt[opt_id]
            mv_payload.append(entry)

        patch_payload: dict[str, Any] = {
            "feature": feature_id,
            "environment": env_id,
            "enabled": spec.enabled,
            "feature_state_value": spec.initial_value,
        }
        if spec.variations:
            patch_payload["multivariate_feature_state_values"] = mv_payload

        fs_id = int(default_fs["id"])
        patched = client.patch(
            f"/api/v1/environments/{env_api_key}/featurestates/{fs_id}/",
            json=patch_payload,
        )
        patched.raise_for_status()

    if spec.override is None:
        return

    seg_name, override_value = spec.override
    seg_id = segment_ids[seg_name]

    fseg_res = client.get(
        "/api/v1/features/feature-segments/",
        params={"environment": env_id, "feature": feature_id},
    )
    fseg_res.raise_for_status()
    existing_fseg = next(
        (fs for fs in _items(fseg_res.json()) if int(fs.get("segment", -1)) == seg_id),
        None,
    )
    if existing_fseg is None:
        fseg_created = client.post(
            "/api/v1/features/feature-segments/",
            json={
                "feature": feature_id,
                "segment": seg_id,
                "environment": env_id,
            },
        )
        fseg_created.raise_for_status()
        fseg_id = int(fseg_created.json()["id"])
    else:
        fseg_id = int(existing_fseg["id"])

    override_res = client.get(
        "/api/v1/features/featurestates/",
        params={
            "environment": env_id,
            "feature": feature_id,
            "feature_segment": fseg_id,
        },
    )
    override_res.raise_for_status()
    existing_override_fs = next(
        (
            fs
            for fs in _items(override_res.json())
            if (
                isinstance(fs.get("feature_segment"), int) and int(fs["feature_segment"]) == fseg_id
            )
            or (
                isinstance(fs.get("feature_segment"), dict)
                and int(fs["feature_segment"].get("id", -1)) == fseg_id
            )
        ),
        None,
    )
    if existing_override_fs is None:
        ov_created = client.post(
            f"/api/v1/environments/{env_api_key}/featurestates/",
            json={
                "feature": feature_id,
                "environment": env_id,
                "feature_segment": fseg_id,
                "enabled": True,
                "feature_state_value": override_value,
            },
        )
        ov_created.raise_for_status()


def _write_key_atomically(path: Path, key_value: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_suffix(".tmp")
    tmp_path.write_text(key_value.strip() + "\n", encoding="utf-8")
    os.chmod(tmp_path, 0o600)
    os.replace(tmp_path, path)
    os.chmod(path, 0o600)


def _is_key_valid(flagsmith_url: str, server_key: str) -> bool:
    try:
        res = httpx.get(
            f"{flagsmith_url.rstrip('/')}/api/v1/environment-document/",
            headers={"X-Environment-Key": server_key},
            timeout=5.0,
        )
        return res.status_code == 200 and isinstance(res.json(), dict)
    except (httpx.HTTPError, ValueError):
        return False


def _ensure_server_key_file(
    client: httpx.Client,
    flagsmith_url: str,
    env_api_key: str,
    key_output_file: Path,
) -> str:
    if key_output_file.is_file():
        existing = key_output_file.read_text(encoding="utf-8").strip()
        if existing and _is_key_valid(flagsmith_url, existing):
            return existing

    res = client.post(
        f"/api/v1/environments/{env_api_key}/api-keys/",
        json={"name": "dry-run-lab-simulator"},
    )
    res.raise_for_status()
    server_key = str(res.json().get("key") or "").strip()
    if not server_key:
        raise RuntimeError("Flagsmith did not return a server-side environment API key.")

    _write_key_atomically(key_output_file, server_key)
    return server_key


def _wait_for_environment_document(
    flagsmith_url: str,
    server_key: str,
    expected_features: set[str],
    timeout_seconds: int = 45,
) -> None:
    deadline = time.monotonic() + timeout_seconds
    endpoint = f"{flagsmith_url.rstrip('/')}/api/v1/environment-document/"
    while time.monotonic() < deadline:
        try:
            res = httpx.get(endpoint, headers={"X-Environment-Key": server_key}, timeout=5.0)
            if res.status_code == 200:
                doc = res.json()
                names = {
                    str((fs.get("feature") or {}).get("name") or "")
                    for fs in (doc.get("feature_states") or [])
                    if isinstance(fs, dict)
                }
                if expected_features.issubset(names):
                    return
        except (httpx.HTTPError, ValueError):
            pass
        time.sleep(1.5)
    raise RuntimeError(
        "Timed out waiting for Flagsmith environment document to reflect seeded features."
    )


def seed(
    flagsmith_url: str,
    email: str,
    password: str,
    org_name: str,
    project_name: str,
    env_name: str,
    key_output_file: Path,
    timeout_seconds: int = 120,
    with_warehouse: bool = False,
) -> None:
    if with_warehouse:
        print("Note: --with-warehouse requested; simulator itself never queries a warehouse.")

    base_url = flagsmith_url.rstrip("/")
    with httpx.Client(base_url=base_url, timeout=15.0) as client:
        print(f"Waiting for Flagsmith at {base_url}...")
        _wait_for_flagsmith(client, timeout_seconds=timeout_seconds)

        token = _authenticate(client, email=email, password=password)
        client.headers.update({"Authorization": f"Token {token}"})

        org_id = _ensure_organisation(client, org_name)
        project_id = _ensure_project(client, org_id, project_name)
        env = _ensure_environment(client, project_id, env_name)
        env_id = int(env["id"])
        env_api_key = str(env["api_key"])

        segment_ids = _ensure_segments(client, project_id)

        feat_res = client.get(f"/api/v1/projects/{project_id}/features/")
        feat_res.raise_for_status()
        existing_features = {
            str(item["name"]): item for item in _items(feat_res.json()) if item.get("name")
        }

        for spec in FEATURES:
            feature_id, option_ids = _ensure_feature_and_options(
                client,
                project_id,
                spec,
                existing_features,
            )
            _ensure_environment_state(
                client,
                env_id=env_id,
                env_api_key=env_api_key,
                feature_id=feature_id,
                option_ids=option_ids,
                spec=spec,
                segment_ids=segment_ids,
            )

        server_key = _ensure_server_key_file(
            client=client,
            flagsmith_url=base_url,
            env_api_key=env_api_key,
            key_output_file=key_output_file,
        )

    _wait_for_environment_document(
        flagsmith_url=base_url,
        server_key=server_key,
        expected_features={spec.name for spec in FEATURES},
    )
    print(
        f"Seed complete: {len(SEGMENTS)} segments, {len(FEATURES)} features; "
        f"server key written securely to {key_output_file}."
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="Idempotent Flagsmith demo seeder.")
    parser.add_argument(
        "--with-warehouse",
        action="store_true",
        help="Optional flag (off by default per SPEC section 2).",
    )
    parser.add_argument("--timeout", type=int, default=120)
    args = parser.parse_args()

    try:
        seed(
            flagsmith_url=os.environ.get("FLAGSMITH_URL", "http://flagsmith:8000"),
            email=os.environ.get("SEED_ADMIN_EMAIL", "admin@dryrun.local"),
            password=os.environ.get("SEED_ADMIN_PASSWORD", "flagsmith-local-dev-pass"),
            org_name=os.environ.get("SEED_ORG_NAME", "Dry-Run Lab Org"),
            project_name=os.environ.get("SEED_PROJECT_NAME", "Dry-Run Lab"),
            env_name=os.environ.get("SEED_ENV_NAME", "Production"),
            key_output_file=Path(os.environ.get("KEY_OUTPUT_FILE", "/shared/flagsmith_server_key")),
            timeout_seconds=args.timeout,
            with_warehouse=args.with_warehouse,
        )
        return 0
    except httpx.HTTPStatusError as exc:
        body_preview = exc.response.text[:400] if exc.response is not None else ""
        print(f"Seed failed: {exc} | body={body_preview}", file=sys.stderr)
        return 1
    except Exception as exc:
        print(f"Seed failed: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
