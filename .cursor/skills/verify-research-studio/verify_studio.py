"""Drive two project shapes through the installed CLI and a disposable loopback server."""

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
from decimal import Decimal
from pathlib import Path

import httpx
from research_data.finance import fact
from research_data.storage import Cache

API = "/api/v1/projects"
# Launch the real console entry point without leaving a Windows venv redirector process behind.
CLI = [
    sys._base_executable,
    "-c",
    "import site,sys; site.addsitedir(sys.argv.pop(1)); from studio_core.cli import main; sys.exit(main())",
    sysconfig.get_path("purelib"),
]


def check(ok, message):
    if not ok:
        raise AssertionError(message)
    print(f"PASS {message}", flush=True)


def response(client, method, path, payload=None, **kwargs):
    result = client.request(method, path, json=payload, **kwargs)
    result.raise_for_status()
    return result.json()


def doctor(client, server):
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        if server.poll() is not None:
            raise RuntimeError("Studio exited before the doctor request")
        try:
            if (
                client.get(API, timeout=1).is_success
                and client.get("/api/v1/data/catalog", timeout=1).is_success
            ):
                return
        except (httpx.ConnectError, httpx.ConnectTimeout):
            time.sleep(0.1)
    raise RuntimeError("Studio local API failed its doctor check")


def cli(env, *args, request=None, exit_code=0):
    if request is not None:
        args = (*args, "--file", "-")
        data = json.dumps(request, ensure_ascii=False) if not isinstance(request, str) else request
    else:
        data = None
    run = subprocess.run(
        [*CLI, *args],
        input=data.encode("utf-8") if data is not None else None,
        env=env,
        capture_output=True,
        timeout=20,
        check=False,
    )
    if run.returncode != exit_code:
        raise RuntimeError(f"{args}: {run.returncode}\n{run.stdout}\n{run.stderr}")
    return json.loads(run.stderr if exit_code else run.stdout)


def put(env, pid, aid, content, *args):
    return cli(env, "asset", "put", pid, aid, *args, request=content)


def verify_topic(client, env, library, original):
    pid = "liquid-cooling"
    path = f"{API}/{pid}"
    cli(env, "project", "init", pid, "--title", "液冷行业对比")
    doc = "research/overview.md"
    put(env, pid, doc, "# 冷板方案对比\n\n供应链可维护性是当前判断的主要变量。\n")
    show = response(client, "GET", path)
    check(
        not show["assets"]["models"] and len(show["assets"]["research"]) == 1, "Markdown-only project loads"
    )

    aid = "research/tables/peers.csv"
    table = {
        "csv": "peer,products,published_capacity\nColdLoop,2,140\nThermalPath,3,210\n",
        "metadata": {
            "title": "Peer comparison",
            "columns": [
                {"col_id": "peer", "label": "Company", "dtype": "string"},
                {"col_id": "products", "label": "Products", "dtype": "integer", "unit": "number"},
                {"col_id": "published_capacity", "label": "Capacity", "dtype": "number", "unit": "kW"},
            ],
        },
    }
    first = put(env, pid, aid, table)
    rows = cli(env, "table", "rows", pid, "peers", "--filters", '{"peer":"ColdLoop"}')
    check(rows["total"] == 1 and rows["rows"][0]["published_capacity"] == 140, "comparison table filters")
    chart = {
        "chart_type": "bar",
        "table_ref": "peers",
        "x": "peer",
        "y": "published_capacity",
        "direct_labels": True,
        "subtitle": "Illustrative published capacity",
    }
    put(env, pid, "research/charts/capacity.json", chart)
    cli(
        env,
        "source",
        "add",
        pid,
        "catalog",
        request={
            "title": "Product catalog fixture",
            "type": "report",
            **library,
            "anchors": [
                {"anchor_id": "capacity", "pdf_page": {"printed": 2, "pdf": 3}, "quote": "Capacity 140 kW"}
            ],
        },
    )
    range_response = client.get(f"{path}/sources/catalog/file", headers={"Range": "bytes=0-7"})
    check(
        range_response.status_code == 206
        and range_response.content == original[:8]
        and range_response.headers["content-range"] == f"bytes 0-7/{len(original)}",
        "original file Range",
    )
    markdown = (
        "# 冷板方案对比\n\n[@source:catalog#capacity]\n\n"
        '::table{ref="peers" columns="peer,published_capacity"}\n::chart{ref="capacity"}\n'
    )
    with client.stream("GET", path + "/events") as events:
        events.raise_for_status()
        lines = events.iter_lines()
        if next(lines) != ": keepalive":
            raise AssertionError("SSE subscription did not send its initial keepalive")
        updated = put(env, pid, doc, markdown)
        event = next(json.loads(line.removeprefix("data: ")) for line in lines if line.startswith("data: "))
    check(
        event["changed_assets"] == [doc]
        and event["etags"][doc] == updated["etag"] == hashlib.sha256(markdown.encode()).hexdigest()
        and cli(env, "asset", "get", pid, doc) == updated,
        "SSE propagates CLI edits",
    )

    table["metadata"]["title"] = "Updated comparison"
    latest = response(
        client,
        "PUT",
        f"{path}/assets/{aid}",
        {"content": table},
        headers={"If-Match": f'"{first["etag"]}"'},
    )
    stale = client.put(
        f"{path}/assets/{aid}", json={"content": table}, headers={"If-Match": f'"{first["etag"]}"'}
    )
    cli_stale = cli(env, "asset", "delete", pid, aid, "--expected-etag", first["etag"], exit_code=3)
    check(
        stale.status_code == 412
        and stale.json()["latest"] == latest
        and cli_stale["etag"] == latest["etag"],
        "HTTP and CLI protect concurrent table edits",
    )
    resolved = cli(env, "view", "resolve", pid, "overview")
    check(
        not resolved["diagnostics"]
        and len(resolved["views"]) == 2
        and resolved["citations"][0]["anchor"]["anchor_id"] == "capacity",
        "chart, table and evidence resolve",
    )


def seed_cache(root):
    cache = Cache(root)
    rows = [
        fact(
            "US.NVDA",
            metric,
            metric,
            start="2025-01-01",
            end="2025-12-31",
            year=2025,
            slot=4,
            kind=kind,
            value=Decimal(value),
            currency="USD",
            provider="verification_fixture",
            release_id="fixture:2025",
            public_at="2026-03-01T00:00:00+00:00",
        )
        for metric, kind, value in (("revenue", "FY_flow", 120), ("cash", "point_balance", 25))
    ]
    manifest = cache.update("facts", "US.NVDA", rows, "2025-01-01", "2025-12-31", [])
    original = b"%PDF-1.7\nverification filing byte fixture\n"
    return manifest["data_version"], cache.put_document(original, "pdf"), original


def verify_company(client, env, version):
    pid, mid = "accelerator-company", "operating"
    path = f"{API}/{pid}"
    cli(
        env,
        "project",
        "init",
        pid,
        request={"stance": {"direction": "watch", "rationale": "Margin sensitivity"}},
    )
    raw = cli(
        env,
        "table",
        "import",
        pid,
        "actuals",
        request={
            "query": {
                "dataset": "facts",
                "instrument_id": "NVDA",
                "start": "2025-01-01",
                "end": "2025-12-31",
            }
        },
    )
    metadata = raw["content"]["metadata"]
    check(
        metadata["data_version"] == version
        and metadata["row_dimensions"]["measure_kind"] == "measure_kind",
        "cached filing import preserves version and row-level accounting basis",
    )
    put(
        env,
        pid,
        f"models/{mid}/model.json",
        {
            "calendar": {"period_ids": ["2026E", "2027E"]},
            "inputs": [
                {
                    "id": "revenue_0",
                    "table_ref": "actuals",
                    "value_column": "value",
                    "filters": {"metric_id": "revenue", "measure_kind": "FY_flow"},
                },
                {
                    "id": "cash_0",
                    "table_ref": "actuals",
                    "value_column": "value",
                    "filters": {"metric_id": "cash", "measure_kind": "point_balance"},
                },
            ],
            "assumptions": [
                {
                    "id": "growth_rate",
                    "default_value": 10,
                    "unit": "%",
                    "stance_kind": "working_assumption",
                    "rationale": "Capacity ramps",
                    "falsifier": "Orders slow",
                    "range_hint": {"min": 0, "max": 25},
                },
                {
                    "id": "cash_margin",
                    "default_value": 20,
                    "unit": "%",
                    "stance_kind": "judgment",
                    "rationale": "Operating leverage",
                },
            ],
            "nodes": [
                {
                    "id": "revenue",
                    "expression": "lag(revenue, 1, initial=revenue_0) * (1 + growth_rate)",
                    "currency": "USD",
                    "kind": "series",
                },
                {
                    "id": "free_cash_flow",
                    "expression": "revenue * cash_margin",
                    "currency": "USD",
                    "kind": "series",
                },
                {
                    "id": "cash_close",
                    "expression": "lag(cash_close, 1, initial=cash_0) + free_cash_flow",
                    "currency": "USD",
                    "kind": "series",
                    "chart_role": "balance",
                },
            ],
            "views": [{"id": "cash_trend", "chart_type": "line", "outputs": ["cash_close"]}],
        },
    )
    scenario = f"models/{mid}/scenarios/upside.json"
    put(env, pid, scenario, {"overrides": {"growth_rate": 20}, "narrative": "Faster commissioning"})
    scenario_before = cli(env, "asset", "get", pid, scenario)
    live = response(
        client,
        "POST",
        f"{path}/models/{mid}/run",
        {
            "scenario_id": "upside",
            "overrides": {"cash_margin": 25},
            "waterfall": ["free_cash_flow"],
            "sensitivity": {
                "node_id": "revenue",
                "period_id": "2026E",
                "x": {"assumption_id": "growth_rate", "values": [10, 20]},
                "y": {"assumption_id": "cash_margin", "values": [20, 25]},
            },
        },
    )
    check(
        live["diagnostics"] == []
        and live["outputs"]["cash_close"]["value"]["2027E"] == 104.2
        and live["sensitivity"]["matrix"] == [[132, 144], [132, 144]]
        and live["waterfall"]["free_cash_flow"]["periods"][0]["end"] == 36
        and cli(env, "asset", "get", pid, scenario)["etag"] == scenario_before["etag"],
        "temporary override, recurrence, sensitivity and product bridge",
    )
    comparison = cli(env, "model", "compare", pid, mid, "base", "upside")
    check(
        comparison["output_differences"]["revenue"]["2027E"]["delta_from_first"] == [0, 27.6]
        and comparison["narrative_comparison"][1]["narrative"] == "Faster commissioning",
        "scenario compare",
    )

    snap = response(
        client,
        "POST",
        f"{path}/models/{mid}/snapshots",
        {"snapshot_id": "review", "run": live, "outputs": ["cash_close"]},
    )
    check(
        snap["content"]["input_hashes"] == live["input_hashes"]
        and snap["content"]["run_id"] == live["run_id"],
        "pin preserves the exact run and input hashes",
    )
    put(env, pid, scenario, {"overrides": {"growth_rate": 25}}, "--expected-etag", scenario_before["etag"])
    put(
        env,
        pid,
        "research/overview.md",
        "# Operating thesis\n\n"
        '::model-view{ref="snap:operating/review#cash_trend"}\n'
        '::model-view{ref="operating#cash_close" scenario="upside"}\n',
    )
    resolved = response(client, "POST", path + "/views/resolve", {"doc_slug": "overview"})
    frozen, current = [view["data"] for view in resolved["views"]]
    check(
        not resolved["diagnostics"]
        and frozen["outputs"]["cash_close"]["value"]["2027E"] == 104.2
        and current["output"]["value"]["2027E"] == 92.5,
        "pinned view survives scenario changes",
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--temp-parent", type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="verify-studio-core-", dir=args.temp_parent) as scratch:
        root = Path(scratch)
        env = {
            **os.environ,
            "RESEARCH_WORKSPACE_DIR": str(root / "workspace"),
            "RESEARCH_CACHE_DIR": str(root / "cache"),
            "PYTHONUTF8": "1",
        }
        version, library, original = seed_cache(root / "cache")
        with socket.socket() as port_socket:
            port_socket.bind(("127.0.0.1", 0))
            port = port_socket.getsockname()[1]
        log_path = root / "server.log"
        with log_path.open("w", encoding="utf-8") as log:
            server = subprocess.Popen(
                [*CLI, "serve", "--port", str(port)], env=env, stdout=log, stderr=subprocess.STDOUT
            )
            try:
                with httpx.Client(
                    base_url=f"http://127.0.0.1:{port}", timeout=8, trust_env=False
                ) as client:
                    doctor(client, server)
                    verify_topic(client, env, library, original)
                    verify_company(client, env, version)
            except Exception:
                print(log_path.read_text(encoding="utf-8"), file=sys.stderr)
                raise
            finally:
                if server.poll() is None:
                    server.terminate()
                    try:
                        server.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        server.kill()
                        server.wait(timeout=5)
    check(not root.exists() and server.poll() is not None, "isolated workspace, cache and server removed")


if __name__ == "__main__":
    main()
