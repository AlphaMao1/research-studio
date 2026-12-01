import asyncio
import hashlib
import json
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal

import httpx
from research_data.finance import fact
from research_data.storage import Cache, now
from studio_core.api import create_app
from studio_core.cli import main
from studio_core.workspace import Workspace, WorkspaceError


class HttpClient:
    def __init__(self, app):
        self.transport = httpx.ASGITransport(app=app)

    def __enter__(self):
        return self

    def __exit__(self, *_):
        pass

    def __getattr__(self, method):
        def request(path, **kwargs):
            async def send():
                async with httpx.AsyncClient(
                    transport=self.transport, base_url="http://studio.test"
                ) as client:
                    return await client.request(method.upper(), path, **kwargs)

            return asyncio.run(send())

        return request


def test_plain_markdown_project_and_missing_views_are_valid_drafts(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("RESEARCH_WORKSPACE_DIR", str(tmp_path))
    workspace = Workspace()
    manifest = workspace.init({"slug": "topic", "title": "定性研究", "stance": {"direction": "watch"}})
    project = workspace.project(manifest.content["project_id"])
    document = '# 判断\n\n::chart{ref="later"}\n\n    ::table{ref="code"}\n'
    project.put("research/overview.md", document)
    assert {path.name for path in project.root.iterdir()} == {"project.json", "research", ".studio.lock"}

    with HttpClient(create_app(tmp_path / "cache", tmp_path)) as api:
        show = api.get("/api/v1/projects/topic")
        assert show.json()["assets"]["project"][0]["etag"] == manifest.etag
        assert show.json()["assets"]["models"] == []
        assert show.json()["project"]["stance"] == {"direction": "watch"}
        resolved = api.post("/api/v1/projects/topic/views/resolve", json={"doc_slug": "overview"}).json()
        assert len(resolved["views"]) == 1 and resolved["diagnostics"][0]["code"] == "asset_not_found"
        assert api.get("/api/v1/projects/topic/assets/research/overview.md").json()["content"] == document

    assert main(["project", "show", "topic"]) == 0
    assert json.loads(capsys.readouterr().out)["project"]["slug"] == "topic"


def test_cache_import_row_dimensions_citations_and_range(tmp_path):
    cache = Cache(tmp_path / "cache")
    facts = [
        fact(
            "US.NVDA",
            metric,
            metric,
            start="2024-01-01",
            end="2024-12-31",
            year=2024,
            slot=4,
            kind=kind,
            value=Decimal(value),
            currency="USD",
            provider="sample",
            release_id="sample:1",
            public_at=now(),
        )
        for metric, kind, value in (("revenue", "FY_flow", 100), ("cash", "point_balance", 20))
    ]
    cache.update("facts", "US.NVDA", facts, "2024-01-01", "2024-12-31", [])
    original = b"%PDF-1.7\noriginal filing bytes"
    library = cache.put_document(original, "pdf")
    prefix = "/api/v1/projects/issuer"
    with HttpClient(create_app(cache.root, tmp_path / "workspace")) as api:
        assert api.post("/api/v1/projects", json={"slug": "issuer"}).status_code == 201
        source = api.post(
            prefix + "/sources",
            json={
                "source_id": "annual",
                "title": "Filing",
                "type": "filing",
                **library,
                "anchors": [
                    {
                        "anchor_id": "revenue",
                        "label": "Revenue",
                        "pdf_page": {"printed": 4, "pdf": 7},
                        "quote": "Revenue was 100.",
                    }
                ],
            },
        )
        assert source.status_code == 201
        path = prefix + "/sources/annual/file"
        response = api.get(path, headers={"Range": "bytes=0-7"})
        assert response.status_code == 206
        assert response.content == original[:8]
        assert response.headers["content-range"] == f"bytes 0-7/{len(original)}"
        assert response.headers["etag"] == f'"{hashlib.sha256(original).hexdigest()}"'
        assert api.get(path, headers={"Range": "bytes=1000-2000"}).status_code == 416
        assert api.get(path).content == original

        result = api.post(
            prefix + "/tables/import",
            json={
                "table_id": "financials",
                "query": {"dataset": "facts", "instrument_id": "NVDA"},
                "source_refs": ["annual#revenue"],
            },
        )
        assert result.status_code == 201, result.text
        metadata = result.json()["content"]["metadata"]
        assert metadata["data_version"] == cache.manifest("facts", "US.NVDA")["data_version"]
        assert metadata["row_dimensions"]["measure_kind"] == "measure_kind"
        assert "value" in metadata["row_dimension_columns"]
        query = api.post(
            prefix + "/tables/financials/query",
            json={
                "filters": {"metric_id": "revenue"},
                "columns": ["value", "measure_kind"],
                "limit": 1,
            },
        )
        assert query.json()["rows"] == [{"value": 100, "measure_kind": "FY_flow"}]
        assert query.headers["etag"] == result.headers["etag"]
        chart = api.put(
            prefix + "/assets/research/charts/financials.json",
            json={
                "content": {
                    "chart_type": "bar",
                    "source": {"table_ref": "financials"},
                    "x": "metric_id",
                    "y": "value",
                },
            },
        )
        assert chart.status_code == 200
        resolved = api.post(
            prefix + "/views/resolve",
            json={
                "markdown": (
                    '[@source:annual#revenue]\n'
                    '::table{ref="financials" columns="metric_id,value"}\n'
                    '::chart{ref="financials"}\n```md\n::chart{ref="ignored"}\n```'
                )
            },
        ).json()
        assert resolved["diagnostics"] == []
        assert len(resolved["views"]) == 2 and len(resolved["citations"]) == 1
        assert resolved["views"][1]["data"]["table"]["total"] == 2
        assert resolved["citations"][0]["anchor"]["pdf_page"]["pdf"] == 7


def test_etag_protects_cross_writer_edits_and_covers_both_table_files(tmp_path, capsys):
    workspace = Workspace(tmp_path)
    workspace.init({"slug": "topic"})
    project = workspace.project("topic")
    aid = "research/tables/peers.csv"
    initial = project.put(aid, {"csv": "peer\na\n", "metadata": {"title": "Peers"}})
    prefix = f"/api/v1/projects/topic/assets/{aid}"
    with HttpClient(create_app(workspace_dir=tmp_path)) as api:
        got = api.get(prefix)
        assert got.headers["etag"] == f'"{initial.etag}"'
        first = api.put(
            prefix,
            json={"content": {"csv": "peer\na\n", "metadata": {"title": "New"}}},
            headers={"If-Match": got.headers["etag"]},
        )
        assert first.headers["etag"] != got.headers["etag"]
        stale = api.put(
            prefix, json={"content": got.json()["content"]}, headers={"If-Match": got.headers["etag"]}
        )
        assert stale.status_code == 412
        assert stale.json()["latest"] == first.json()
        assert stale.headers["etag"] == first.headers["etag"]
        assert api.delete(prefix, headers={"If-Match": got.headers["etag"]}).status_code == 412

    args = [
        "asset",
        "delete",
        "topic",
        aid,
        "--workspace-dir",
        str(tmp_path),
        "--expected-etag",
        initial.etag,
    ]
    assert main(args) == 3
    assert json.loads(capsys.readouterr().err)["etag"] == first.json()["etag"]

    def replace(title):
        try:
            return project.put(
                aid, {"csv": "peer\nb\n", "metadata": {"title": title}}, expected_etag=first.json()["etag"]
            ).etag
        except WorkspaceError as exc:
            return exc.status

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(replace, ["one", "two"]))
    assert results.count(412) == 1 and project.get(aid).etag in results


def test_sse_notifies_durable_changes_and_ignores_duplicate_and_temporary_events(tmp_path):
    workspace = Workspace(tmp_path)
    workspace.init({"slug": "topic"})
    project = workspace.project("topic")
    app = create_app(workspace_dir=tmp_path)

    async def exercise():
        messages = asyncio.Queue()
        incoming = deque([{"type": "http.request", "body": b"", "more_body": False}])
        disconnect = asyncio.Event()

        async def receive():
            if incoming:
                return incoming.popleft()
            await disconnect.wait()
            return {"type": "http.disconnect"}

        path = "/api/v1/projects/topic/events"
        scope = {
            "type": "http",
            "asgi": {"spec_version": "2.3"},
            "method": "GET",
            "path": path,
            "raw_path": path.encode(),
            "headers": [],
            "query_string": b"",
            "scheme": "http",
        }
        server = asyncio.create_task(app(scope, receive, messages.put))

        async def next_change():
            while True:
                message = await messages.get()
                body = message.get("body", b"").decode()
                if "data:" in body:
                    return json.loads(body.split("data: ", 1)[1])

        try:
            start = await asyncio.wait_for(messages.get(), 3)
            assert start["status"] == 200
            assert any(
                b"text/event-stream" in value for key, value in start["headers"] if key == b"content-type"
            )
            assert b"keepalive" in (await asyncio.wait_for(messages.get(), 3))["body"]
            aid = "research/notes.md"
            asset = project.put(aid, "## One\n")
            event = await asyncio.wait_for(next_change(), 5)
            assert event["seq"] == 1 and event["changed_assets"] == [aid]
            assert event["etags"] == {aid: asset.etag} and event["timestamp"]
            (project.root / aid).write_text("## One\n", encoding="utf-8", newline="\n")
            (project.root / "research" / ".editor.tmp").write_text("temp", encoding="utf-8")
            try:
                await asyncio.wait_for(next_change(), 0.5)
            except TimeoutError:
                pass
            else:
                raise AssertionError("unchanged bytes or a temp file emitted a change")
            project.delete(aid, asset.etag)
            removed = await asyncio.wait_for(next_change(), 5)
            assert removed["seq"] == 2 and removed["etags"] == {aid: None}
        finally:
            disconnect.set()
            await asyncio.wait_for(server, 5)

    asyncio.run(exercise())


def test_project_api_cors_and_openapi_project_paths(tmp_path):
    app = create_app(workspace_dir=tmp_path)
    paths = {
        path.removeprefix("/api/v1/projects")
        for path in app.openapi()["paths"]
        if path.startswith("/api/v1/projects")
    }
    assert {
        "",
        "/{pid}",
        "/{pid}/assets/{aid}",
        "/{pid}/tables/import",
        "/{pid}/tables/{tid}/query",
        "/{pid}/sources",
        "/{pid}/sources/{sid}/file",
        "/{pid}/models/{mid}/run",
        "/{pid}/models/{mid}/compare",
        "/{pid}/models/{mid}/snapshots",
        "/{pid}/views/resolve",
        "/{pid}/events",
    } <= paths
    with HttpClient(app) as api:
        response = api.options(
            "/api/v1/projects/topic/assets/research/x.md",
            headers={
                "Origin": "http://localhost:5173",
                "Access-Control-Request-Method": "PUT",
                "Access-Control-Request-Headers": "if-match,content-type",
            },
        )
        assert response.status_code == 200
        assert response.headers["access-control-allow-origin"] == "http://localhost:5173"


def test_editor_incomplete_json_conflict_uses_current_raw_hash(tmp_path):
    workspace = Workspace(tmp_path)
    workspace.init({"slug": "topic"})
    project = workspace.project("topic")
    aid = "research/charts/draft.json"
    initial = project.put(aid, {"chart_type": "bar"})
    raw = b'{"chart_type":'
    (project.root / aid).write_bytes(raw)
    prefix = f"/api/v1/projects/topic/assets/{aid}"
    with HttpClient(create_app(workspace_dir=tmp_path)) as api:
        updated = {"content": {"chart_type": "line"}}
        stale = api.put(prefix, json=updated, headers={"If-Match": initial.etag})
        tag = hashlib.sha256(raw).hexdigest()
        assert stale.status_code == 412
        assert stale.json()["latest"]["content"] == raw.decode()
        assert stale.json()["etag"] == tag
        assert api.put(prefix, json=updated, headers={"If-Match": tag}).status_code == 200


def test_segment_import_retains_monetary_metadata_for_model_inputs(tmp_path):
    cache = Cache(tmp_path / "cache")
    cache.update(
        "segments",
        "CN.SH.688008",
        [
            {
                "period_end": "2025-12-31",
                "category": "product",
                "segment": "chip",
                "revenue": Decimal(500),
                "cost": Decimal(300),
                "revenue_fraction": Decimal("0.8"),
                "currency": "CNY",
                "unit": "CNY",
                "provider": "sample",
                "issuer_id": "CN.SH.688008",
                "release_id": "sample:segments",
            }
        ],
        "2025-01-01",
        "2025-12-31",
        [],
    )
    prefix = "/api/v1/projects/company"
    with HttpClient(create_app(cache.root, tmp_path / "workspace")) as api:
        assert api.post("/api/v1/projects", json={"slug": "company"}).is_success
        imported = api.post(
            prefix + "/tables/import",
            json={
                "table_id": "segments",
                "query": {"dataset": "segments", "instrument_id": "688008.SH"},
            },
        )
        assert imported.status_code == 201, imported.text
        meta = imported.json()["content"]["metadata"]
        assert {"revenue", "cost"} <= set(meta["row_dimension_columns"])
        assert next(c for c in meta["columns"] if c["col_id"] == "revenue_fraction")["unit"] == "ratio"
        draft = {
            "inputs": [
                {"id": "sales", "table_ref": "segments", "value_column": "revenue"},
                {"id": "cost", "table_ref": "segments", "value_column": "cost"},
            ],
            "nodes": [{"id": "spread", "expression": "sales - cost", "currency": "CNY"}],
        }
        assert api.put(prefix + "/assets/models/operating/model.json", json={"content": draft}).is_success
        run = api.post(prefix + "/models/operating/run", json={})
        assert run.status_code == 200, run.text
        assert run.json()["outputs"]["spread"]["value"] == 200
