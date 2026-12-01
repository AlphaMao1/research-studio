"""Exercise the actual Stage 1 CLI and HTTP API against a disposable cache."""

import argparse
import hashlib
import json
import os
import socket
import subprocess
import sys
import sysconfig
import tempfile
import time
from pathlib import Path

import httpx


def check(condition, label, details=None):
    if not condition:
        raise AssertionError(f"{label} {json.dumps(details, ensure_ascii=False)}")
    print(f"PASS {label} {json.dumps(details, ensure_ascii=False)}", flush=True)


def fetch(client, dataset, symbol, start, end, **options):
    body = {
        "dataset": dataset,
        "instrument_id": symbol,
        "start": start,
        "end": end,
        "limit": 100,
        **options,
    }
    response = client.post("/api/v1/data/fetch", json=body)
    response.raise_for_status()
    data = response.json()
    check(
        data["rows"] and data["data_version"],
        f"{symbol} {dataset} {start}..{end}",
        {
            "rows": len(data["rows"]),
            "providers": data["provider_used"],
            "coverage": data["coverage"],
            "missing": data["missing"],
            "attempts": data["results"][0]["attempts"],
        },
    )
    return data


def query(client, **body):
    response = client.post("/api/v1/data/query", json=body)
    response.raise_for_status()
    return response.json()


def filed_document(client, cache, symbol, start, end, forms):
    response = client.post(
        "/api/v1/data/filings/list",
        json={
            "instrument_id": symbol,
            "start": start,
            "end": end,
            "forms": forms,
        },
    )
    response.raise_for_status()
    docs = response.json()["rows"]
    check(bool(docs), f"{symbol} filing list", {"count": len(docs), "forms": forms})
    release = docs[0]["release_id"]
    response = client.post(
        "/api/v1/data/filings/cache", json={"instrument_id": symbol, "release_id": release}
    )
    response.raise_for_status()
    result = response.json()
    document = cache / result["library_path"]
    check(
        document.is_file()
        and hashlib.sha256(document.read_bytes()).hexdigest() == result["library_sha256"],
        f"{symbol} original digest",
        {"release_id": release, "extension": document.suffix},
    )


def verify(client, cache, env):
    response = client.get("/api/v1/data/catalog")
    response.raise_for_status()
    catalog = response.json()
    check(
        set(catalog["markets"]) == {"CN", "US", "HK"}
        and catalog["providers"]["tiingo"] == "missing_key:TIINGO_API_KEY",
        "doctor and keyless US environment",
        {"edgar": catalog["providers"]["edgar"], "eia": catalog["providers"]["eia"]},
    )

    cn = fetch(client, "bars", "688008.SH", "2025-10-09", "2025-10-16", adjust="forward")
    check(
        all(
            row["currency"] == "CNY" and row.get("adjust") == "forward" and row["close"]
            for row in cn["rows"]
        ),
        "CN forward prices",
        cn["missing"],
    )
    next_window = fetch(client, "bars", "688008.SH", "2025-10-16", "2025-10-21", adjust="forward")
    check(next_window["rows"][0].get("close") is not None, "overlapping factor window")
    legacy = subprocess.run(
        [
            sys.executable,
            "-m",
            "research_data.cli",
            "query",
            "--input",
            "-",
            "--data-home",
            str(cache),
            "--profile",
            "personal_advanced",
        ],
        input=json.dumps({"dataset": "daily", "security_ids": ["CN:SH:688008"]}),
        env=env,
        capture_output=True,
        encoding="utf-8",
        check=True,
        timeout=25,
    )
    result = json.loads(legacy.stdout)
    check(
        result["interface"] == "financial-data/2"
        and result["metadata"]["profile_mapped"]
        and bool(result["result"]["companies"][0]["rows"]),
        "legacy CLI reads API cache",
    )

    cn_facts = fetch(client, "facts", "688008.SH", "2025-04-01", "2025-09-30")
    quarterly = query(
        client,
        instrument_id="688008.SH",
        section="quarterly",
        fields=["revenue", "total_assets"],
        start="2025-06-30",
        end="2025-06-30",
    )
    check(
        any(
            row["metric_id"] == "revenue" and row["measure_kind"] == "Q_flow" and row["value"] is not None
            for row in quarterly["rows"]
        )
        and any(
            row["metric_id"] == "total_assets"
            and row["period_start"] is None
            and row["measure_kind"] == "point_balance"
            for row in quarterly["rows"]
        ),
        "CN cumulative difference and instant balance",
        {"providers": cn_facts["provider_used"]},
    )

    bj = fetch(client, "bars", "837023.BJ", "2025-09-29", "2025-10-13")
    check(
        all(row["instrument_id"] == "CN.BJ.920123" for row in bj["rows"])
        and min(row["session_date"] for row in bj["rows"])
        < "2025-10-09"
        <= max(row["session_date"] for row in bj["rows"]),
        "BSE bars through the code change",
        bj["missing"],
    )
    identity = client.get("/api/v1/data/instruments", params={"q": "837023"}).json()["instruments"][0]
    check(
        [alias["code"] for alias in identity["vendor_aliases"]] == ["837023", "920123"],
        "BSE alias identity",
    )
    demo = fetch(client, "bars", "837023.BJ", "2025-09-29", "2025-10-13", profile="free_demo")
    check(
        demo["provider_used"] in (["eastmoney"], ["sina"])
        and [row["session_date"] for row in demo["rows"]] == [row["session_date"] for row in bj["rows"]],
        "BSE free_demo fallback and cutover coverage",
    )

    us = fetch(client, "bars", "NVDA", "2025-10-09", "2025-10-16")
    check(
        all(row["currency"] == "USD" and row["provider"] != "tiingo" for row in us["rows"]),
        "NVDA keyless bars",
    )
    fetch(client, "facts", "NVDA", "2025-01-01", "2025-05-01")
    yearly = query(
        client,
        instrument_id="NVDA",
        section="annual",
        fields=["revenue"],
        start="2025-01-01",
        end="2025-02-12",
    )
    check(
        any(
            row["period_end"] == "2025-01-26"
            and row["fiscal_year"] == 2025
            and row["measure_kind"] == "FY_flow"
            and row["accepted_at"]
            for row in yearly["rows"]
        ),
        "NVDA non-calendar annual period and acceptance timestamp",
    )
    early = query(
        client,
        instrument_id="NVDA",
        section="quarterly",
        fields=["revenue"],
        pit_mode="as_filed",
        as_of="2025-05-27T23:59:00Z",
        start="2025-04-27",
        end="2025-04-27",
    )
    later = query(
        client,
        instrument_id="NVDA",
        section="quarterly",
        fields=["revenue"],
        pit_mode="as_filed",
        as_of="2025-05-30T00:00:00Z",
        start="2025-04-27",
        end="2025-04-27",
    )
    check(
        not early["rows"]
        and any(row["value"] is not None and row["fiscal_period"] == "Q1" for row in later["rows"]),
        "NVDA original filing cutoff",
    )

    hk = fetch(client, "bars", "00700.HK", "2025-10-09", "2025-10-16")
    tencent = fetch(client, "facts", "00700.HK", "2025-06-01", "2025-06-30")
    check(
        all(row["currency"] == "HKD" for row in hk["rows"])
        and any(row["currency"] == "CNY" and row["metric_id"] == "revenue" for row in tencent["rows"]),
        "Tencent HKD trading and CNY statements",
    )

    fetch(client, "facts", "00016.HK", "2024-06-01", "2025-12-31")
    h2 = query(
        client,
        instrument_id="00016.HK",
        section="half_year",
        fields=["revenue"],
        start="2025-06-30",
        end="2025-06-30",
    )
    ttm = query(
        client,
        instrument_id="00016.HK",
        section="ttm",
        fields=["revenue"],
        start="2025-12-31",
        end="2025-12-31",
    )
    q = query(
        client,
        instrument_id="00016.HK",
        section="quarterly",
        fields=["revenue"],
        start="2025-09-30",
        end="2025-09-30",
    )
    q3 = query(
        client,
        instrument_id="00016.HK",
        section="quarterly",
        fields=["revenue"],
        start="2026-03-31",
        end="2026-03-31",
    )
    check(
        any(row["measure_kind"] == "H2_flow" and row["value"] is not None for row in h2["rows"])
        and any(row["measure_kind"] == "TTM" and row["value"] is not None for row in ttm["rows"])
        and all(
            any(row["reason"] == "not_reported" and row["value"] is None for row in result["rows"])
            for result in (q, q3)
        ),
        "HK non-calendar semi-annual H2, interim TTM and undisclosed quarters (00016.HK)",
        {
            "h2": [r["value"] for r in h2["rows"]],
            "ttm": [r["value"] for r in ttm["rows"]],
            "q": q["missing"],
        },
    )

    filed_document(client, cache, "688008.SH", "2025-10-24", "2025-11-03", ["Q3"])
    filed_document(client, cache, "00823.HK", "2025-11-18", "2025-11-24", ["H1"])
    filed_document(client, cache, "NVDA", "2025-05-25", "2025-05-30", ["10-Q"])
    manifests = list((cache / "market" / "manifests").glob("*.json"))
    check(
        bool(manifests)
        and all(
            hashlib.sha256((cache / "market" / part["path"]).read_bytes()).hexdigest() == part["sha256"]
            for path in manifests
            for part in json.loads(path.read_text(encoding="utf-8"))["partitions"]
        )
        and not list(cache.rglob("*.duckdb")),
        "immutable Parquet, manifest checksums and memory-only DuckDB",
        {"manifests": len(manifests)},
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--temp-parent", type=Path)
    args = parser.parse_args()
    env = os.environ.copy()
    env.pop("TIINGO_API_KEY", None)
    env.pop("FINNHUB_API_KEY", None)
    with tempfile.TemporaryDirectory(prefix="verify-research-studio-", dir=args.temp_parent) as scratch:
        cache = Path(scratch)
        with socket.socket() as port_socket:
            port_socket.bind(("127.0.0.1", 0))
            port = port_socket.getsockname()[1]
        with (cache / "server.log").open("w", encoding="utf-8") as log:
            server = subprocess.Popen(
                [
                    sys._base_executable,
                    "-c",
                    (
                        "import site, sys; site.addsitedir(sys.argv.pop(1)); "
                        "from studio_core.cli import main; main()"
                    ),
                    sysconfig.get_path("purelib"),
                    "serve",
                    "--port",
                    str(port),
                    "--cache-dir",
                    scratch,
                ],
                env=env,
                stdout=log,
                stderr=subprocess.STDOUT,
            )
            try:
                with httpx.Client(
                    base_url=f"http://127.0.0.1:{port}", timeout=240, trust_env=False
                ) as client:
                    for _ in range(100):
                        if server.poll() is not None:
                            raise RuntimeError((cache / "server.log").read_text(encoding="utf-8"))
                        try:
                            if client.get("/api/v1/data/catalog", timeout=1).is_success:
                                break
                        except (httpx.ConnectError, httpx.ConnectTimeout):
                            time.sleep(0.1)
                    else:
                        raise RuntimeError("verification_server_not_ready")
                    verify(client, cache, env)
            finally:
                if server.poll() is None:
                    server.terminate()
                    try:
                        server.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        server.kill()
                        server.wait(timeout=10)
    check(not cache.exists() and server.poll() is not None, "isolated cache and service removed")


if __name__ == "__main__":
    main()
