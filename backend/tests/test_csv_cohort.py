"""Tests for UTF-8 CSV cohort upload, validation, type inference, and formula neutralization."""

from __future__ import annotations

from app.config import Settings
from app.csv_cohort import CSV_MAX_BYTES, CSV_MAX_ROWS, CohortCache
from app.main import create_app
from app.snapshots import SnapshotCache
from fastapi.testclient import TestClient


def test_csv_upload_simulate_diff_export_and_type_inference(
    sandbox_client: TestClient,
) -> None:
    csv_body = (
        b"identifier,plan,country,device,app_version,account_age_days,beta_opt_in,zip_code,score\n"
        b"csv_u1,enterprise,IN-BLR,ios,2.6.1,400,true,00123,98.5\n"
        b"csv_u2,free,US-NYC,web,2.3.0,15,false,10001,10\n"
        b"csv_u3,pro,IN-BOM,ios,2.5.0,120,TRUE,,0\n"
        b"csv_u4,enterprise,GB-LON,android,3.0.0-rc.1,800,False,07030,42.25\n"
        b"csv_u5,free,DE-BER,web,2.4.5,5,,99999,1\n"
        b"csv_u6,enterprise,IN-DEL,ios,2.7.0,999,true,110001,99.9\n"
    )

    upload_res = sandbox_client.post(
        "/cohort/csv",
        content=csv_body,
        headers={"Content-Type": "text/csv"},
    )
    assert upload_res.status_code == 200
    uploaded = upload_res.json()
    assert uploaded["size"] == 6
    assert uploaded["columns"][0] == "identifier"
    assert uploaded["inferred_types"]["account_age_days"] == "integer"
    assert uploaded["inferred_types"]["beta_opt_in"] == "boolean"
    assert uploaded["inferred_types"]["app_version"] == "semver"
    assert uploaded["inferred_types"]["zip_code"] == "string"
    assert uploaded["inferred_types"]["score"] == "float"
    assert len(uploaded["preview_rows"]) == 5

    # Preview reflects conservative typing (leading zero kept as string, numbers/bools typed).
    row0 = uploaded["preview_rows"][0]
    assert row0["identifier"] == "csv_u1"
    assert row0["traits"]["account_age_days"] == 400
    assert row0["traits"]["beta_opt_in"] is True
    assert row0["traits"]["zip_code"] == "00123"
    assert row0["traits"]["app_version"] == "2.6.1"

    # Evaluate uploaded CSV through /simulate, /diff, and /export-md.
    sid = sandbox_client.post("/sync", json={"mode": "sandbox"}).json()["snapshot_id"]
    sim_res = sandbox_client.post(
        "/simulate",
        json={
            "snapshot_id": sid,
            "cohort": {"size": 100, "seed": 42, "cohort_id": uploaded["cohort_id"]},
        },
    )
    assert sim_res.status_code == 200
    sim_body = sim_res.json()
    assert sim_body["cohort_summary"]["size"] == 6
    assert sim_body["cohort_summary"]["source"] == "csv"
    assert sim_body["cohort_summary"]["segment_counts"]["enterprise_users"] == 3
    assert sim_body["cohort_summary"]["segment_counts"]["india_tier1"] == 3
    assert sim_body["cohort_summary"]["segment_counts"]["mobile_ios"] == 3

    diff_res = sandbox_client.post(
        "/diff",
        json={
            "snapshot_id": sid,
            "cohort": {"size": 100, "seed": 42, "cohort_id": uploaded["cohort_id"]},
            "draft": {"checkout_flow": {"segment_overrides": {"enterprise_users": False}}},
        },
    )
    assert diff_res.status_code == 200
    assert diff_res.json()["impacted_users"] >= 0

    md_res = sandbox_client.post(
        "/export-md",
        json={
            "snapshot_id": sid,
            "cohort": {"size": 100, "seed": 42, "cohort_id": uploaded["cohort_id"]},
            "draft": {"checkout_flow": {"segment_overrides": {"enterprise_users": False}}},
        },
    )
    assert md_res.status_code == 200
    assert "Uploaded CSV Cohort" in md_res.json()["markdown"]
    assert "`6` users" in md_res.json()["markdown"]


def test_csv_formula_cells_treated_as_plain_text_and_never_echoed_unescaped(
    sandbox_client: TestClient,
) -> None:
    csv_body = (
        b"identifier,plan,country,device,app_version,account_age_days,note\n"
        b"=cmd|'/C calc'!A0,enterprise,IN-BLR,ios,2.6.0,100,=SUM(A1:A2)\n"
        b"+1+1,enterprise,IN-BOM,ios,2.6.0,100,+2+3\n"
        b"-42,enterprise,IN-DEL,ios,2.6.0,100,-1+1\n"
        b"@SUM(1),enterprise,IN-BLR,ios,2.6.0,100,@HYPERLINK\n"
        b"  =leading_space,enterprise,IN-BLR,ios,2.6.0,100,\t=tab\n"
    )

    res = sandbox_client.post(
        "/cohort/csv",
        content=csv_body,
        headers={"Content-Type": "text/csv"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["inferred_types"]["note"] == "string"

    for row in body["preview_rows"]:
        assert row["identifier"].startswith("'"), f"Unescaped identifier: {row['identifier']!r}"
        assert row["traits"]["note"].startswith("'"), f"Unescaped note: {row['traits']['note']!r}"

    # Verify SampleUser in /simulate also escapes formula-like cells.
    sid = sandbox_client.post("/sync", json={"mode": "sandbox"}).json()["snapshot_id"]
    sim = sandbox_client.post(
        "/simulate",
        json={
            "snapshot_id": sid,
            "cohort": {"size": 100, "seed": 42, "cohort_id": body["cohort_id"]},
        },
    )
    assert sim.status_code == 200
    samples = sim.json()["overlap"]["cells"]["checkout_flow"]["pricing_layout"]["sample_users"]
    assert samples
    for sample in samples:
        assert sample["identifier"].startswith("'")
        assert sample["traits"]["note"].startswith("'")


def test_csv_upload_rejects_all_invalid_inputs_with_row_level_errors(
    sandbox_client: TestClient,
) -> None:
    # 1. Invalid UTF-8 bytes
    bad_utf8 = sandbox_client.post(
        "/cohort/csv",
        content=b"identifier,plan\nuser_1,\xff\xfe\n",
        headers={"Content-Type": "text/csv"},
    )
    assert bad_utf8.status_code == 422
    assert bad_utf8.json()["error"]["code"] == "invalid_csv_encoding"

    # 2. Empty file / header only
    empty_res = sandbox_client.post(
        "/cohort/csv", content=b"", headers={"Content-Type": "text/csv"}
    )
    assert empty_res.status_code == 422
    assert empty_res.json()["error"]["code"] == "csv_empty"

    header_only = sandbox_client.post(
        "/cohort/csv",
        content=b"identifier,plan\n",
        headers={"Content-Type": "text/csv"},
    )
    assert header_only.status_code == 422
    assert header_only.json()["error"]["code"] == "csv_empty"

    # 3. Missing identifier column
    no_id_col = sandbox_client.post(
        "/cohort/csv",
        content=b"user_id,plan\nu1,pro\n",
        headers={"Content-Type": "text/csv"},
    )
    assert no_id_col.status_code == 422
    assert no_id_col.json()["error"]["code"] == "csv_missing_identifier_column"

    # 4. Duplicate header
    dup_header = sandbox_client.post(
        "/cohort/csv",
        content=b"identifier,plan,plan\nu1,pro,free\n",
        headers={"Content-Type": "text/csv"},
    )
    assert dup_header.status_code == 422
    assert dup_header.json()["error"]["code"] == "csv_duplicate_header"

    # 5. Row column count mismatch (precise row number)
    mismatch = sandbox_client.post(
        "/cohort/csv",
        content=b"identifier,plan\nu1,pro\nu2\n",
        headers={"Content-Type": "text/csv"},
    )
    assert mismatch.status_code == 422
    assert mismatch.json()["error"]["code"] == "csv_row_column_mismatch"
    assert "Row 3:" in mismatch.json()["error"]["message"]

    # 6. Missing row identifier (precise row number)
    missing_id = sandbox_client.post(
        "/cohort/csv",
        content=b"identifier,plan\nu1,pro\n  ,free\n",
        headers={"Content-Type": "text/csv"},
    )
    assert missing_id.status_code == 422
    assert missing_id.json()["error"]["code"] == "csv_missing_identifier"
    assert "Row 3:" in missing_id.json()["error"]["message"]

    # 7. Duplicate row identifier (precise row numbers & formula-escaped error token)
    dup_id = sandbox_client.post(
        "/cohort/csv",
        content=b"identifier,plan\n=evil,pro\nu2,free\n=evil,enterprise\n",
        headers={"Content-Type": "text/csv"},
    )
    assert dup_id.status_code == 422
    assert dup_id.json()["error"]["code"] == "csv_duplicate_identifier"
    assert "Row 4:" in dup_id.json()["error"]["message"]
    assert "row 2" in dup_id.json()["error"]["message"]
    assert "'=evil" in dup_id.json()["error"]["message"]

    # 8. Exceeds 2 MB max upload size
    oversized = b"identifier,plan\n" + (b"u1,pro\n" * ((CSV_MAX_BYTES // 7) + 200))
    too_big = sandbox_client.post(
        "/cohort/csv",
        content=oversized,
        headers={"Content-Type": "text/csv"},
    )
    assert too_big.status_code == 413
    assert too_big.json()["error"]["code"] == "payload_too_large"

    # 9. Exceeds 25,000 rows while staying under 2 MB
    rows_25001 = "identifier\n" + "".join(f"u{i}\n" for i in range(CSV_MAX_ROWS + 1))
    assert len(rows_25001.encode("utf-8")) < CSV_MAX_BYTES
    too_many_rows = sandbox_client.post(
        "/cohort/csv",
        content=rows_25001.encode("utf-8"),
        headers={"Content-Type": "text/csv"},
    )
    assert too_many_rows.status_code == 422
    assert too_many_rows.json()["error"]["code"] == "csv_too_many_rows"
    assert f"Row {CSV_MAX_ROWS + 2}:" in too_many_rows.json()["error"]["message"]

    # 10. NUL bytes rejected
    nul_res = sandbox_client.post(
        "/cohort/csv",
        content=b"identifier,plan\nu1,pro\x00\n",
        headers={"Content-Type": "text/csv"},
    )
    assert nul_res.status_code == 422
    assert nul_res.json()["error"]["code"] == "invalid_csv_format"


def test_expired_or_unknown_csv_cohort_id_returns_409() -> None:
    now = 100.0
    cfg = Settings(ALLOWED_ORIGINS=["http://localhost:3000"], RATE_LIMIT_PER_MINUTE=100)
    app = create_app(
        settings=cfg,
        snapshot_cache=SnapshotCache(),
        cohort_cache=CohortCache(ttl_seconds=10, clock=lambda: now),
    )
    client = TestClient(app)
    sid = client.post("/sync", json={"mode": "sandbox"}).json()["snapshot_id"]

    upload = client.post(
        "/cohort/csv",
        content=b"identifier,plan\nu1,enterprise\n",
        headers={"Content-Type": "text/csv"},
    )
    assert upload.status_code == 200
    cid = upload.json()["cohort_id"]

    # Unknown cohort_id -> 409 cohort_expired
    unknown = client.post(
        "/simulate",
        json={"snapshot_id": sid, "cohort": {"size": 100, "cohort_id": "missing-cohort"}},
    )
    assert unknown.status_code == 409
    assert unknown.json()["error"]["code"] == "cohort_expired"

    # Advance past TTL -> 409 cohort_expired
    now = 115.0
    expired = client.post(
        "/simulate",
        json={"snapshot_id": sid, "cohort": {"size": 100, "cohort_id": cid}},
    )
    assert expired.status_code == 409
    assert expired.json()["error"]["code"] == "cohort_expired"
