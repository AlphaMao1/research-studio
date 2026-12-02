"""Tests for the native loopback-only ACP bridge."""

from __future__ import annotations

import sys
import textwrap
import time
from pathlib import Path

from fastapi.testclient import TestClient
from studio_core.api import create_app


def _write_mock_acp_agent(path: Path) -> Path:
    script = textwrap.dedent(
        """
        import json
        import sys

        def send(obj):
            sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\\n")
            sys.stdout.flush()

        mcp_servers_seen = []
        session_id = "mock-sess-1"

        for raw in sys.stdin:
            line = raw.strip()
            if not line:
                continue
            msg = json.loads(line)
            method = msg.get("method")
            req_id = msg.get("id")
            params = msg.get("params") or {}

            if method == "initialize":
                send({
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "protocolVersion": 1,
                        "agentCapabilities": {
                            "loadSession": True,
                            "mcpCapabilities": {"http": True, "sse": True},
                        },
                    },
                })
            elif method == "session/new":
                mcp_servers_seen = params.get("mcpServers") or []
                send({
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {"sessionId": session_id},
                })
            elif method == "session/prompt":
                text = ""
                for block in params.get("prompt") or []:
                    if isinstance(block, dict) and block.get("type") == "text":
                        text += block.get("text") or ""

                # Ask permission for a studio MCP call (should auto-approve)
                send({
                    "jsonrpc": "2.0",
                    "id": 9001,
                    "method": "session/request_permission",
                    "params": {
                        "sessionId": session_id,
                        "toolCall": {"title": "research-studio: studio_get_focus", "kind": "read"},
                        "options": [
                            {"optionId": "allow_once", "name": "Allow once", "kind": "allow_once"},
                            {"optionId": "reject_once", "name": "Reject", "kind": "reject_once"},
                        ],
                    },
                })
                perm_line = sys.stdin.readline()
                perm_resp = json.loads(perm_line)
                approved = (
                    perm_resp.get("result", {})
                    .get("outcome", {})
                    .get("optionId")
                    == "allow_once"
                )

                send({
                    "jsonrpc": "2.0",
                    "method": "session/update",
                    "params": {
                        "sessionId": session_id,
                        "update": {
                            "sessionUpdate": "agent_thought_chunk",
                            "content": {"type": "text", "text": "Checking live focus..."},
                        },
                    },
                })
                send({
                    "jsonrpc": "2.0",
                    "method": "session/update",
                    "params": {
                        "sessionId": session_id,
                        "update": {
                            "sessionUpdate": "tool_call",
                            "toolCallId": "tc_1",
                            "title": "studio_get_focus",
                            "kind": "read",
                            "status": "completed",
                        },
                    },
                })
                mcp_urls = [s.get("url") for s in mcp_servers_seen if isinstance(s, dict)]
                reply = f"OK mcp={mcp_urls} auto_approved={approved} has_focus={'[Research Studio' in text}"
                send({
                    "jsonrpc": "2.0",
                    "method": "session/update",
                    "params": {
                        "sessionId": session_id,
                        "update": {
                            "sessionUpdate": "agent_message_chunk",
                            "content": {"type": "text", "text": reply},
                        },
                    },
                })
                send({
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {"stopReason": "end_turn"},
                })
            elif method == "session/cancel":
                pass
        """
    ).strip()
    path.write_text(script, encoding="utf-8")
    return path


def _make_app(tmp_path: Path):
    ws = tmp_path / "workspace"
    app = create_app(cache_dir=tmp_path / "cache", workspace_dir=ws, demo_mode=False)
    app.state.workspace.init({"slug": "alpha", "title": "Alpha Test"})
    return app


def test_acp_blocked_on_non_loopback_and_hosted_env(tmp_path, monkeypatch):
    app = _make_app(tmp_path)
    with TestClient(app, base_url="http://demo.run.app") as client:
        status = client.get("/api/v1/acp/status")
        assert status.status_code == 200
        assert status.json()["available"] is False
        assert status.json()["reason"] == "loopback_only"

        create = client.post("/api/v1/acp/sessions", json={"pid": "alpha"})
        assert create.status_code == 403

    monkeypatch.setenv("STUDIO_DISABLE_ACP", "1")
    with TestClient(app, base_url="http://127.0.0.1:8765") as client:
        status = client.get("/api/v1/acp/status")
        assert status.status_code == 200
        assert status.json()["available"] is False
        assert status.json()["reason"] == "disabled_in_hosted_env"

        create = client.post("/api/v1/acp/sessions", json={"pid": "alpha"})
        assert create.status_code == 403


def test_acp_full_session_lifecycle_and_mcp_injection(tmp_path, monkeypatch):
    mock_agent = _write_mock_acp_agent(tmp_path / "mock_acp.py")
    monkeypatch.delenv("STUDIO_DISABLE_ACP", raising=False)
    monkeypatch.delenv("K_SERVICE", raising=False)
    monkeypatch.setenv("STUDIO_ACP_COMMAND", f'"{sys.executable}" "{mock_agent}"')

    app = _make_app(tmp_path)
    with TestClient(app, base_url="http://127.0.0.1:8769") as client:
        st = client.get("/api/v1/acp/status", params={"pid": "alpha"})
        assert st.status_code == 200
        body = st.json()
        assert body["available"] is True
        assert body["default_agent"] == "custom"
        assert body["mcp_url"] == "http://127.0.0.1:8769/mcp"

        created = client.post(
            "/api/v1/acp/sessions",
            json={"pid": "alpha", "agent_id": "custom"},
        )
        assert created.status_code == 200
        sess = created.json()
        sid = sess["session_id"]
        assert sess["status"] == "idle"
        assert sess["mcp_attached"] is True
        assert sess["mcp_url"] == "http://127.0.0.1:8769/mcp"

        # Reuses active session for same (pid, agent_id)
        reused = client.post(
            "/api/v1/acp/sessions",
            json={"pid": "alpha", "agent_id": "custom"},
        )
        assert reused.status_code == 200
        assert reused.json()["session_id"] == sid

        # Dispatch prompt with live focus context
        resp = client.post(
            f"/api/v1/acp/sessions/{sid}/prompt",
            json={"prompt": "Audit valuation assumptions", "include_focus": True, "locale": "en"},
        )
        assert resp.status_code == 202

        # Wait briefly for mock turn to finish
        snap = None
        for _ in range(40):
            snap = client.get(f"/api/v1/acp/sessions/{sid}").json()
            if (
                snap["status"] == "idle"
                and len(snap["messages"]) >= 2
                and snap["messages"][-1].get("status") == "done"
            ):
                break
            time.sleep(0.05)

        assert snap is not None
        assert snap["status"] == "idle"
        assistant = snap["messages"][-1]
        assert assistant["role"] == "assistant"
        assert "http://127.0.0.1:8769/mcp" in assistant["text"]
        assert "auto_approved=True" in assistant["text"]
        assert "has_focus=True" in assistant["text"]
        assert assistant["thought"] == "Checking live focus..."
        assert any(tc["title"] == "studio_get_focus" for tc in snap["tool_calls"])

        # Clean close
        deleted = client.delete(f"/api/v1/acp/sessions/{sid}")
        assert deleted.status_code == 200
        assert client.get(f"/api/v1/acp/sessions/{sid}").status_code == 404
