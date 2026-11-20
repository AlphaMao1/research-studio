from collections import Counter
from contextlib import contextmanager

import pytest
from studio_core import ledger, modeling, threads
from studio_core.contracts import ModelDiffRequest, RunRequest
from studio_core.modeling import Model, diff_model, normalize_model_candidate
from studio_core.workspace import Workspace, WorkspaceError, json_bytes

MID = "operating"
MODEL = f"models/{MID}/model.json"
TABLE = "research/tables/sales.csv"
RID = "revision"


@pytest.fixture
def studio(tmp_path):
    workspace = Workspace(tmp_path / "workspace")
    workspace.init({"slug": "topic"})
    project = workspace.project("topic")
    threads.open_thread(project, {"round_id": RID})
    return project, tmp_path / "cache"


def definition(multiplier=1, *, table="sales", **extra):
    return {
        "inputs": [{"id": "sales", "table_ref": table, "value_column": "value"}],
        "nodes": [{"id": "target", "expression": f"sales * {multiplier}"}],
        **extra,
    }


def table(value, title="Sales"):
    return {"csv": f"value\n{value}\n", "metadata": {"title": title}}


def proposal_item(item_id, op="propose_model_revision", **payload):
    return {"item_id": item_id, "op": op, "title": item_id, "payload": payload}


def submit(project, *items, base_etags=None, rid=RID):
    return threads.submit_proposal(
        project, rid, {"expected_etag": None, "base_etags": base_etags or {}, "items": list(items)}
    )


def review(project, cache, detail, *decisions, **options):
    return threads.review_thread(
        project,
        cache,
        RID,
        {
            "promote_id": "promotion",
            "proposal_etag": detail["proposal_etag"],
            "decisions": [
                {"item_id": item, "action": "accept"} if isinstance(item, str) else item
                for item in decisions
            ],
            **options,
        },
    )


def test_diff_structure_graph_and_aligned_outputs_with_scenario_impact(studio):
    project, _ = studio
    before = {
        "title": "Prior assumptions",
        "calendar": {"period_ids": ["common", "only_old", "shared_null"]},
        "assumptions": [
            {"id": "changed", "default_value": 10, "unit": "shares", "scale": 1},
            {"id": "removed", "default_value": 5},
            {"id": "kept", "default_value": 1},
        ],
        "nodes": [
            {"id": "revenue", "expression": "kept", "period_expressions": {"shared_null": ""}},
            {"id": "units", "expression": "changed", "kind": "scalar"},
            {"id": "shape", "kind": "qualitative"},
            {"id": "gone", "expression": "1", "kind": "scalar"},
            {"id": "helper", "expression": "1", "chart_role": "hidden"},
        ],
        "views": [{"id": "trend", "outputs": ["revenue"]}, {"id": "units"}],
        "checks": [{"id": "check_1", "expression": "True"}],
    }
    base = project.put(MODEL, before)
    candidate = {
        **before,
        "title": "Updated assumptions",
        "calendar": {"period_ids": ["only_new", "common", "shared_null"]},
        "assumptions": [
            {"id": "kept", "default_value": 1},
            {"id": "changed", "default_value": 5, "unit": "USD", "scale": 1000},
        ],
        "nodes": [
            {"id": "shape", "expression": "3", "kind": "scalar"},
            {"id": "units", "expression": "changed", "kind": "scalar"},
            {"id": "revenue", "expression": "kept + 1", "period_expressions": {"shared_null": ""}},
            {"id": "created", "kind": "qualitative", "depends_on": ["revenue"], "belief_refs": ["missing"]},
            {"id": "created", "expression": "99"},
            {"id": "bad-id"},
            "broken node",
            {"id": "helper", "expression": "2", "chart_role": "hidden"},
        ],
        "views": [{"id": "units"}, {"id": "trend", "outputs": ["revenue", "shape"]}, {"id": "trend"}],
        "checks": [None, {"id": "check_1", "expression": "not False"}],
    }
    scenario = project.put(
        f"models/{MID}/scenarios/plan.json",
        {
            "title": "Operating plan",
            "overrides": {"removed": 6, "kept": 3, "dangling": 8, "changed": 2},
        },
    )
    broken = project.paths(f"models/{MID}/scenarios/broken.json")[0]
    broken.write_bytes(b"{broken")
    project.put(f"models/{MID}/scenarios/array.json", {"title": "Wrong overrides", "overrides": []})
    result = diff_model(project, MID, ModelDiffRequest(candidate=candidate))
    assert not result.is_new_model and result.before_etag == base.etag and result.proposal_etag is None
    assert (
        result.preview_scope == "single_item_same_data" and result.data_etags[scenario.aid] == scenario.etag
    )
    assert project.get(MODEL) == base
    structure = result.structure
    assert structure["title_changed"] and structure["calendar_changed"]
    assert structure["before_calendar"] == before["calendar"]
    assert structure["after_calendar"] == candidate["calendar"]
    nodes = structure["nodes"]
    assert nodes["added"] == [{"id": "created", "label": "created", "kind": "qualitative"}]
    assert nodes["removed"] == [{"id": "gone", "label": "gone", "kind": "scalar"}]
    assert nodes["ignored_entries"]["after"] == {"count": 3, "ids": [None, "created", "bad-id"]}
    assert nodes["order_changed"] and structure["assumptions"]["order_changed"]
    assert (
        structure["views"]["order_changed"] and structure["views"]["ignored_entries"]["after"]["count"] == 1
    )
    change = next(item for item in nodes["modified"] if item["id"] == "revenue")
    assert change["changed_fields"] == ["expression"]
    assert change["field_diffs"] == {"expression": {"before": "kept", "after": "kept + 1"}}
    assert structure["checks"]["modified"][0]["id"] == "check_1"
    graph = structure["graph_delta"]
    assert graph["added_nodes"] == ["created"] and graph["removed_nodes"] == ["removed", "gone"]
    assert {"source": "revenue", "target": "created", "kind": "qualitative", "periods": None} in graph[
        "added_edges"
    ]
    assert "before_graph" not in result.model_dump() and "after_graph" not in result.model_dump()
    outputs = result.output_deltas
    assert "helper" not in outputs
    assert outputs["created"]["status"] == "added" and outputs["gone"]["status"] == "removed"
    assert outputs["shape"]["status"] == "kind_changed" and outputs["units"]["status"] == "unit_changed"
    assert outputs["units"]["delta"] is None
    by_period = outputs["revenue"]["periods"]
    assert by_period["common"] == {"status": "changed", "before": 1, "after": 2, "delta": 1, "delta_pct": 1}
    assert by_period["only_old"]["status"] == "removed" and by_period["only_new"]["status"] == "added"
    assert by_period["shared_null"] == {
        "status": "unchanged",
        "before": None,
        "after": None,
        "delta": None,
        "delta_pct": None,
    }
    affected = {entry["scenario_id"]: entry for entry in result.affected_scenarios}
    plan = affected["plan"]
    assert plan["removed_assumptions"] == ["removed"] and plan["already_dangling_assumptions"] == [
        "dangling"
    ]
    assert plan["changed_unit_or_scale_assumptions"] == [
        {
            "id": "changed",
            "before_unit": "shares",
            "after_unit": "USD",
            "before_currency": None,
            "after_currency": None,
            "before_scale": 1,
            "after_scale": 1000,
        }
    ]
    assert affected["array"]["error"] == "invalid_scenario_overrides"
    assert affected["broken"]["error"] == "invalid_asset_json"
    assert {d.code for d in result.candidate_diagnostics} >= {
        "invalid_model_entry",
        "duplicate_model_identifier",
        "invalid_model_identifier",
        "expression_missing",
    }
    assert [alert["code"] for alert in result.candidate_belief_alerts] == ["belief_missing"]
    selected_bad = diff_model(project, MID, ModelDiffRequest(candidate=candidate, scenario_id="broken"))
    assert "invalid_asset_json" in {d.code for d in selected_bad.candidate_diagnostics}


def test_same_data_capture_reads_once_and_releases_the_only_lock_before_evaluation(studio, monkeypatch):
    project, _ = studio
    before = project.put(MODEL, definition())
    sales = project.put(TABLE, table(10))
    other = project.put("base/tables/context.csv", table(9))
    scenario = project.put(f"models/{MID}/scenarios/base.json", {"overrides": {}})
    b = ledger.create_belief(project, {"belief_id": "b", "kind": "my_call", "evidence_status": "verified"})
    candidate = definition(
        2,
        nodes=[
            {"id": "target", "expression": "sales * 2", "belief_refs": ["b"]},
            {"id": "spare", "kind": "qualitative"},
        ],
    )
    candidate["inputs"].append({"id": "context", "table_ref": "context", "value_column": "value"})
    original_lock = modeling.write_lock
    original_read = project._read_raw_unlocked
    owner = Workspace(project.root.parent.parent).project(project.slug)
    calls, locked = [], []

    @contextmanager
    def single_lock(path):
        assert not locked and path == project.lock
        calls.append("lock")
        with original_lock(path):
            locked.append(True)
            yield
            locked.pop()
        owner.put(TABLE, table(90))
        ledger.update_belief(owner, "b", {"evidence_status": "contested"})

    def read(aid):
        assert locked
        calls.append(aid)
        return original_read(aid)

    def no_live_reads(*args):
        pytest.fail("The preview must use only its captured files")

    with monkeypatch.context() as patch:
        patch.setattr(modeling, "write_lock", single_lock)
        patch.setattr(project, "_read_raw_unlocked", read)
        patch.setattr(project, "get", no_live_reads)
        result = diff_model(project, MID, ModelDiffRequest(candidate=candidate))

    assert Counter(calls) == {
        "lock": 1,
        "project.json": 1,
        MODEL: 1,
        TABLE: 1,
        other.aid: 1,
        scenario.aid: 1,
        "ledger/beliefs/b.json": 1,
    }
    assert result.before_etag == before.etag
    assert result.data_etags == {
        TABLE: sales.etag,
        other.aid: other.etag,
        scenario.aid: scenario.etag,
        "ledger/beliefs/b.json": b["etag"],
    }
    assert result.output_deltas["target"]["before"] == 10
    assert result.output_deltas["target"]["after"] == 20
    assert result.candidate_belief_alerts == []
    assert project.get(TABLE).content == table(90)


def test_new_empty_model_and_corrupt_existing_model(studio):
    project, _ = studio
    request = ModelDiffRequest(candidate={})
    result = diff_model(project, MID, request)
    assert result.is_new_model and result.before_etag is None
    assert not result.output_deltas and not result.candidate_diagnostics
    assert not project.paths(MODEL)[0].exists()
    assert Model(project, MID, definition={}).definition == {}
    asset = project.put(MODEL, {"label": "unversioned draft"})
    assert diff_model(project, MID, request).before_etag == asset.etag
    project.paths(MODEL)[0].write_bytes(b"{")
    with pytest.raises(ValueError, match="invalid_asset_json"):
        diff_model(project, MID, request)


@pytest.mark.parametrize("bad", [[], None, {"x": float("nan")}, {"x": float("inf")}, {"x": -float("inf")}])
def test_normalization_rejects_nonobjects_and_nonfinite_json(bad):
    with pytest.raises(ValueError, match="invalid_model_candidate"):
        normalize_model_candidate(MID, bad)
    assert normalize_model_candidate(MID, {}) == {"model_id": MID}
    with pytest.raises(ValueError, match="model_id_mismatch"):
        normalize_model_candidate(MID, {"model_id": "another"})


def test_pending_preview_reports_sibling_table_and_review_undo_is_atomic(studio):
    project, cache = studio
    original = project.put(MODEL, definition())
    project.paths(MODEL)[0].write_bytes(
        b"\xef\xbb\xbf" + json_bytes(original.content).replace(b"\n", b"\r\n")
    )
    original_table = project.put(TABLE, table(10, "Old metadata"))
    proposal = submit(
        project,
        proposal_item("model", model_id=MID, model=definition(2), human_override={"model": definition(99)}),
        proposal_item("sales", "upsert_table", table_id="sales", **table(20, "New metadata")),
        base_etags={MODEL: project.etag(MODEL), TABLE: original_table.etag},
    )
    request = ModelDiffRequest(round_id=RID, item_id="model")
    result = diff_model(project, MID, request)
    assert result.proposal_etag == proposal["proposal_etag"]
    assert result.related_table_items == [{"item_id": "sales", "table_id": "sales", "title": "sales"}]
    assert result.preview_scope == "single_item_same_data"
    assert result.output_deltas["target"]["before"] == 10 and result.output_deltas["target"]["after"] == 20
    for mid, item, status, code in (
        ("wrong", "model", 400, "model_id_mismatch"),
        (MID, "sales", 400, "invalid_proposal_op"),
        (MID, "absent", 404, "proposal_item_not_found"),
    ):
        with pytest.raises(WorkspaceError, match=code) as err:
            diff_model(project, mid, ModelDiffRequest(round_id=RID, item_id=item))
        assert err.value.status == status
    threads.open_thread(project, {"round_id": "empty"})
    with pytest.raises(WorkspaceError, match="proposal_item_not_found"):
        diff_model(project, MID, ModelDiffRequest(round_id="empty", item_id="model"))

    preimages = {aid: project._read_raw_unlocked(aid) for aid in project.ids()}
    promoted = review(project, cache, proposal, "model", "sales")
    assert promoted["counts"]["accepted"] == 2
    assert project.get(MODEL).content == {"model_id": MID, **definition(2)}
    assert Model(project, MID).run(RunRequest())["outputs"]["target"]["value"] == 40
    with pytest.raises(WorkspaceError, match="proposal_item_not_pending") as err:
        diff_model(project, MID, request)
    assert err.value.status == 409
    meta = project.paths(TABLE)[1]
    post_meta = meta.read_bytes()
    post_model = project.paths(MODEL)[0].read_bytes()
    meta.write_bytes(json_bytes({"title": "Human edit after promotion"}))
    with pytest.raises(WorkspaceError, match="undo_post_etag_mismatch") as err:
        threads.undo_thread(project, cache, RID, "promotion")
    assert err.value.status == 412 and err.value.details["drifted_paths"] == [
        "research/tables/sales.meta.json"
    ]
    assert project.paths(MODEL)[0].read_bytes() == post_model
    assert project.get(TABLE).content["csv"] == table(20)["csv"]
    meta.write_bytes(post_meta)
    assert threads.undo_thread(project, cache, RID, "promotion")["thread"] == proposal
    assert {aid: project._read_raw_unlocked(aid) for aid in project.ids()} == preimages
    threads.archive_thread(project, RID)
    with pytest.raises(WorkspaceError, match="thread_archived") as err:
        diff_model(project, MID, request)
    assert err.value.status == 409


def test_duplicate_accepts_block_all_writes_but_rebut_and_human_override_work(studio):
    project, cache = studio
    detail = submit(
        project,
        proposal_item("first", model_id=MID, model={"title": "Draft"}),
        proposal_item("second", model_id=MID, model={"title": "Alternative"}),
    )
    with pytest.raises(WorkspaceError, match="duplicate_model_revision_in_batch") as err:
        review(project, cache, detail, "first", "second")
    assert err.value.status == 409 and err.value.details["model_id"] == MID
    assert not cache.exists() and threads.get_thread(project, RID) == detail
    invalid = {"item_id": "first", "action": "accept", "human_override": {"model": None}}
    with pytest.raises(ValueError, match="invalid_model_candidate"):
        review(project, cache, detail, invalid)
    wrong = {"item_id": "first", "action": "accept", "human_override": {"model": {"model_id": "other"}}}
    with pytest.raises(ValueError, match="model_id_mismatch"):
        review(project, cache, detail, wrong, force=True)
    exact = {
        "item_id": "first",
        "action": "accept",
        "human_override": {"model": {"title": "Human revision"}},
    }
    rebut = {"item_id": "second", "action": "rebut", "rebuttal_text": "Keep the current evidence."}
    result = review(project, cache, detail, exact, rebut)
    assert result["counts"] == {"pending": 0, "accepted": 1, "rejected": 0, "rebutted": 1}
    assert project.get(MODEL).content == {"model_id": MID, "title": "Human revision"}
    assert ledger.list_annotations(project)[0]["target_uri"] == "rs://topic/thread/revision#item=second"
    threads.undo_thread(project, cache, RID, "promotion")
    assert not project.paths(MODEL)[0].exists() and ledger.list_annotations(project) == []


@pytest.mark.parametrize(
    ("exists", "mode", "error"),
    [
        (True, "omitted", "base_etag_required"),
        (True, "null", "base_etag_mismatch"),
        (True, "stale", "base_etag_mismatch"),
        (True, "match", None),
        (False, "omitted", None),
        (False, "null", None),
        (False, "stale", "base_etag_mismatch"),
    ],
)
def test_model_proposal_base_etag_three_states_and_force_scope(studio, exists, mode, error):
    project, cache = studio
    original = project.put(MODEL, {"title": "Before"}) if exists else None
    tag = original.etag if mode == "match" else "old-hash" if mode == "stale" else None
    etags = {} if mode == "omitted" else {MODEL: tag}
    detail = submit(project, proposal_item("model", model_id=MID, model={}), base_etags=etags)
    if error:
        with pytest.raises(WorkspaceError, match=error) as err:
            review(project, cache, detail, "model")
        assert err.value.status == 412 and err.value.details["aid"] == MODEL
        assert not cache.exists()
    with pytest.raises(WorkspaceError, match="proposal_etag_mismatch") as err:
        review(project, cache, detail, "model", force=True, proposal_etag="unrelated")
    assert err.value.status == 412
    review(project, cache, detail, "model", force=bool(error))
    assert project.get(MODEL).content == {"model_id": MID}
