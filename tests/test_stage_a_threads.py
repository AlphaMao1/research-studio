import json
from base64 import b64decode
from collections import Counter
from concurrent.futures import ThreadPoolExecutor

import pytest
from studio_core import focus, ledger, threads, views
from studio_core.contracts import ResolveRequest
from studio_core.workspace import Workspace, WorkspaceError

RID = "research-round"
BELIEF = "ledger/beliefs/human.json"
ANNOTATION = "ledger/annotations/request.json"
DOC = "research/overview.md"
SOURCE = "base/sources/annual.json"
TABLE = "research/tables/peers.csv"
CHART = "research/charts/peers.json"


@pytest.fixture
def round_project(tmp_path):
    workspace = Workspace(tmp_path / "workspace")
    workspace.init({"slug": "topic"})
    project = workspace.project("topic")
    threads.open_thread(project, {"round_id": RID})
    return project, tmp_path / "cache"


def item(item_id, op="upsert_document", **payload):
    return {"item_id": item_id, "op": op, "payload": payload}


def submit(project, items, *, base_etags=None, expected_etag=None, rid=RID):
    return threads.submit_proposal(
        project,
        rid,
        {
            "summary": "探索草稿",
            "items": items,
            "base_etags": base_etags or {},
            "expected_etag": expected_etag,
        },
    )


def decision(item_id, action="accept", **fields):
    return {"item_id": item_id, "action": action, **fields}


def review_request(detail, promote_id, decisions, **fields):
    return {
        "promote_id": promote_id,
        "proposal_etag": detail["proposal_etag"],
        "decisions": decisions,
        **fields,
    }


def snapshot(cache, promote_id):
    return cache / f"studio-runtime/undo/topic/{promote_id}.json"


def test_eight_operations_one_write_per_path_rebut_idempotence_and_exact_undo(round_project, monkeypatch):
    project, cache = round_project
    old = ledger.create_belief(
        project,
        {
            "belief_id": "human",
            "kind": "my_call",
            "statement": "人类判断",
            "source_refs": ["manual"],
        },
    )
    ann = ledger.create_annotation(
        project,
        {
            "annotation_id": "request",
            "target_uri": "rs://topic/belief/human",
            "body": "需要佐证",
        },
    )
    old_asset = project.put(DOC, "# 原正文")
    original_doc = ("\ufeff" + old_asset.content + "\r\n").encode("utf-8")
    project.paths(DOC)[0].write_bytes(original_doc)
    anchor = {"anchor_id": "a", "quote": "原引文", "pdf_page": 7}
    source = project.put(
        SOURCE, {"source_id": "annual", "url": "https://example.test/a", "anchors": [anchor]}
    )
    focus.set_focus(project, cache, {"active_target": "rs://topic/doc/overview", "user_note": "保留选区"})
    focus_file = cache / "studio-runtime/focus/topic.json"
    original_focus = focus_file.read_bytes()
    assert threads.save_notes(project, RID, "探索笔记\n", None).kind == "thread_notes"

    items = [
        item(
            "source",
            "add_source",
            source_id="annual",
            anchors=[anchor, {"anchor_id": "b", "quote": "佐证"}],
        ),
        item("notes_1", doc_slug="overview", mode="append", markdown="第一段\r\n"),
        item("notes_2", doc_slug="overview", mode="append", markdown="第二段\r\n"),
        item("table", "upsert_table", table_id="peers", csv="ticker\nABC\n", metadata={"title": "同业"}),
        item("chart", "upsert_chart", chart_id="peers", spec={"chart_type": "bar", "table_ref": "peers"}),
        item(
            "evidence_1",
            "attach_evidence_to_belief",
            belief_id="human",
            source_refs=["annual#a", "manual"],
            evidence_status="verified",
            statement="代理改写",
        ),
        item("evidence_2", "attach_evidence_to_belief", belief_id="human", source_refs=["annual#b"]),
        item(
            "challenge",
            "challenge_belief",
            belief_id="human",
            counter_evidence="反证",
            source_refs=["annual#b"],
            suggested_statement="代理建议",
            revise=True,
            new_belief_id="forged",
        ),
        item("belief", "propose_belief", belief_id="new", statement="代理草稿", title="草稿"),
        item(
            "address",
            "address_annotation",
            annotation_id="request",
            response_summary="已补充",
            status="resolved",
        ),
        item("reject"),
        item("rebut"),
    ]
    detail = submit(
        project,
        items,
        base_etags={
            DOC: project.etag(DOC),
            BELIEF: old["etag"],
            ANNOTATION: ann["etag"],
            SOURCE: source.etag,
            TABLE: None,
        },
    )
    assert detail["status"] == "ready_for_review" and detail["counts"]["pending"] == len(items)
    pre_assets = {aid: project._read_raw_unlocked(aid) for aid in project.ids()}

    writes = []
    original_atomic = threads.atomic_bytes

    def track(path, content):
        writes.append(path)
        if path.is_relative_to(project.root):
            assert snapshot(cache, "promote").is_file()
        original_atomic(path, content)

    monkeypatch.setattr(threads, "atomic_bytes", track)
    requests = [decision(x["item_id"]) for x in items[:-2]]
    requests[5] = decision("evidence_1", human_override={"statement": "也不能改写"})
    requests[8] = decision(
        "belief", human_override={"title": "我确认的判断", "statement": "亲笔", "kind": "hunch"}
    )
    requests += [decision("reject", "reject"), decision("rebut", "rebut", rebuttal_text="人类反驳理由")]
    body = review_request(detail, "promote", requests)
    promoted = threads.review_thread(project, cache, RID, body)
    assert promoted["status"] == "reviewed"
    assert promoted["counts"] == {"pending": 0, "accepted": 10, "rejected": 1, "rebutted": 1}
    assert set(Counter(writes).values()) == {1}
    assert project.paths(DOC)[0].read_bytes() == original_doc + "第一段\r\n第二段\r\n".encode()
    assert [x["anchor_id"] for x in project.get(SOURCE).content["anchors"]] == ["a", "b"]
    assert project.get(TABLE).content["metadata"]["title"] == "同业"
    assert project.get(CHART).content["table_ref"] == "peers"
    current = ledger.get_belief(project, "human")
    assert current["statement"] == "人类判断"
    assert current["source_refs"] == ["manual", "annual#a", "annual#b"]
    assert current["evidence_status"] == "contested" and current["superseded_by"] is None
    assert current["counter_evidence"][0]["suggested_statement"] == "代理建议"
    assert current["counter_evidence"][0]["counter_evidence"] == "反证"
    assert not project.paths("ledger/beliefs/forged.json")[0].exists()
    assert ledger.get_belief(project, "new")["statement"] == "亲笔"
    assert ledger.get_belief(project, "new")["origin_thread_id"] == RID
    addressed = ledger.get_annotation(project, "request")
    assert (addressed["status"], addressed["response_summary"], addressed["addressed_by_thread"]) == (
        "addressed",
        "已补充",
        RID,
    )
    visible = focus.get_focus(project, cache)["active_annotations"]
    assert len(visible) == 1 and visible[0]["body"] == "人类反驳理由"
    rebuttal = visible[0]
    assert rebuttal["target_uri"] == f"rs://topic/thread/{RID}#item=rebut"
    assert views.resolve(project, ResolveRequest(markdown=rebuttal["target_uri"]))["rs_links"][0]["valid"]
    assert focus_file.read_bytes() == original_focus and project.get(f"threads/{RID}/notes.md").content
    reviewed = threads.get_thread(project, RID)
    assert reviewed["proposal"]["items"][-1]["rebuttal_annotation_id"] == rebuttal["annotation_id"]
    assert reviewed["last_promote_id"] == "promote"
    assert threads.list_threads(project)[0]["counts"] == promoted["counts"]
    assert threads.review_thread(project, cache, RID, {**body, "proposal_etag": "wrong"}) == promoted
    assert set(Counter(writes).values()) == {1}
    before = json.loads(snapshot(cache, "promote").read_bytes())
    assert b64decode(before["before"][DOC]["data_b64"]) == original_doc
    assert before["before"]["research/tables/peers.meta.json"] == {"existed": False}
    assert before["post_etags"]["research/tables/peers.meta.json"]
    assert before["result"] == promoted and before["undone"] is False

    undone = threads.undo_thread(project, cache, RID, "promote")
    assert undone["thread"] == detail and undone["undone"]
    assert {aid: project._read_raw_unlocked(aid) for aid in project.ids()} == pre_assets
    assert json.loads(snapshot(cache, "promote").read_bytes())["undone"] is True
    assert threads.review_thread(project, cache, RID, body) == promoted
    assert threads.get_thread(project, RID) == detail
    assert focus_file.read_bytes() == original_focus


def test_draft_preconditions_frozen_items_and_archival(round_project):
    project, cache = round_project
    assert threads.get_thread(project, RID)["proposal_etag"] is None
    with pytest.raises(WorkspaceError, match="expected_etag_required") as err:
        threads.save_notes(project, RID, "note")
    assert err.value.status == 428
    note = threads.save_notes(project, RID, "中文草稿", None)
    with pytest.raises(WorkspaceError, match="etag_mismatch") as err:
        threads.save_notes(project, RID, "stale", None)
    assert err.value.status == 412 and err.value.latest == note
    assert threads.save_notes(project, RID, "最新草稿", f'"{note.etag}"').content == "最新草稿"
    with pytest.raises(WorkspaceError, match="expected_etag_required"):
        threads.submit_proposal(project, RID, {"items": []})
    detail = submit(project, [item("old"), item("draft")])
    with pytest.raises(WorkspaceError, match="etag_mismatch"):
        submit(project, [item("draft")])
    first = threads.review_thread(
        project, cache, RID, review_request(detail, "a", [decision("old", "reject")])
    )
    assert first["status"] == "ready_for_review" and first["counts"]["pending"] == 1
    latest = threads.get_thread(project, RID)
    decided = latest["proposal"]["items"][0]
    with pytest.raises(WorkspaceError, match="proposal_item_frozen"):
        submit(project, [item("old", doc_slug="rewrite")], expected_etag=latest["proposal_etag"])
    with pytest.raises(WorkspaceError, match="proposal_item_must_be_pending"):
        submit(project, [{**item("forged"), "status": "accepted"}], expected_etag=latest["proposal_etag"])
    second = submit(project, [item("new")], expected_etag=latest["proposal_etag"])
    assert second["proposal"]["items"][0] == decided
    with pytest.raises(WorkspaceError, match="proposal_item_not_pending"):
        threads.review_thread(project, cache, RID, review_request(second, "b", [decision("old")]))
    final = threads.review_thread(
        project, cache, RID, review_request(second, "b", [decision("new", "reject")])
    )
    assert final["status"] == "reviewed" and final["counts"]["rejected"] == 2
    assert threads.archive_thread(project, RID)["status"] == "archived"
    assert threads.archive_thread(project, RID)["status"] == "archived"
    with pytest.raises(WorkspaceError, match="thread_archived"):
        threads.save_notes(project, RID, "stale", None)
    with pytest.raises(WorkspaceError, match="thread_archived"):
        submit(project, [], expected_etag=final["proposal_etag"])


@pytest.mark.parametrize(
    ("mode", "code"),
    [
        ("missing", "base_etag_required"),
        ("null", "base_etag_mismatch"),
        ("stale", "base_etag_mismatch"),
    ],
)
def test_base_etag_three_states_and_force_never_bypasses_proposal_tag(round_project, mode, code):
    project, cache = round_project
    original = project.put(DOC, "Original")
    etags = {} if mode == "missing" else {DOC: None if mode == "null" else "old"}
    detail = submit(project, [item("rewrite", doc_slug="overview", markdown="Revised")], base_etags=etags)
    req = review_request(detail, "batch", [decision("rewrite")])
    with pytest.raises(WorkspaceError, match=code) as err:
        threads.review_thread(project, cache, RID, req)
    assert err.value.status == 412 and err.value.payload()["aid"] == DOC
    assert err.value.payload()["etag"] == original.etag
    with pytest.raises(WorkspaceError, match="proposal_etag_mismatch") as err:
        threads.review_thread(project, cache, RID, {**req, "force": True, "proposal_etag": "stale"})
    assert err.value.status == 412
    assert not cache.exists() and project.get(DOC) == original
    threads.review_thread(project, cache, RID, {**req, "force": True})
    assert project.get(DOC).content == "Revised"


def test_table_combined_baseline_and_undo_physical_meta_drift(round_project):
    project, cache = round_project
    pre = project.put(TABLE, {"csv": "c\na\n", "metadata": {"title": "before"}})
    tab = item("peers", "upsert_table", table_id="peers", csv="c\nb\n", metadata={"title": "after"})
    detail = submit(project, [tab], base_etags={TABLE: pre.etag})
    meta = project.paths(TABLE)[1]
    meta.write_bytes(b'{"title":"manual"}\n')
    with pytest.raises(WorkspaceError, match="base_etag_mismatch") as err:
        threads.review_thread(project, cache, RID, review_request(detail, "stale", [decision("peers")]))
    assert err.value.status == 412 and err.value.latest.etag == project.etag(TABLE)
    detail = submit(
        project, [tab], base_etags={TABLE: project.etag(TABLE)}, expected_etag=detail["proposal_etag"]
    )
    receipt = threads.review_thread(
        project, cache, RID, review_request(detail, "success", [decision("peers")])
    )
    meta.write_bytes(b'{"title":"human edit after promotion"}\n')
    with pytest.raises(WorkspaceError, match="undo_post_etag_mismatch") as err:
        threads.undo_thread(project, cache, RID, "success")
    assert err.value.status == 412
    assert err.value.payload()["drifted_paths"] == ["research/tables/peers.meta.json"]
    assert project.get(TABLE).content["csv"] == "c\nb\n"
    assert threads.get_thread(project, RID)["proposal_etag"] == receipt["proposal_etag"]


@pytest.mark.parametrize(
    ("changed", "code"),
    [
        ({"anchors": [{"anchor_id": "a", "quote": "Changed"}]}, "source_anchor_conflict"),
        ({"url": "https://example.test/other"}, "source_identity_conflict"),
        ({"library_sha256": "b" * 64}, "source_identity_conflict"),
    ],
)
def test_existing_source_identity_and_anchor_require_force(round_project, changed, code):
    project, cache = round_project
    base = {
        "source_id": "annual",
        "url": "https://example.test/original",
        "library_sha256": "a" * 64,
        "anchors": [{"anchor_id": "a", "quote": "Original", "pdf_page": 1}],
    }
    asset = project.put(SOURCE, base)
    proposal = item("source", "add_source", source_id="annual", **changed)
    detail = submit(project, [proposal], base_etags={SOURCE: asset.etag})
    req = review_request(detail, "replace", [decision("source")])
    with pytest.raises(WorkspaceError, match=code) as err:
        threads.review_thread(project, cache, RID, req)
    assert err.value.status == 409 and project.get(SOURCE).content == base
    threads.review_thread(project, cache, RID, {**req, "force": True})
    actual = project.get(SOURCE).content
    if "anchors" in changed:
        assert actual["anchors"] == [{"anchor_id": "a", "quote": "Changed", "pdf_page": 1}]
    else:
        assert actual == {**base, **changed}


def test_human_override_is_required_for_a_challenge_revision(round_project):
    project, cache = round_project
    base = ledger.create_belief(
        project, {"belief_id": "human", "statement": "原始人类判断", "kind": "my_call"}
    )
    challenge = item(
        "challenge",
        "challenge_belief",
        belief_id="human",
        counter_evidence="反证",
        suggested_statement="代理建议",
        statement="代理写的",
        new_belief_id="fake",
        revise=True,
    )
    detail = submit(
        project, [challenge], base_etags={BELIEF: base["etag"], "ledger/beliefs/new.json": None}
    )
    no_statement = decision("challenge", human_override={"new_belief_id": "new", "revise": True})
    with pytest.raises(ValueError, match="human_revision_statement_required"):
        threads.review_thread(project, cache, RID, review_request(detail, "revise", [no_statement]))
    assert ledger.get_belief(project, "human") == base and not cache.exists()
    yes = decision(
        "challenge", human_override={"new_belief_id": "new", "revise": True, "statement": "亲笔观点"}
    )
    threads.review_thread(project, cache, RID, review_request(detail, "revise", [yes]))
    old, new = ledger.list_beliefs(project)
    assert (old["statement"], old["superseded_by"], old["evidence_status"]) == (
        "原始人类判断",
        "new",
        "contested",
    )
    assert (new["statement"], new["supersedes"], new["origin_thread_id"]) == ("亲笔观点", "human", RID)
    assert not project.paths("ledger/beliefs/fake.json")[0].exists()


def test_only_latest_promotion_can_be_undone_and_missing_snapshot_is_explicit(round_project):
    project, cache = round_project
    detail = submit(project, [item("first"), item("second")])
    a = threads.review_thread(
        project, cache, RID, review_request(detail, "first", [decision("first", "reject")])
    )
    later = threads.get_thread(project, RID)
    req = review_request(later, "second", [decision("second", "reject")])
    b = threads.review_thread(project, cache, RID, req)
    with pytest.raises(WorkspaceError, match="undo_not_last_promote") as err:
        threads.undo_thread(project, cache, RID, "first")
    assert err.value.status == 409
    saved = snapshot(cache, "second").read_bytes()
    snapshot(cache, "second").unlink()
    with pytest.raises(WorkspaceError, match="undo_snapshot_unavailable") as err:
        threads.undo_thread(project, cache, RID, "second")
    assert err.value.status == 409
    assert threads.review_thread(project, cache, RID, req) == b
    snapshot(cache, "second").write_bytes(saved)
    assert (
        threads.undo_thread(project, cache, RID, "second")["thread"]["last_promote_id"] == a["promote_id"]
    )
    assert threads.undo_thread(project, cache, RID, "first")["thread"] == detail


@pytest.mark.parametrize("external_edit", [False, True])
def test_partial_review_compensates_only_unchanged_postimages(round_project, monkeypatch, external_edit):
    project, cache = round_project
    original = project.put(DOC, "Original")
    detail = submit(
        project,
        [
            item("doc", doc_slug="overview", markdown="++", mode="append"),
            item("chart", "upsert_chart", chart_id="peers", spec={}),
        ],
        base_etags={DOC: original.etag},
    )
    req = review_request(detail, "failure", [decision("doc"), decision("chart")])
    original_atomic = threads.atomic_bytes

    def fail_chart(path, content):
        if path == project.paths(CHART)[0]:
            assert snapshot(cache, "failure").exists()
            if external_edit:
                original_atomic(project.paths(DOC)[0], b"Manual edit")
            raise PermissionError("simulated Windows file handle")
        original_atomic(path, content)

    with monkeypatch.context() as patch:
        patch.setattr(threads, "atomic_bytes", fail_chart)
        with pytest.raises(WorkspaceError, match="review_write_failed") as err:
            threads.review_thread(project, cache, RID, req)
    assert err.value.payload()["unrestored_paths"] == ([DOC] if external_edit else [])
    assert project.get(DOC).content == ("Manual edit" if external_edit else "Original")
    assert threads.get_thread(project, RID) == detail and snapshot(cache, "failure").exists()
    if external_edit:
        with pytest.raises(WorkspaceError, match="review_snapshot_pending") as err:
            threads.review_thread(project, cache, RID, {**req, "force": True})
        assert err.value.payload()["unrestored_paths"] == [DOC]
    else:
        assert threads.review_thread(project, cache, RID, req)["status"] == "reviewed"
        assert project.get(DOC).content == "Original++"


def test_undo_mark_failure_compensates_and_leaves_the_batch_retriable(round_project, monkeypatch):
    project, cache = round_project
    detail = submit(project, [item("doc", doc_slug="overview", markdown="New")])
    receipt = threads.review_thread(project, cache, RID, review_request(detail, "batch", [decision("doc")]))
    path = snapshot(cache, "batch")
    original_atomic = threads.atomic_bytes

    def fail_mark(target, content):
        if target == path:
            raise PermissionError("simulated cache write failure")
        original_atomic(target, content)

    with monkeypatch.context() as patch:
        patch.setattr(threads, "atomic_bytes", fail_mark)
        with pytest.raises(WorkspaceError, match="undo_write_failed") as err:
            threads.undo_thread(project, cache, RID, "batch")
    assert err.value.payload()["unrestored_paths"] == []
    assert project.get(DOC).content == "New" and json.loads(path.read_bytes())["undone"] is False
    assert threads.get_thread(project, RID)["proposal_etag"] == receipt["proposal_etag"]
    assert threads.undo_thread(project, cache, RID, "batch")["thread"] == detail


def test_concurrent_review_same_id_is_serialized_and_does_not_repeat_append(round_project):
    project, cache = round_project
    original = project.put(DOC, "Original")
    detail = submit(
        project,
        [item("append", doc_slug="overview", markdown="+", mode="append")],
        base_etags={DOC: original.etag},
    )
    req = review_request(detail, "batch", [decision("append")])
    with ThreadPoolExecutor(max_workers=2) as pool:
        first, second = pool.map(lambda _: threads.review_thread(project, cache, RID, req), range(2))
    assert first == second
    assert project.get(DOC).content == "Original+"
