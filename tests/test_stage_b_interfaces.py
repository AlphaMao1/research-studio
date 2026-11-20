import json

import pytest
from studio_core import views
from studio_core.api import create_app
from studio_core.api.mcp import MAX_REQUEST_BYTES, MAX_RESPONSE_BYTES
from studio_core.cli import main
from studio_core.workspace import Workspace
from test_stage_a_interfaces import PREFIX, LocalAPI, _rpc

MODEL_PATH = PREFIX + "/models/operating"
MODEL_AID = "models/operating/model.json"


@pytest.fixture
def studio(tmp_path):
    workspace = Workspace(tmp_path / "workspace")
    workspace.init({"slug": "topic"})
    return LocalAPI(create_app(tmp_path / "cache", workspace.root)), workspace, workspace.project("topic")


def definition(expression="rate + 1"):
    return {
        "calendar": {"period_ids": ["2024A", "2026E"], "actual_through": "2024A"},
        "assumptions": [{"id": "rate", "default_value": 10, "belief_refs": ["missing"]}],
        "nodes": [
            {"id": "毛利", "actuals": "5", "forecast": expression, "chart_role": "primary"},
            {"id": "demand", "kind": "qualitative", "depends_on": ["rate"], "affects": ["毛利"]},
        ],
    }


def call(client, name, **arguments):
    result = _rpc(client, "tools/call", {"name": name, "arguments": arguments})
    assert result.status_code == 200 and result.json()["id"] == "req"
    payload = result.json()["result"]
    assert not payload["isError"]
    return json.loads(payload["content"][0]["text"])


def without_stamp(run):
    return {k: v for k, v in run.items() if k not in {"run_id", "timestamp"}}


def test_http_mcp_and_cli_run_and_diff_share_services(studio, capsys):
    client, workspace, project = studio
    original = project.put(MODEL_AID, definition())
    options = {
        "overrides": {"rate": 20},
        "elasticity": {"target_node_id": "毛利", "period_id": "2026E", "fallback_delta_pct": 5},
        "waterfall": ["毛利"],
    }
    result = client.post(MODEL_PATH + "/run", json=options)
    assert result.status_code == 200, result.text
    mcp = call(client, "studio_model_inspect", pid="topic", model_id="operating", **options)
    assert without_stamp(mcp) == without_stamp(result.json())
    assert mcp["outputs"]["毛利"]["value"] == {"2024A": 5, "2026E": 21}
    assert mcp["outputs"]["demand"]["kind"] == "qualitative"
    assert mcp["belief_alerts"][0]["code"] == "belief_missing"
    assert mcp["elasticity"]["items"][0]["low_input"] == 19
    assert mcp["waterfall"]["毛利"]["kind"] == "sum"
    cli = ["--workspace-dir", str(workspace.root), "model"]
    assert (
        main(
            [
                *cli,
                "run",
                "topic",
                "operating",
                "--set",
                "rate=20",
                "--elasticity",
                "--target-node",
                "毛利",
                "--period-id",
                "2026E",
                "--fallback-delta-pct",
                "5",
                "--waterfall",
                "毛利",
            ]
        )
        == 0
    )
    assert without_stamp(json.loads(capsys.readouterr().out)) == without_stamp(mcp)

    preview_args = {"candidate": definition("rate * 2"), "overrides": {"rate": 20}}
    rest = client.post(MODEL_PATH + "/diff", json=preview_args)
    assert rest.is_success, rest.text
    mcp_diff = call(client, "studio_model_diff", pid="topic", model_id="operating", **preview_args)
    assert rest.json() == mcp_diff
    assert mcp_diff["output_deltas"]["毛利"]["periods"]["2026E"]["after"] == 40

    rounds = PREFIX + "/threads"
    assert client.post(rounds, json={"round_id": "r"}).is_success
    proposal = client.put(
        rounds + "/r/proposal",
        json={
            "expected_etag": None,
            "items": [
                {
                    "item_id": "model",
                    "op": "propose_model_revision",
                    "payload": {"model_id": "operating", "model": preview_args["candidate"]},
                }
            ],
        },
    ).json()
    pending = {"round_id": "r", "item_id": "model", "overrides": {"rate": 20}}
    rest_round = client.post(MODEL_PATH + "/diff", json=pending)
    assert rest_round.is_success and rest_round.json()["proposal_etag"] == proposal["proposal_etag"]
    assert (
        call(client, "studio_model_diff", pid="topic", model_id="operating", **pending) == rest_round.json()
    )
    assert (
        main([*cli, "diff", "topic", "operating", "--round", "r", "--item", "model", "--set", "rate=20"])
        == 0
    )
    assert json.loads(capsys.readouterr().out) == rest_round.json()
    assert project.get(MODEL_AID) == original


def test_cli_new_and_existing_models_and_human_asset_edit(studio, tmp_path, capsys):
    client, workspace, project = studio
    cli = ["--workspace-dir", str(workspace.root), "model", "diff", "topic"]
    candidate = tmp_path / "model.json"
    candidate.write_text(json.dumps(definition(), ensure_ascii=False), encoding="utf-8")
    assert main([*cli, "new", "--candidate", str(candidate)]) == 0
    new = json.loads(capsys.readouterr().out)
    assert new["is_new_model"] and new["before_etag"] is None
    assert new["output_deltas"]["毛利"]["status"] == "added"
    assert not project.paths("models/new/model.json")[0].exists()
    assert main([*cli, "another", "--json", "{}"]) == 0
    assert json.loads(capsys.readouterr().out)["output_deltas"] == {}

    endpoint = PREFIX + f"/assets/{MODEL_AID}"
    created = client.put(endpoint, json={"content": definition()})
    assert created.is_success
    edited = client.put(
        endpoint, headers={"If-Match": created.headers["etag"]}, json={"content": definition("rate * 2")}
    )
    assert edited.is_success
    assert (
        client.put(
            endpoint, headers={"If-Match": created.headers["etag"]}, json={"content": {}}
        ).status_code
        == 412
    )
    request = tmp_path / "preview.json"
    request.write_text(
        json.dumps({"candidate": definition("rate * 3"), "overrides": {"rate": 15}}), encoding="utf-8"
    )
    assert main([*cli, "operating", "--file", str(request)]) == 0
    existing = json.loads(capsys.readouterr().out)
    assert not existing["is_new_model"] and existing["before_etag"] == edited.json()["etag"]
    period = existing["output_deltas"]["毛利"]["periods"]["2026E"]
    assert (period["before"], period["after"], period["delta"]) == (30, 45, 15)


@pytest.mark.parametrize(
    "invalid",
    [
        {},
        {"round_id": "r"},
        {"item_id": "a"},
        {"round_id": "r", "item_id": None},
        {"candidate": {}, "round_id": "r", "item_id": "a"},
        {"candidate": {}, "round_id": None},
        {"candidate": None},
        {"candidate": None, "round_id": "r", "item_id": "a"},
        {"candidate": {}, "unexpected": True},
    ],
)
def test_diff_requires_exclusive_candidate_or_round_item_in_rest_and_mcp(studio, invalid):
    client, _, _ = studio
    assert client.post(MODEL_PATH + "/diff", json=invalid).status_code == 422
    result = _rpc(
        client,
        "tools/call",
        {
            "name": "studio_model_diff",
            "arguments": {"pid": "topic", "model_id": "operating", **invalid},
        },
    ).json()
    assert result["error"]["code"] == -32602


def test_diff_schema_and_strict_mcp_inspect_options(studio):
    client, _, _ = studio
    tools = {t["name"]: t for t in _rpc(client, "tools/list").json()["result"]["tools"]}
    schema = tools["studio_model_diff"]["inputSchema"]
    rest_schema = client.get("/openapi.json").json()["components"]["schemas"]["ModelDiffRequest"]
    assert schema["additionalProperties"] is rest_schema["additionalProperties"] is False
    assert schema["oneOf"] == rest_schema["oneOf"]
    inline, pending = schema["oneOf"]
    assert inline["required"] == ["candidate"] and inline["properties"]["candidate"] == {"type": "object"}
    assert inline["not"]["anyOf"] == [{"required": ["round_id"]}, {"required": ["item_id"]}]
    assert pending["required"] == ["round_id", "item_id"] and pending["not"] == {"required": ["candidate"]}
    assert set(pending["properties"]) == {"round_id", "item_id"}
    for name in ("studio_model_diff", "studio_model_inspect"):
        assert tools[name]["annotations"]["readOnlyHint"] is True
    inspect = tools["studio_model_inspect"]["inputSchema"]
    assert inspect["additionalProperties"] is False
    assert inspect["$defs"]["ElasticityRequest"]["additionalProperties"] is False
    for invalid in (
        {"sensitivity": {}},
        {"elasticity": {"extra": 1}},
        {"elasticity": {"fallback_delta_pct": 0}},
    ):
        result = _rpc(
            client,
            "tools/call",
            {
                "name": "studio_model_inspect",
                "arguments": {"pid": "topic", "model_id": "operating", **invalid},
            },
        ).json()
        assert result["error"]["code"] == -32602
    headers = {"Content-Type": "application/json"}
    response = client.post(
        MODEL_PATH + "/diff", content='{"candidate":{"overflow":1e999}}', headers=headers
    )
    assert response.status_code == 422 and response.json()["error"]["code"] == "invalid_model_candidate"


def test_mcp_size_limits_use_streamed_request_and_serialized_response(studio):
    client, _, project = studio
    envelope = b'{"jsonrpc":"2.0","id":1,"method":"ping"}'
    assert client.post("/mcp", content=envelope + b" " * (MAX_REQUEST_BYTES - len(envelope))).is_success

    async def stream():
        yield envelope
        for _ in range(3):
            yield b" " * (1024 * 1024)

    rejected = client.post("/mcp", content=stream())
    assert "content-length" not in rejected.request.headers
    assert rejected.status_code == 413 and rejected.json()["error"]["code"] == -32600
    project.put("research/big.md", '"' * (MAX_RESPONSE_BYTES // 2))
    result = _rpc(
        client,
        "tools/call",
        {
            "name": "studio_read_asset",
            "arguments": {"pid": "topic", "aid": "research/big.md"},
        },
    ).json()
    assert result["id"] == "req" and result["error"]["code"] == -32603
    assert "4 MB" in result["error"]["message"]


def test_non_ascii_model_fragments_resolve_without_computing(studio, monkeypatch):
    client, _, project = studio
    spec = definition()
    spec["assumptions"].append({"id": "毛利率", "default_value": 25})
    project.put(MODEL_AID, spec)

    def no_model(*args):
        pytest.fail("Model links must inspect the definition without running formulas")

    monkeypatch.setattr(views, "Model", no_model)
    response = client.post(
        PREFIX + "/views/resolve",
        json={
            "markdown": "rs://topic/model/operating#node=毛利\nrs://topic/model/operating#assumption=毛利率",
        },
    ).json()
    assert [entry["fragment"] for entry in response["rs_links"]] == ["node=毛利", "assumption=毛利率"]
    assert all(entry["valid"] for entry in response["rs_links"]) and not response["diagnostics"]
