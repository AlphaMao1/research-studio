"""Tests for ephemeral --demo sandbox mode, reset endpoint, and blocked outbound fetches."""

import asyncio
from pathlib import Path

import httpx
from studio_core.api import create_app

REPO_ROOT = Path(__file__).resolve().parents[1]
EXAMPLES_WS = REPO_ROOT / "examples" / "workspace"
EXAMPLES_CACHE = REPO_ROOT / "examples" / "cache"


class _Client:
    def __init__(self, app):
        self.transport = httpx.ASGITransport(app=app)

    def request(self, method: str, path: str, **kwargs):
        async def send():
            async with httpx.AsyncClient(transport=self.transport, base_url="http://studio.test") as client:
                return await client.request(method, path, **kwargs)

        return asyncio.run(send())

    def get(self, path: str, **kwargs):
        return self.request("GET", path, **kwargs)

    def post(self, path: str, **kwargs):
        return self.request("POST", path, **kwargs)


def test_demo_sandbox_status_reset_and_offline_guard(tmp_path, monkeypatch):
    monkeypatch.setenv("STUDIO_DEMO_RUNTIME_DIR", str(tmp_path / "runtime"))
    app = create_app(
        cache_dir=EXAMPLES_CACHE,
        workspace_dir=EXAMPLES_WS,
        demo_mode=True,
    )
    client = _Client(app)

    # 1. Demo status reports active sandbox + English default
    status = client.get("/api/v1/demo/status")
    assert status.status_code == 200
    assert status.json() == {"demo_mode": True, "default_locale": "en", "can_reset": True}

    # 2. Bundled flagship projects (Anthropic + Duan Yongping x PDD) pass project check
    for slug in ("anthropic-s1", "pdd-duan-zh"):
        check = client.get(f"/api/v1/projects/{slug}/check")
        assert check.status_code == 200
        assert check.json()["diagnostics"] == []

    # 3. Mutate a belief inside the ephemeral sandbox (does NOT touch examples/workspace)
    create = client.post(
        "/api/v1/projects/anthropic-s1/beliefs",
        json={
            "belief_id": "b_temp_visitor_note",
            "title": "Visitor Sandbox Test Belief",
            "kind": "hunch",
            "statement": "Temporary sandbox edit that should disappear on reset.",
        },
    )
    assert create.status_code == 201
    assert not (
        EXAMPLES_WS
        / "projects"
        / "anthropic-s1"
        / "ledger"
        / "beliefs"
        / "b_temp_visitor_note.json"
    ).exists()

    # 4. One-click reset restores pristine bundled template
    reset = client.post("/api/v1/demo/reset")
    assert reset.status_code == 200
    assert reset.json()["reset"] is True
    beliefs = client.get("/api/v1/projects/anthropic-s1/beliefs").json()["beliefs"]
    assert all(b["belief_id"] != "b_temp_visitor_note" for b in beliefs)

    # 5. Outbound external fetch is blocked (403 demo_fetch_disabled) while cached ANT query succeeds
    blocked = client.post(
        "/api/v1/data/fetch",
        json={"security_ids": ["US.ANT"], "dataset": "daily"},
    )
    assert blocked.status_code == 403
    assert blocked.json()["error"]["code"] == "demo_fetch_disabled"

    for sym in ("US.ANT", "US.PDD"):
        cached = client.post(
            "/api/v1/data/query",
            json={"security_ids": [sym], "dataset": "daily"},
        )
        assert cached.status_code == 200
        assert cached.json()["results"][0]["rows"]
