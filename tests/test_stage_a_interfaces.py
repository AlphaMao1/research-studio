import asyncio
import json

import httpx
import pytest
from studio_core.api import create_app
from studio_core.cli import main
from studio_core.workspace import Workspace

PREFIX = "/api/v1/projects/topic"
ROUNDS = PREFIX + "/threads"


class LocalAPI:
    def __init__(self, app):
        self.transport = httpx.ASGITransport(app=app)

    def __getattr__(self, method):
        def request(path, **kwargs):
            async def send():
                async with httpx.AsyncClient(
                    transport=self.transport, base_url="http://127.0.0.1:8765"
                ) as client:
                    return await client.request(method.upper(), path, **kwargs)

            return asyncio.run(send())

        return request


@pytest.fixture
def studio(tmp_path):
    workspace = Workspace(tmp_path / "workspace")
    workspace.init({"slug": "topic", "title": "例子"})
    project = workspace.project("topic")
    cache = tmp_path / "cache"
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("static-test-fixture", encoding="utf-8")
    return LocalAPI(create_app(cache, workspace.root, dist)), workspace, project, cache


def test_rest_stage_a_routes_use_managed_services_and_return_wire_fields(studio):
    client, _, project, cache = studio
    assert client.get(PREFIX + "/beliefs").json() == {"beliefs": []}
    created = client.post(PREFIX + "/beliefs", json={"belief_id": "b", "statement": "我认为"})
    assert created.status_code == 201 and created.headers["etag"] == f'"{created.json()["etag"]}"'
    patched = client.put(
        PREFIX + "/beliefs/b", headers={"If-Match": created.headers["etag"]}, json={"reasoning": "补充理由"}
    )
    assert patched.status_code == 200 and patched.json()["statement"] == "我认为"
    when_stale = client.put(PREFIX + "/beliefs/b", json={"expected_etag": created.json()["etag"]})
    assert when_stale.status_code == 412 and when_stale.json()["etag"] == patched.json()["etag"]
    revised = client.post(PREFIX + "/beliefs/b/revise", json={"new_belief_id": "b2", "statement": "新判断"})
    assert revised.status_code == 201 and revised.json()["supersedes"] == "b"
    assert client.get(PREFIX + "/beliefs").json()["beliefs"][0]["superseded_by"] == "b2"
    assert client.delete(PREFIX + "/beliefs/b").status_code == 409
    assert client.post(PREFIX + "/beliefs", json={"belief_id": "spare"}).status_code == 201
    assert client.delete(PREFIX + "/beliefs/spare").status_code == 204

    target = "rs://topic/belief/b"
    annotation = client.post(
        PREFIX + "/annotations", json={"annotation_id": "a", "target_uri": target, "body": "待补证"}
    )
    assert annotation.status_code == 201
    filters = {"status": "active", "target_uri": target}
    assert client.get(PREFIX + "/annotations", params=filters).json()["annotations"] == [annotation.json()]
    assert client.put(PREFIX + "/annotations/a", json={"status": "resolved"}).json()["status"] == "resolved"
    assert client.get(PREFIX + "/annotations", params=filters).json()["annotations"] == []
    assert client.delete(PREFIX + "/annotations/a").status_code == 204

    asset_path = PREFIX + "/assets/ledger/beliefs/b.json"
    assert client.get(asset_path).json()["content"]["statement"] == "我认为"
    for path in (asset_path, PREFIX + "/assets/threads/anything/other.json"):
        bad_put = client.put(path, json={"content": "wrong", "expected_etag": "stale"})
        assert (
            bad_put.status_code == 403
            and bad_put.json()["error"]["code"] == "asset_managed_endpoint_required"
        )
        assert client.delete(path).status_code == 403

    assert client.post(ROUNDS, json={"round_id": "r", "relation_kind": "challenges"}).status_code == 201
    round_path = ROUNDS + "/r"
    assert client.get(round_path).json()["notes_etag"] is None
    assert client.put(round_path + "/notes", json={"markdown": "走查"}).status_code == 428
    notes = client.put(round_path + "/notes", json={"markdown": "走查", "expected_etag": None})
    assert notes.status_code == 200 and notes.json()["kind"] == "thread_notes"
    assert client.put(
        round_path + "/notes", headers={"If-Match": notes.headers["etag"]}, json={"markdown": "走查更新"}
    ).is_success
    proposal = {"expected_etag": None, "items": [{"item_id": "a", "op": "upsert_document"}]}
    proposed = client.put(round_path + "/proposal", json=proposal)
    assert proposed.headers["etag"] == f'"{proposed.json()["proposal_etag"]}"'
    assert client.get(ROUNDS).json()["threads"][0]["status"] == "ready_for_review"
    context = client.put(PREFIX + "/focus", json={"user_note": "我的实时焦点"})
    assert context.json()["focus_seq"] == 1 and context.json()["active_threads"][0]["round_id"] == "r"
    body = {
        "promote_id": "batch",
        "proposal_etag": proposed.json()["proposal_etag"],
        "decisions": [{"item_id": "a", "action": "rebut", "rebuttal_text": "人类反驳"}],
    }
    result = client.post(round_path + "/review", json=body)
    assert result.json()["counts"]["rebutted"] == 1 and result.json()["status"] == "reviewed"
    current = client.get(PREFIX + "/focus").json()
    assert current["focus_seq"] == 1 and current["active_annotations"][0]["body"] == "人类反驳"
    pack = client.get(PREFIX + "/handoff-pack")
    assert pack.headers["content-type"] == "text/markdown; charset=utf-8"
    assert "我的实时焦点" in pack.text and "人类反驳" in pack.text
    assert client.post(round_path + "/undo", json={}).status_code == 422
    snap = cache / "studio-runtime/undo/topic/batch.json"
    saved = snap.read_bytes()
    snap.unlink()
    missing = client.post(round_path + "/undo", json={"promote_id": "batch"})
    assert missing.status_code == 409 and missing.json()["error"]["code"] == "undo_snapshot_unavailable"
    snap.write_bytes(saved)
    undone = client.post(round_path + "/undo", json={"promote_id": "batch"})
    assert undone.json()["thread"]["status"] == "ready_for_review"
    assert client.post(round_path + "/archive").json()["status"] == "archived"
    assert client.post(PREFIX + "/focus/clear").json()["focus_seq"] == 2

    assert client.post(PREFIX + "/views/resolve", json={"markdown": target}).json()["rs_links"] == [
        {
            "uri": target,
            "kind": "belief",
            "aid": "ledger/beliefs/b.json",
            "fragment": None,
            "line": 1,
            "valid": True,
        }
    ]
    assert project.get("threads/r/notes.md").content == "走查更新"


def test_cli_stage_a_commands_and_plain_markdown_handoff(studio, tmp_path, capsys):
    _, workspace, _, cache = studio

    def run(*args, fields=None, code=0, markdown=False):
        options = ["--workspace-dir", str(workspace.root), "--cache-dir", str(cache)]
        body = ["--json", json.dumps(fields, ensure_ascii=False)] if fields is not None else []
        assert main([*options, *args, *body]) == code
        result = capsys.readouterr()
        return result.out if markdown else json.loads(result.err if code else result.out)

    assert run("ledger", "belief", "create", "topic", "b", fields={"statement": "人类"})["belief_id"] == "b"
    assert (
        run("ledger", "belief", "update", "topic", "b", fields={"reasoning": "证据"})["statement"] == "人类"
    )
    assert (
        run("ledger", "belief", "revise", "topic", "b", "b2", fields={"statement": "进化"})["supersedes"]
        == "b"
    )
    assert run("ledger", "belief", "list", "topic")["beliefs"][0]["is_revised"]
    uri = "rs://topic/belief/b"
    assert (
        run("ledger", "annotation", "add", "topic", "a", fields={"target_uri": uri})["annotation_id"] == "a"
    )
    assert run("ledger", "annotation", "update", "topic", "a", fields={"body": "核对"})["body"] == "核对"
    assert (
        run("ledger", "annotation", "list", "topic", "--status", "active")["annotations"][0]["body"]
        == "核对"
    )
    assert run("ledger", "annotation", "resolve", "topic", "a")["status"] == "resolved"
    assert run("focus", "set", "topic", fields={"user_note": "注意"})["user_note"] == "注意"
    assert run("focus", "get", "topic")["focus_seq"] == 1
    pack = run("handoff", "pack", "topic", markdown=True)
    assert pack.startswith("# ") and "注意" in pack and "进化" in pack
    assert run("focus", "clear", "topic")["user_note"] == ""
    assert run("thread", "open", "topic", "r", "--title", "题目")["status"] == "open"
    note = tmp_path / "note.md"
    note.write_text("# 中文", encoding="utf-8")
    note_args = ("thread", "notes", "topic", "r", "--file", str(note), "--expected-etag", "null")
    assert run(*note_args)["content"] == "# 中文"
    assert run(*note_args, code=3)["error"]["code"] == "etag_mismatch"
    propose = run(
        "thread",
        "propose",
        "topic",
        "r",
        fields={
            "expected_etag": None,
            "items": [{"item_id": "a", "op": "add_source"}],
        },
    )
    assert run("thread", "list", "topic")["threads"][0]["counts"]["pending"] == 1
    assert run("thread", "show", "topic", "r") == propose
    assert (
        run(
            "thread",
            "review",
            "topic",
            "r",
            fields={
                "promote_id": "batch",
                "proposal_etag": propose["proposal_etag"],
                "decisions": [{"item_id": "a", "action": "reject"}],
            },
        )["status"]
        == "reviewed"
    )
    assert run("thread", "undo", "topic", "r", "batch")["thread"] == propose
    assert run("thread", "archive", "topic", "r")["status"] == "archived"
    aid = "ledger/beliefs/b.json"
    assert run("asset", "get", "topic", aid)["content"]["statement"] == "人类"
    assert run("asset", "put", "topic", aid, "--file", str(tmp_path / "missing"), code=2)["error"][
        "code"
    ] == ("asset_managed_endpoint_required")
    assert (
        run("asset", "delete", "topic", aid, code=2)["error"]["code"] == "asset_managed_endpoint_required"
    )


def _rpc(client, method, params=None, *, request_id="req", headers=None):
    envelope = {"jsonrpc": "2.0", "method": method}
    if params is not None:
        envelope["params"] = params
    if request_id is not None:
        envelope["id"] = request_id
    return client.post("/mcp", json=envelope, headers=headers)


def test_mcp_stateless_handshake_and_eleven_tools_share_services(studio):
    client, _, _, _ = studio
    for offered, negotiated in (
        ("2025-03-26", "2025-03-26"),
        ("2025-06-18", "2025-06-18"),
        ("future", "2025-06-18"),
    ):
        init = _rpc(
            client, "initialize", {"protocolVersion": offered}, headers={"Accept": "text/event-stream"}
        )
        assert init.status_code == 200 and "mcp-session-id" not in init.headers
        assert init.json()["result"]["protocolVersion"] == negotiated
        assert init.json()["result"]["capabilities"] == {"tools": {}}
        assert init.json()["result"]["serverInfo"]["name"] == "research-studio"
    ready = _rpc(client, "notifications/initialized", request_id=None)
    assert ready.status_code == 202 and ready.content == b""
    version_header = {"MCP-Protocol-Version": "2025-06-18", "Accept": "application/json, text/event-stream"}
    assert _rpc(client, "ping", request_id=123, headers=version_header).json() == {
        "jsonrpc": "2.0",
        "id": 123,
        "result": {},
    }
    listing = _rpc(client, "tools/list", headers=version_header).json()["result"]["tools"]
    tools = {tool["name"]: tool for tool in listing}
    assert set(tools) == {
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
    assert "expected_etag" in tools["studio_thread_submit_proposal"]["inputSchema"]["required"]

    def call(name, *, error=False, **arguments):
        result = _rpc(
            client, "tools/call", {"name": f"studio_{name}", "arguments": arguments}, headers=version_header
        )
        assert result.status_code == 200 and result.json()["id"] == "req", result.text
        tool_result = result.json()["result"]
        assert tool_result["isError"] is error and tool_result["content"][0]["type"] == "text"
        return json.loads(tool_result["content"][0]["text"])

    assert call("status") == {"status": "ok"}
    assert call("list_projects")["projects"][0]["slug"] == "topic"
    assert call("get_project", pid="topic")["assets"]["ledger"] == []
    assert call("get_focus", pid="topic") == client.get(PREFIX + "/focus").json()
    assert client.post(PREFIX + "/beliefs", json={"belief_id": "human", "statement": "我的"}).is_success
    assert (
        call("read_asset", pid="topic", aid="ledger/beliefs/human.json")["content"]["statement"] == "我的"
    )
    ids = {"pid": "topic", "round_id": "r"}
    assert call("thread_open", **ids, question="什么证据支持？")["status"] == "open"
    assert call("thread_save_notes", **ids, expected_etag=None, markdown="# 探索")["content"] == "# 探索"
    assert call("thread_save_notes", error=True, **ids, expected_etag=None, markdown="stale")["error"][
        "code"
    ] == ("etag_mismatch")
    items = [
        {
            "item_id": "challenge",
            "op": "challenge_belief",
            "payload": {"belief_id": "human", "revise": True, "statement": "代理提出"},
        }
    ]
    proposed = call("thread_submit_proposal", **ids, expected_etag=None, items=items)
    assert proposed["status"] == "ready_for_review"
    assert call("thread_status", **ids) == client.get(ROUNDS + "/r").json() == proposed
    assert call("get_focus", pid="topic")["active_beliefs"][0]["statement"] == "我的"
    assert (
        call("read_asset", error=True, pid="missing", aid="project.json")["error"]["code"]
        == "project_not_found"
    )


def test_mcp_transport_rejects_nonlocal_headers_and_uses_rpc_errors(studio):
    client, _, _, _ = studio
    assert client.get("/").text == "static-test-fixture"
    get = client.get("/mcp")
    assert get.status_code == 405 and get.headers["allow"] == "POST"
    for headers in (
        {"Host": "evil.test"},
        {"Host": "localhost.evil.test"},
        {"Host": "localhost:99999"},
        {"Host": "127.0.0.1:8765@evil.test"},
        {"Origin": "http://localhost.evil.test"},
        {"Origin": "http://127.0.0.1:8765/foo"},
        {"Origin": "http://127.0.0.1:8765 "},
        {"Origin": "null"},
        {"Origin": "http://localhost, http://127.0.0.1"},
    ):
        assert _rpc(client, "ping", headers=headers).status_code == 403
        assert client.get("/mcp", headers=headers).status_code == 403
    for authority in ("localhost:8765", "127.0.0.1:8765", "[::1]:8765"):
        success = _rpc(client, "ping", headers={"Host": authority, "Origin": f"http://{authority}"})
        assert success.status_code == 200
        assert success.headers["access-control-allow-origin"] == f"http://{authority}"
    preflight_headers = {
        "Origin": "http://localhost:5173",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "Content-Type,MCP-Protocol-Version",
    }
    preflight = client.options("/mcp", headers=preflight_headers)
    assert preflight.status_code == 200
    assert "mcp-protocol-version" in preflight.headers["access-control-allow-headers"].lower()
    assert client.options("/mcp", headers={**preflight_headers, "Host": "evil.test"}).status_code == 403

    responses = [
        (client.post("/mcp", content=b"{bad", headers={"Content-Type": "application/json"}), -32700, None),
        (client.post("/mcp", json={"method": "ping"}), -32600, None),
        (_rpc(client, "ping", headers={"MCP-Protocol-Version": "unsupported"}), -32600, None),
        (_rpc(client, "unrecognized"), -32601, "req"),
        (_rpc(client, "tools/call", {"name": "studio_thread_review"}), -32602, "req"),
        (_rpc(client, "tools/call", {"name": "studio_ledger_create_belief"}), -32602, "req"),
        (
            _rpc(
                client,
                "tools/call",
                {
                    "name": "studio_thread_save_notes",
                    "arguments": {
                        "pid": "topic",
                        "round_id": "r",
                        "markdown": "missing draft ETag",
                    },
                },
            ),
            -32602,
            "req",
        ),
    ]
    for response, code, request_id in responses:
        assert response.status_code != 422
        payload = response.json()
        assert set(payload) == {"jsonrpc", "id", "error"}
        assert payload["jsonrpc"] == "2.0" and payload["id"] == request_id
        assert payload["error"]["code"] == code
