import asyncio
import json
import os
from concurrent.futures import ThreadPoolExecutor
from contextlib import aclosing
from pathlib import PurePosixPath

import pytest
from research_data import cli as data_cli
from research_data import env as studio_env
from studio_core import cli, events, focus, ledger, threads, views
from studio_core.api import create_app
from studio_core.contracts import ResolveRequest
from studio_core.workspace import Workspace, WorkspaceError, asset_for_file, json_bytes


@pytest.fixture
def project(tmp_path):
    workspace = Workspace(tmp_path / "workspace")
    workspace.init({"slug": "topic", "title": "示例", "stance": {"direction": "watch"}})
    return workspace.project("topic")


def test_env_uses_explicit_file_then_source_root_and_never_cwd(tmp_path, monkeypatch, capsys):
    source_root = tmp_path / "source"
    source_root.mkdir()
    monkeypatch.setattr(
        studio_env, "__file__", str(source_root / "packages/data-engine/src/research_data/env.py")
    )
    cwd = tmp_path / "research-project"
    cwd.mkdir()
    monkeypatch.chdir(cwd)
    monkeypatch.setattr(os, "environ", os.environ.copy())
    monkeypatch.delenv("RESEARCH_STUDIO_ENV_FILE", raising=False)
    monkeypatch.setenv("STAGE_A_PRIORITY", "shell")
    (cwd / ".env").write_text("STAGE_A_CWD=never\n", encoding="utf-8")
    root_env = source_root / ".env"
    root_env.write_text("STAGE_A_ROOT=loaded\n", encoding="utf-8")
    explicit = tmp_path / "explicit.env"
    explicit.write_text(
        "# comment\nSTAGE_A_PRIORITY=dotenv\nexport STAGE_A_PLAIN = hello # ignored\n"
        'STAGE_A_QUOTED=" # kept \\"quoted\\" " # ignored\n'
        "STAGE_A_WINDOWS='D:\\test\\cache#name'\nSTAGE_A_HASH=abc#def\n"
        "STAGE_A_EMPTY= # empty\nSTAGE_A_BAD='not closed\n",
        encoding="utf-8-sig",
    )
    monkeypatch.setenv("RESEARCH_STUDIO_ENV_FILE", str(explicit))
    studio_env.load_studio_env()
    assert os.environ["STAGE_A_PRIORITY"] == "shell"
    assert os.environ["STAGE_A_PLAIN"] == "hello"
    assert os.environ["STAGE_A_QUOTED"] == ' # kept "quoted" '
    assert os.environ["STAGE_A_WINDOWS"] == r"D:\test\cache#name"
    assert os.environ["STAGE_A_HASH"] == "abc#def"
    assert os.environ["STAGE_A_EMPTY"] == ""
    assert not {"STAGE_A_CWD", "STAGE_A_ROOT", "STAGE_A_BAD"} & os.environ.keys()

    explicit.write_text("STAGE_A_PLAIN=wrong\n", encoding="utf-8")
    studio_env.load_studio_env()
    assert os.environ["STAGE_A_PLAIN"] == "hello"
    monkeypatch.setenv("RESEARCH_STUDIO_ENV_FILE", str(tmp_path / "missing.env"))
    studio_env.load_studio_env()
    assert "STAGE_A_ROOT" not in os.environ
    monkeypatch.delenv("RESEARCH_STUDIO_ENV_FILE")
    studio_env.load_studio_env()
    assert os.environ["STAGE_A_ROOT"] == "loaded" and "STAGE_A_CWD" not in os.environ
    assert capsys.readouterr() == ("", "")


def test_env_entry_points_and_explicit_location_precedence(tmp_path, monkeypatch, capsys):
    selected = Workspace(tmp_path / "configured")
    selected.init({"slug": "configured"})
    alternate = Workspace(tmp_path / "explicit")
    alternate.init({"slug": "explicit"})
    cache = tmp_path / "cache"
    monkeypatch.setattr(os, "environ", os.environ.copy())
    monkeypatch.delenv("RESEARCH_WORKSPACE_DIR", raising=False)
    monkeypatch.delenv("RESEARCH_CACHE_DIR", raising=False)
    monkeypatch.delenv("TIINGO_API_KEY", raising=False)
    path = tmp_path / "defaults.env"
    path.write_text(
        f"RESEARCH_WORKSPACE_DIR={selected.root}\nRESEARCH_CACHE_DIR={cache}\n"
        "TIINGO_API_KEY=test-only-fake-key\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("RESEARCH_STUDIO_ENV_FILE", str(path))
    assert create_app(web_dist_dir=tmp_path).state.workspace.root == selected.root
    assert create_app(cache, alternate.root, tmp_path).state.workspace.root == alternate.root
    monkeypatch.delenv("RESEARCH_WORKSPACE_DIR")
    assert cli.main(["project", "list"]) == 0
    assert json.loads(capsys.readouterr().out)["projects"][0]["slug"] == "configured"
    assert cli.main(["--workspace-dir", str(alternate.root), "project", "list"]) == 0
    assert json.loads(capsys.readouterr().out)["projects"][0]["slug"] == "explicit"
    monkeypatch.delenv("TIINGO_API_KEY")
    assert data_cli.main(["catalog", "--cache-dir", str(cache)]) == 0
    data = capsys.readouterr().out
    assert json.loads(data)["result"]["providers"]["tiingo"] == "configured"
    assert "test-only-fake-key" not in data


def test_managed_assets_are_readable_and_generic_writes_are_forbidden(project):
    ledger.create_belief(project, {"belief_id": "draft.meta"})
    ledger.create_annotation(project, {"annotation_id": "note"})
    threads.open_thread(project, {"round_id": "round"})
    threads.save_notes(project, "round", "# 草稿\n\n汉字\n", None)
    threads.submit_proposal(project, "round", {"expected_etag": None})
    expected = {
        "ledger/beliefs/draft.meta.json": "belief",
        "ledger/annotations/note.json": "annotation",
        "threads/round/thread.json": "thread",
        "threads/round/notes.md": "thread_notes",
        "threads/round/proposal.json": "proposal",
    }
    assert set(project.ids()) == {"project.json", *expected}
    for aid, kind in expected.items():
        asset = project.get(aid)
        assert asset.kind == kind
        for change, options in ((project.put, {"content": {}, "create_only": True}), (project.delete, {})):
            with pytest.raises(WorkspaceError, match="asset_managed_endpoint_required") as err:
                change(aid, **options)
            assert err.value.status == 403
        assert project.etag(aid) == asset.etag
    assert project.get("threads/round/notes.md").content == "# 草稿\n\n汉字\n"
    assert asset_for_file(PurePosixPath("base/sources/filing.meta.json")) == "base/sources/filing.meta.json"
    assert asset_for_file(PurePosixPath("research/tables/peers.meta.json")) == "research/tables/peers.csv"
    show = views.show_project(project)
    assert {item["aid"] for layer in ("ledger", "threads") for item in show["assets"][layer]} == set(
        expected
    )
    assert (
        next(item for item in show["assets"]["threads"] if item["kind"] == "thread_notes")["title"]
        == "草稿"
    )


def test_belief_chain_leaves_predecessor_bytes_unchanged_and_rejects_concurrent_forks(project):
    b = ledger.create_belief(project, {"belief_id": "b", "kind": "my_call", "statement": "以前的判断"})
    original = project.paths("ledger/beliefs/b.json")[0].read_bytes()

    def revise(new_id):
        try:
            return ledger.revise_belief(
                project,
                "b",
                {
                    "new_belief_id": new_id,
                    "statement": "新判断",
                    "expected_etag": b["etag"],
                },
            )
        except WorkspaceError as exc:
            return exc

    with ThreadPoolExecutor(max_workers=2) as workers:
        results = list(workers.map(revise, ("b_one", "b_two")))
    failed = next(item for item in results if isinstance(item, WorkspaceError))
    assert (failed.status, failed.code) == (409, "belief_not_chain_tip")
    successor = next(item for item in results if isinstance(item, dict))
    sid = successor["belief_id"]
    assert successor["supersedes"] == "b" and not successor["is_revised"]
    assert project.paths("ledger/beliefs/b.json")[0].read_bytes() == original
    predecessor = ledger.get_belief(project, "b")
    assert (predecessor["kind"], predecessor["is_revised"], predecessor["superseded_by"]) == (
        "my_call",
        True,
        sid,
    )
    assert "is_revised" not in project.get("ledger/beliefs/b.json").content
    assert "superseded_by" not in project.get(f"ledger/beliefs/{sid}.json").content
    assert ledger.list_beliefs(project) == [predecessor, successor]

    with pytest.raises(WorkspaceError, match="asset_already_exists"):
        ledger.revise_belief(project, sid, {"new_belief_id": "b"})
    with pytest.raises(WorkspaceError, match="belief_supersedes_immutable"):
        ledger.update_belief(project, sid, {"supersedes": None})
    with pytest.raises(WorkspaceError, match="belief_supersedes_immutable"):
        ledger.create_belief(project, {"belief_id": "forged", "supersedes": sid})
    for bid in ("b", sid):
        with pytest.raises(WorkspaceError, match="belief_in_revision_chain") as err:
            ledger.delete_belief(project, bid)
        assert err.value.status == 409
    ledger.create_belief(project, {"belief_id": "standalone"})
    ledger.delete_belief(project, "standalone")


def test_annotation_focus_and_portable_handoff(project, tmp_path):
    cache = tmp_path / "cache"
    doc_uri = "rs://topic/doc/overview#line=2"
    project.put("research/overview.md", "# 经营研究\n签收节奏的独有段落")
    project.put(
        "base/sources/report.json",
        {
            "title": "财报",
            "url": "https://example.test/report",
            "anchors": [{"anchor_id": "signoff", "pdf_page": 7, "quote": "独有引文"}],
        },
    )
    ledger.create_belief(project, {"belief_id": "b", "statement": "原判断"})
    ledger.revise_belief(
        project,
        "b",
        {
            "new_belief_id": "tip",
            "statement": "更新后的判断",
            "source_refs": ["report#signoff"],
        },
    )
    active = ledger.create_annotation(
        project,
        {
            "annotation_id": "active",
            "target_uri": doc_uri,
            "body": "核对原始签收单",
        },
    )
    addressed = ledger.create_annotation(project, {"annotation_id": "addressed", "status": "addressed"})
    ledger.create_annotation(project, {"annotation_id": "delete"})
    ledger.delete_annotation(project, "delete")
    assert ledger.get_annotation(project, "active") == active
    assert ledger.list_annotations(project, target_uri=doc_uri) == [active]
    assert ledger.list_annotations(project, status="addressed") == [addressed]
    changed = ledger.update_annotation(project, "addressed", {"status": "resolved"})
    assert changed["status"] == "resolved"
    threads.open_thread(project, {"round_id": "active", "question": "查证签收"})
    threads.open_thread(project, {"round_id": "old"})
    threads.archive_thread(project, "old")
    assert focus.get_focus(project, cache)["focus_seq"] == 0 and not cache.exists()
    result = focus.set_focus(project, cache, {"active_surface": "research", "active_target": doc_uri})
    assert result["focus_seq"] == 1
    result = focus.set_focus(
        project,
        cache,
        {
            "pinned_refs": [{"uri": doc_uri, "label": "人类选段", "quote": "选区原文"}],
            "user_note": "研究指令",
        },
    )
    assert result["focus_seq"] == 2 and result["active_target"] == doc_uri
    assert result["active_annotations"] == [active]
    assert [item["belief_id"] for item in result["active_beliefs"]] == ["tip"]
    assert result["active_beliefs"][0]["superseded_by"] is None
    assert result["source_index"][0]["anchor_ids"] == ["signoff"]
    assert [item["round_id"] for item in result["active_threads"]] == ["active"]
    saved = cache / "studio-runtime/focus/topic.json"
    assert set(json.loads(saved.read_bytes())) == {
        "active_surface",
        "active_target",
        "pinned_refs",
        "user_note",
        "focus_seq",
        "updated_at",
    }
    handoff = focus.build_handoff_pack(project, cache)
    for excerpt in ("研究指令", "选区原文", "签收节奏的独有段落", "独有引文", "更新后的判断", "查证签收"):
        assert excerpt in handoff
    assert str(tmp_path) not in handoff
    cleared = focus.clear_focus(project, cache)
    assert (cleared["focus_seq"], cleared["active_target"], cleared["pinned_refs"]) == (3, None, [])
    assert cleared["active_annotations"] == [active]
    assert not (project.root / "studio-runtime").exists()


def test_rs_links_check_navigation_without_running_models(project, monkeypatch):
    project.put(
        "models/operating/model.json",
        {
            "assumptions": [{"id": "growth"}],
            "nodes": [{"id": "cash", "expression": "cannot calculate"}],
        },
    )
    project.put("models/operating/scenarios/upside.json", {"overrides": {"growth": 30}})
    project.put(
        "models/operating/snapshots/snap_fixed.json", {"outputs": {"cash": {"value": 5}}}, create_only=True
    )
    project.put("research/overview.md", "# Overview")
    project.put("research/tables/peers.csv", {"csv": "peer\nacme\n", "metadata": {}})
    project.put("base/sources/annual.json", {"anchors": [{"anchor_id": "profit", "pdf_page": 1}]})

    def no_model(*args, **kwargs):
        pytest.fail("rs:// navigation must not construct or evaluate a Model")

    monkeypatch.setattr(views, "Model", no_model)
    markdown = (
        "[假设](rs://topic/model/operating#assumption=growth)\n"
        "节点 rs://topic/model/operating#node=cash\n"
        "<rs://topic/model/operating#scenario=upside>\n"
        "rs://topic/model/operating#scenario=base\n"
        "参见rs://topic/doc/overview#line=900。\n"
        "rs://topic/table/research/peers#row=300,\n"
        "[@source:annual#profit] rs://topic/source/annual#anchor=profit\n"
        "rs://other/doc/overview\n"
        "rs://topic/table/missing/peers\n"
        "rs://topic/model/operating#node=missing\n"
        "rs://topic/model/snap_fixed\n"
        "\\rs://topic/doc/escaped \\<rs://topic/doc/also_escaped>\n"
        "`rs://topic/model/inline`\n"
        "多行代码 `first line\nrs://topic/doc/also_inline`\n"
        "    rs://topic/doc/indented\n"
        "~~~\nrs://topic/doc/fenced\n~~~\n"
    )
    resolved = views.resolve(project, ResolveRequest(markdown=markdown))
    links = resolved["rs_links"]
    assert [link["valid"] for link in links] == [True] * 7 + [False] * 4
    assert links[4]["uri"] == "rs://topic/doc/overview#line=900" and links[4]["line"] == 5
    assert links[5]["aid"] == "research/tables/peers.csv"
    assert [issue["code"] for issue in resolved["diagnostics"]] == [
        "rs_project_mismatch",
        "invalid_rs_table_layer",
        "node_not_found",
        "asset_not_found",
    ]
    assert resolved["citations"][0]["anchor"]["anchor_id"] == "profit"


def test_watch_managed_assets_retries_only_failed_aid_on_next_tick(project, monkeypatch):
    belief = "ledger/beliefs/b.json"
    notes = "threads/r/notes.md"
    calls = []
    actual_etag = project.etag
    transient = set()

    def etag(aid):
        calls.append(aid)
        if aid in transient:
            transient.remove(aid)
            raise PermissionError("temporary file handle")
        return actual_etag(aid)

    async def deltas(root, *, watch_filter, **options):
        yield set()
        ledger.create_belief(project, {"belief_id": "b"})
        threads.open_thread(project, {"round_id": "r"})
        threads.save_notes(project, "r", "探索笔记", None)
        paths = [str(root / aid) for aid in (belief, notes)]
        assert all(watch_filter(None, path) for path in paths)
        assert not watch_filter(None, str(root / "threads/r/.write.tmp"))
        calls.clear()
        transient.add(belief)
        yield {(None, path) for path in paths}
        yield set()

    monkeypatch.setattr(events, "awatch", deltas)
    monkeypatch.setattr(project, "etag", etag)

    async def check():
        async with aclosing(events.watch(project)) as stream:
            assert await anext(stream) is None
            first = await anext(stream)
            assert first["etags"] == {notes: actual_etag(notes)}
            assert calls == [belief, notes]
            second = await anext(stream)
            assert second["etags"] == {belief: actual_etag(belief)}
            assert second["seq"] == first["seq"] + 1
            assert calls == [belief, notes, belief]

    asyncio.run(check())


def test_legacy_project_opens_without_filesystem_changes(tmp_path):
    root = tmp_path / "workspace/projects/legacy"
    (root / "research").mkdir(parents=True)
    (root / "project.json").write_bytes(json_bytes({"slug": "legacy", "stance": "观察"}))
    (root / "research/overview.md").write_bytes(b"# Original\n")

    def snapshot():
        return {
            path.relative_to(root): (path.stat().st_mtime_ns, path.read_bytes() if path.is_file() else None)
            for path in root.rglob("*")
        }

    before = snapshot()
    project = Workspace(tmp_path / "workspace").project("legacy")
    shown = views.show_project(project)
    assert shown["project"]["stance"] == "观察"
    assert list(shown["assets"]) == ["project", "base", "research", "models", "ledger", "threads"]
    assert shown["assets"]["ledger"] == shown["assets"]["threads"] == []
    assert focus.get_focus(project, tmp_path / "cache")["active_threads"] == []
    assert "观察" in focus.build_handoff_pack(project, tmp_path / "cache")
    assert snapshot() == before and not (tmp_path / "cache").exists()


def test_focus_runtime_cannot_be_placed_inside_workspace(project):
    workspace = project.root.parent.parent
    with pytest.raises(ValueError, match="studio_runtime_inside_workspace"):
        focus.set_focus(project, workspace / "cache", {"user_note": "kept in runtime"})
    assert not (workspace / "cache").exists()
