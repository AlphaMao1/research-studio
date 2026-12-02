"""Contract tests for MCP allowlist, loopback security and human-sovereignty boundaries."""

import asyncio
import hashlib
import json
import shutil
from pathlib import Path

import httpx
import pytest
from studio_core.api import create_app

REPO_ROOT = Path(__file__).resolve().parents[1]
EXAMPLES_WS = REPO_ROOT / "examples" / "workspace"
EXAMPLES_CACHE = REPO_ROOT / "examples" / "cache"

PID = "anthropic-s1"
PREFIX = f"/api/v1/projects/{PID}"
MODEL_ID = "operating_cash_valuation"
PENDING_ROUND = "r01_commitment_wall_stress_test"
PENDING_ITEM = "it_model_commitment_floor"
NEW_ROUND = "r99_contract_probe"
BELIEF_ASSET = "ledger/beliefs/b_claude_code_dual_engine.json"
THREAD_ASSET = f"threads/{PENDING_ROUND}/notes.md"

ALLOWLIST = {
    "studio_status",
    "studio_list_projects",
    "studio_get_focus",
    "studio_get_project",
    "studio_read_asset",
    "studio_thread_open",
    "studio_thread_save_notes",
    "studio_thread_submit_proposal",
    "studio_thread_status",
    "studio_model_inspect",
    "studio_model_diff",
}
FORBIDDEN_NAME_PARTS = ("ledger", "belief", "annotation", "review", "undo", "promote", "put_asset")
VERSIONS = {"Accept": "application/json, text/event-stream", "MCP-Protocol-Version": "2025-06-18"}


class LocalAPI:
    def __init__(self, app):
        self.transport = httpx.ASGITransport(app=app)

    def request(self, method, path, **kwargs):
        async def send():
            async with httpx.AsyncClient(
                transport=self.transport, base_url="http://127.0.0.1:8765"
            ) as client:
                return await client.request(method, path, **kwargs)

        return asyncio.run(send())

    def get(self, path, **kwargs):
        return self.request("GET", path, **kwargs)

    def post(self, path, **kwargs):
        return self.request("POST", path, **kwargs)

    def put(self, path, **kwargs):
        return self.request("PUT", path, **kwargs)

    def delete(self, path, **kwargs):
        return self.request("DELETE", path, **kwargs)


def _digest_tree(root: Path) -> dict[str, str]:
    return {
        path.relative_to(root).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in sorted(root.rglob("*"))
        if path.is_file()
    }


def _rpc(client, method, params=None, *, request_id="req", headers=None):
    envelope = {"jsonrpc": "2.0", "method": method}
    if params is not None:
        envelope["params"] = params
    if request_id is not None:
        envelope["id"] = request_id
    return client.post("/mcp", json=envelope, headers=headers)


def _call(client, name, *, error=False, **arguments):
    response = _rpc(client, "tools/call", {"name": name, "arguments": arguments}, headers=VERSIONS)
    assert response.status_code == 200, response.text
    result = response.json()["result"]
    assert result["isError"] is error, result
    return json.loads(result["content"][0]["text"])


@pytest.fixture
def sandbox(tmp_path):
    workspace = tmp_path / "workspace"
    cache = tmp_path / "cache"
    shutil.copytree(EXAMPLES_WS, workspace)
    shutil.copytree(EXAMPLES_CACHE, cache)
    client = LocalAPI(create_app(cache_dir=cache, workspace_dir=workspace))
    return client, workspace / "projects" / PID, workspace, cache


def test_tools_list_is_exact_eleven_tool_allowlist_without_ledger_or_model_writes(sandbox):
    client = sandbox[0]
    response = _rpc(client, "tools/list", headers=VERSIONS)
    tools = response.json()["result"]["tools"]
    names = [tool["name"] for tool in tools]
    assert len(names) == 11 and set(names) == ALLOWLIST
    for name in names:
        assert not any(part in name for part in FORBIDDEN_NAME_PARTS), name
    by_name = {tool["name"]: tool for tool in tools}
    for name in ("studio_model_inspect", "studio_model_diff"):
        assert by_name[name]["annotations"] == {"readOnlyHint": True}
    for name in ("studio_ledger_create_belief", "studio_thread_review", "studio_model_write"):
        rejected = _rpc(client, "tools/call", {"name": name, "arguments": {}}, headers=VERSIONS)
        assert rejected.json()["error"]["code"] == -32602


@pytest.mark.parametrize(
    "headers",
    [
        {"Host": "evil.test"},
        {"Host": "localhost.evil.test"},
        {"Host": "192.168.1.10:8765"},
        {"Origin": "https://evil.test"},
        {"Origin": "http://localhost.evil.test"},
        {"Origin": "http://127.0.0.1:8765@evil.test"},
        {"Origin": "null"},
    ],
)
def test_non_loopback_host_or_origin_is_rejected_with_403(sandbox, headers):
    client = sandbox[0]
    assert _rpc(client, "ping", headers=headers).status_code == 403
    assert client.get("/mcp", headers=headers).status_code == 403


@pytest.mark.parametrize("authority", ["127.0.0.1:8765", "localhost:8765"])
def test_loopback_host_succeeds_and_origin_is_echoed(sandbox, authority):
    client = sandbox[0]
    origin = f"http://{authority}"
    response = _rpc(client, "ping", headers={"Host": authority, "Origin": origin})
    assert response.status_code == 200 and response.json()["result"] == {}
    assert response.headers["access-control-allow-origin"] == origin


@pytest.mark.parametrize("asset_id", [BELIEF_ASSET, THREAD_ASSET])
def test_generic_asset_writes_to_ledger_and_threads_are_forbidden(sandbox, asset_id):
    client, project_dir, _, _ = sandbox
    target = project_dir / asset_id
    before = target.read_bytes()
    path = f"{PREFIX}/assets/{asset_id}"
    etag = client.get(path).json()["etag"]
    put = client.put(path, json={"content": "overwritten", "expected_etag": etag})
    assert put.status_code == 403
    assert put.json()["error"]["code"] == "asset_managed_endpoint_required"
    delete = client.delete(path, headers={"If-Match": f'"{etag}"'})
    assert delete.status_code == 403
    assert delete.json()["error"]["code"] == "asset_managed_endpoint_required"
    assert target.read_bytes() == before


def test_mcp_read_explore_and_diff_round_trip_leaves_committed_assets_untouched(sandbox):
    client, project_dir = sandbox[:2]
    examples_before = (_digest_tree(EXAMPLES_WS), _digest_tree(EXAMPLES_CACHE))
    before = _digest_tree(project_dir)
    model_path = project_dir / "models" / MODEL_ID / "model.json"
    committed_model_etag = hashlib.sha256(model_path.read_bytes()).hexdigest()

    assert _call(client, "studio_status") == {"status": "ok"}
    focus = _call(client, "studio_get_focus", pid=PID)
    assert focus == client.get(f"{PREFIX}/focus").json()

    inspected = _call(client, "studio_model_inspect", pid=PID, model_id=MODEL_ID, scenario_id="base")
    assert isinstance(inspected, dict) and inspected

    diff = _call(
        client,
        "studio_model_diff",
        pid=PID,
        model_id=MODEL_ID,
        round_id=PENDING_ROUND,
        item_id=PENDING_ITEM,
    )
    assert diff["model_id"] == MODEL_ID
    assert diff["before_etag"] == committed_model_etag
    assert diff["is_new_model"] is False
    assert diff["preview_scope"] == "single_item_same_data"

    ids = {"pid": PID, "round_id": NEW_ROUND}
    opened = _call(client, "studio_thread_open", **ids, question="Does the floor bind in 2030E?")
    assert opened["status"] == "open"
    saved = _call(client, "studio_thread_save_notes", **ids, expected_etag=None, markdown="# Probe\n")
    assert saved["content"] == "# Probe\n"
    status = _call(client, "studio_thread_status", **ids)
    assert status["round_id"] == NEW_ROUND
    assert status["notes_etag"] == saved["etag"]
    assert status == client.get(f"{PREFIX}/threads/{NEW_ROUND}").json()

    after = _digest_tree(project_dir)
    for rel, digest in before.items():
        assert after[rel] == digest, f"{rel} changed"
    added = set(after) - set(before)
    added -= {".studio.lock"}  # write-serialization sidecar, not research content
    assert added and all(rel.startswith(f"threads/{NEW_ROUND}/") for rel in added), added
    committed = [rel for rel in before if rel.startswith(("ledger/", "models/"))]
    assert committed and all(after[rel] == before[rel] for rel in committed)
    assert not [rel for rel in after if rel.startswith(("ledger/", "models/")) and rel not in before]
    assert (_digest_tree(EXAMPLES_WS), _digest_tree(EXAMPLES_CACHE)) == examples_before


@pytest.mark.parametrize(
    ("offered", "negotiated"),
    [("2025-03-26", "2025-03-26"), ("2025-06-18", "2025-06-18"), ("2099-01-01", "2025-06-18")],
)
def test_initialize_negotiates_supported_protocol_versions(sandbox, offered, negotiated):
    client = sandbox[0]
    init = _rpc(client, "initialize", {"protocolVersion": offered})
    assert init.status_code == 200 and "mcp-session-id" not in init.headers
    result = init.json()["result"]
    assert result["protocolVersion"] == negotiated
    assert result["capabilities"] == {"tools": {}}
    assert result["serverInfo"]["name"] == "research-studio"


def test_get_mcp_is_405_and_unsupported_protocol_header_is_400(sandbox):
    client = sandbox[0]
    get = client.get("/mcp")
    assert get.status_code == 405 and get.headers["allow"] == "POST"
    bad = _rpc(client, "ping", headers={"MCP-Protocol-Version": "1999-01-01"})
    assert bad.status_code == 400 and bad.json()["error"]["code"] == -32600
