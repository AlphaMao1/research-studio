"""Research Studio command line. Commands call the same services as HTTP."""

import argparse
import asyncio
import json
import os
import sys
from contextlib import aclosing, suppress
from pathlib import Path
from typing import get_args

from pydantic import ValidationError
from research_data.cli import main as data_main
from research_data.env import load_studio_env

from . import focus, ledger, threads
from .contracts import (
    AnnotationStatus,
    CompareCase,
    CompareRequest,
    ModelDiffRequest,
    PinRequest,
    ProjectInit,
    ResolveRequest,
    RunRequest,
    SourceAdd,
    TableImport,
    TableQuery,
)
from .events import watch
from .modeling import Model, diff_model, pin
from .tables import import_table, query_rows
from .views import add_source, resolve, show_project
from .workspace import (
    MARKDOWN_KINDS,
    Workspace,
    WorkspaceError,
    asset_kind,
    identifier,
    require_generic_write,
)


def emit(value, *, stream=None, pretty=True):
    target = stream or sys.stdout
    if hasattr(target, "reconfigure") and target.encoding != "utf-8":
        target.reconfigure(encoding="utf-8")
    print(
        json.dumps(value, indent=2 if pretty else None, ensure_ascii=False, allow_nan=False),
        file=target,
        flush=True,
    )


def location(parser):
    parser.add_argument(
        "--workspace-dir",
        "--workspace",
        default=argparse.SUPPRESS,
        help="Research workspace (otherwise RESEARCH_WORKSPACE_DIR)",
    )
    parser.add_argument(
        "--cache-dir",
        "--data-home",
        default=argparse.SUPPRESS,
        help="Stage 1 cache (otherwise RESEARCH_CACHE_DIR)",
    )


def payload_argument(parser):
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--json", dest="json_body", help="Inline JSON request")
    group.add_argument("--file", type=Path, help="Read request from a file; use - for stdin")
    return group


def etag_argument(parser):
    parser.add_argument("--expected-etag", "--if-match")


def model_options(parser):
    parser.add_argument("--scenario", "--scenario-id", default=None)
    parser.add_argument("--overrides", help="JSON assumption values")
    parser.add_argument("--set", action="append", metavar="ID=VALUE", default=[])


def parser_for_cli():
    parser = argparse.ArgumentParser(prog="studio")
    location(parser)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("data", help="查询缓存和显式拉取市场数据")
    server = commands.add_parser("serve", help="启动本地数据和项目 API")
    location(server)
    server.add_argument("--host", default="127.0.0.1")
    server.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8765")))
    server.add_argument(
        "--demo",
        "--demo-sandbox",
        dest="demo",
        action="store_true",
        help="Serve bundled example workspace & offline market cache in an ephemeral resettable sandbox",
    )

    def group(name, help_text, *, within=commands):
        section = within.add_parser(name, help=help_text)
        location(section)
        subcommands = section.add_subparsers(dest="operation", required=True)

        def command(operation, *positionals):
            leaf = subcommands.add_parser(operation)
            location(leaf)
            for positional in positionals:
                leaf.add_argument(positional)
            return leaf

        return command

    project = group("project", "列出、创建、检查和监听研究项目")
    project("list")
    init = project("init")
    init.add_argument("slug", nargs="?")
    init.add_argument("--title")
    payload_argument(init)
    project("show", "pid")
    project("check", "pid")
    project("watch", "pid")

    assets = group("asset", "读取和编辑项目资产")
    assets("get", "pid", "aid")
    put = assets("put", "pid", "aid")
    payload_argument(put)
    put.add_argument("--csv-file", type=Path)
    put.add_argument("--meta-file", type=Path)
    etag_argument(put)
    etag_argument(assets("delete", "pid", "aid"))

    tables = group("table", "导入本地缓存和查询项目表")
    import_ = tables("import", "pid", "table_id")
    import_.add_argument("--title")
    payload_argument(import_)
    etag_argument(import_)
    rows = tables("rows", "pid", "table_id")
    payload_argument(rows)
    rows.add_argument("--limit", type=int)
    rows.add_argument("--offset", type=int)
    rows.add_argument("--columns", help="Comma-separated col_ids")
    rows.add_argument("--filters", help="JSON equality filters or filter clauses")

    sources = group("source", "保存和查看来源及锚点")
    source = sources("add", "pid", "source_id")
    payload_argument(source)
    for flag in ("title", "type", "url", "library-sha256", "library-path", "published-at"):
        source.add_argument(f"--{flag}")
    etag_argument(source)
    sources("show", "pid", "source_id")

    models = group("model", "运行、对照和固定经营推演")
    run = models("run", "pid", "model_id")
    payload_argument(run)
    model_options(run)
    run.add_argument("--waterfall", action="append", metavar="NODE_ID")
    run.add_argument("--elasticity", action="store_true")
    run.add_argument("--target-node")
    run.add_argument("--period-id")
    run.add_argument("--fallback-delta-pct", type=float)
    diff = models("diff", "pid", "model_id")
    payload_argument(diff).add_argument(
        "--candidate", type=Path, help="Read the candidate model definition"
    )
    diff.add_argument("--round", dest="round_id")
    diff.add_argument("--item", dest="item_id")
    model_options(diff)
    compare = models("compare", "pid", "model_id")
    compare.add_argument("scenarios", nargs="*")
    payload_argument(compare)
    snapshot = models("pin", "pid", "model_id", "snapshot_id")
    payload_argument(snapshot)
    model_options(snapshot)
    snapshot.add_argument("--run-file", type=Path, help="JSON result of an earlier model run")
    snapshot.add_argument("--outputs", help="Comma-separated output IDs to pin")

    views = group("view", "解析 Markdown 内嵌视图和证据锚点")
    view = views("resolve", "pid")
    view.add_argument("doc_slug", nargs="?")
    view.add_argument("--markdown")
    payload_argument(view)

    ledger_parser = commands.add_parser("ledger", help="管理人类判断与批注")
    location(ledger_parser)
    kinds = ledger_parser.add_subparsers(dest="ledger_kind", required=True)
    beliefs = group("belief", "记录并修正判断", within=kinds)
    beliefs("list", "pid")
    create = beliefs("create", "pid")
    create.add_argument("belief_id", nargs="?")
    payload_argument(create)
    update = beliefs("update", "pid", "belief_id")
    payload_argument(update)
    etag_argument(update)
    revise = beliefs("revise", "pid", "belief_id")
    revise.add_argument("new_belief_id", nargs="?")
    payload_argument(revise)
    etag_argument(revise)

    annotations = group("annotation", "保存、筛选并解决批注", within=kinds)
    listing = annotations("list", "pid")
    listing.add_argument("--status", choices=get_args(AnnotationStatus))
    listing.add_argument("--target-uri")
    add = annotations("add", "pid")
    add.add_argument("annotation_id", nargs="?")
    payload_argument(add)
    update = annotations("update", "pid", "annotation_id")
    payload_argument(update)
    etag_argument(update)
    etag_argument(annotations("resolve", "pid", "annotation_id"))

    focus_group = group("focus", "读取或更新实时焦点")
    focus_group("get", "pid")
    payload_argument(focus_group("set", "pid"))
    focus_group("clear", "pid")
    group("handoff", "生成研究交接包")("pack", "pid")

    rounds = group("thread", "管理探索回合、提案和审阅")
    rounds("list", "pid")
    open_ = rounds("open", "pid")
    open_.add_argument("round_id", nargs="?")
    open_.add_argument("--title")
    open_.add_argument("--question")
    payload_argument(open_)
    rounds("show", "pid", "round_id")
    notes = rounds("notes", "pid", "round_id")
    payload_argument(notes)
    etag_argument(notes)
    propose = rounds("propose", "pid", "round_id")
    payload_argument(propose)
    etag_argument(propose)
    payload_argument(rounds("review", "pid", "round_id"))
    rounds("archive", "pid", "round_id")
    rounds("undo", "pid", "round_id", "promote_id")
    return parser


def read_text(path):
    if path != Path("-"):
        return path.read_bytes().decode("utf-8-sig")
    if hasattr(sys.stdin, "buffer"):
        return sys.stdin.buffer.read().decode("utf-8-sig")
    return sys.stdin.read()


def body(args, *, raw=False):
    if args.json_body is not None:
        return json.loads(args.json_body)
    if args.file is not None:
        text = read_text(args.file)
        return text if raw else json.loads(text)
    return None


def request_body(args, **flags):
    data = body(args)
    if data is not None and not isinstance(data, dict):
        raise ValueError("request_object_required")
    return {**(data or {}), **{key: value for key, value in flags.items() if value is not None}}


def model_body(args, *, data=None, **flags):
    if data is None:
        data = request_body(args)
    data.update(
        {key: value for key, value in {"scenario_id": args.scenario, **flags}.items() if value is not None}
    )
    if args.overrides is not None or args.set:
        overrides = json.loads(args.overrides) if args.overrides is not None else data.get("overrides", {})
        if not isinstance(overrides, dict):
            raise ValueError("overrides_object_required")
        for entry in args.set:
            key, sep, value = entry.partition("=")
            if not key or not sep:
                raise ValueError("expected_assumption_id_equals_value")
            overrides[key] = float(value)
        data["overrides"] = overrides
    return data


async def watch_project(project):
    async with aclosing(watch(project)) as events:
        async for event in events:
            if event is not None:
                emit(event, pretty=False)


def project_command(workspace, args):
    if args.operation == "list":
        return {"projects": workspace.list()}
    if args.operation == "init":
        spec = ProjectInit.model_validate(request_body(args, slug=args.slug, title=args.title))
        return workspace.init(spec.model_dump()).as_dict()
    project = workspace.project(args.pid)
    if args.operation == "watch":
        with suppress(KeyboardInterrupt):
            asyncio.run(watch_project(project))
        return None
    return show_project(project, check=args.operation == "check")


def asset_command(project, args):
    if args.operation == "get":
        return project.get(args.aid).as_dict()
    if args.operation == "delete":
        project.delete(args.aid, args.expected_etag)
        return {"deleted": args.aid}
    require_generic_write(args.aid)
    kind = asset_kind(args.aid)
    if args.csv_file or args.meta_file:
        if kind != "table" or not (args.csv_file and args.meta_file) or args.file or args.json_body:
            raise ValueError("table_requires_csv_and_meta_files")
        content = {"csv": read_text(args.csv_file), "metadata": json.loads(read_text(args.meta_file))}
    else:
        content = body(args, raw=kind in MARKDOWN_KINDS)
    expected = args.expected_etag
    if isinstance(content, dict) and "content" in content and set(content) <= {"content", "expected_etag"}:
        expected = expected or content.get("expected_etag")
        content = content["content"]
    return project.put(args.aid, content, expected).as_dict()


def table_command(project, cache_dir, args):
    if args.operation == "import":
        data = request_body(args)
        if "query" not in data:
            data = {"query": data}
        data["table_id"] = args.table_id
        for key in ("title", "expected_etag"):
            if getattr(args, key) is not None:
                data[key] = getattr(args, key)
        return import_table(project, cache_dir, TableImport.model_validate(data)).as_dict()
    spec = TableQuery.model_validate(
        request_body(
            args,
            limit=args.limit,
            offset=args.offset,
            columns=args.columns.split(",") if args.columns is not None else None,
            filters=json.loads(args.filters) if args.filters is not None else None,
        )
    )
    return query_rows(project, args.table_id, spec)


def model_command(project, args):
    if args.operation == "diff":
        data = {}
        if args.candidate is not None:
            data["candidate"] = json.loads(read_text(args.candidate))
        elif args.json_body is not None or args.file is not None:
            payload = body(args)
            if isinstance(payload, dict) and payload.keys() & {"candidate", "round_id", "item_id"}:
                data = payload
            else:
                data = {"candidate": payload}
        spec = ModelDiffRequest.model_validate(
            model_body(args, data=data, round_id=args.round_id, item_id=args.item_id)
        )
        return diff_model(project, args.model_id, spec).model_dump(mode="json", exclude_unset=True)
    if args.operation == "pin":
        spec = PinRequest.model_validate(
            model_body(
                args,
                snapshot_id=args.snapshot_id,
                run=json.loads(read_text(args.run_file)) if args.run_file else None,
                outputs=args.outputs.split(",") if args.outputs else None,
            )
        )
        return pin(project, args.model_id, spec).as_dict()
    model = Model(project, args.model_id)
    if args.operation == "run":
        data = model_body(args, waterfall=args.waterfall)
        flags = {
            "target_node_id": args.target_node,
            "period_id": args.period_id,
            "fallback_delta_pct": args.fallback_delta_pct,
        }
        flags = {key: value for key, value in flags.items() if value is not None}
        options = data.get("elasticity")
        if flags:
            data["elasticity"] = {**(options if isinstance(options, dict) else {}), **flags}
        elif args.elasticity and not isinstance(options, dict):
            data["elasticity"] = True
        return model.run(RunRequest.model_validate(data))
    spec = CompareRequest.model_validate(request_body(args, scenarios=args.scenarios or None))
    cases = [CompareCase(scenario_id=case) if isinstance(case, str) else case for case in spec.scenarios]
    return model.compare(cases)


def ledger_command(project, args):
    if args.ledger_kind == "belief":
        if args.operation == "list":
            return {"beliefs": ledger.list_beliefs(project)}
        if args.operation == "create":
            return ledger.create_belief(project, request_body(args, belief_id=args.belief_id))
        fields = request_body(args, expected_etag=args.expected_etag)
        if args.operation == "update":
            return ledger.update_belief(project, args.belief_id, fields)
        if args.new_belief_id is not None:
            fields["new_belief_id"] = args.new_belief_id
        return ledger.revise_belief(project, args.belief_id, fields)
    if args.operation == "list":
        return {
            "annotations": ledger.list_annotations(project, status=args.status, target_uri=args.target_uri)
        }
    if args.operation == "add":
        return ledger.create_annotation(project, request_body(args, annotation_id=args.annotation_id))
    fields = (
        {"status": "resolved", "expected_etag": args.expected_etag}
        if args.operation == "resolve"
        else request_body(args, expected_etag=args.expected_etag)
    )
    return ledger.update_annotation(project, args.annotation_id, fields)


def _draft_cli_etag(args, fields):
    if args.expected_etag is not None:
        return None if args.expected_etag == "null" else args.expected_etag
    return fields.get("expected_etag", threads.MISSING_ETAG)


def thread_command(project, cache_dir, args):
    if args.operation == "list":
        return {"threads": threads.list_threads(project)}
    if args.operation == "open":
        fields = request_body(args, round_id=args.round_id, title=args.title, question=args.question)
        return threads.open_thread(project, fields)
    rid = args.round_id
    if args.operation == "show":
        return threads.get_thread(project, rid)
    if args.operation == "notes":
        fields = {"markdown": read_text(args.file)} if args.file else request_body(args)
        return threads.save_notes(
            project, rid, fields.get("markdown"), _draft_cli_etag(args, fields)
        ).as_dict()
    if args.operation == "propose":
        fields = request_body(args)
        return threads.submit_proposal(project, rid, fields, _draft_cli_etag(args, fields))
    if args.operation == "review":
        return threads.review_thread(project, cache_dir, rid, request_body(args))
    if args.operation == "archive":
        return threads.archive_thread(project, rid)
    return threads.undo_thread(project, cache_dir, rid, args.promote_id)


def dispatch(args):
    cache_dir = getattr(args, "cache_dir", None)
    workspace_dir = getattr(args, "workspace_dir", None)
    if args.command == "serve":
        import uvicorn

        from .api import create_app

        uvicorn.run(
            create_app(cache_dir, workspace_dir, demo_mode=True if args.demo else None),
            host=args.host,
            port=args.port,
        )
        return None
    workspace = Workspace(workspace_dir)
    if args.command == "project":
        return project_command(workspace, args)
    project = workspace.project(args.pid)
    if args.command == "asset":
        return asset_command(project, args)
    if args.command == "table":
        return table_command(project, cache_dir, args)
    if args.command == "source":
        sid = identifier(args.source_id)
        if args.operation == "show":
            return project.get(f"base/sources/{sid}.json").as_dict()
        flags = {
            key: getattr(args, key)
            for key in (
                "title",
                "type",
                "url",
                "library_sha256",
                "library_path",
                "published_at",
                "expected_etag",
            )
        }
        spec = SourceAdd.model_validate(request_body(args, source_id=sid, **flags))
        return add_source(project, spec).as_dict()
    if args.command == "model":
        return model_command(project, args)
    if args.command == "ledger":
        return ledger_command(project, args)
    if args.command == "thread":
        return thread_command(project, cache_dir, args)
    if args.command == "focus":
        if args.operation == "set":
            return focus.set_focus(project, cache_dir, request_body(args))
        if args.operation == "clear":
            return focus.clear_focus(project, cache_dir)
        return focus.get_focus(project, cache_dir)
    if args.command == "handoff":
        return focus.build_handoff_pack(project, cache_dir)
    return resolve(
        project,
        ResolveRequest.model_validate(request_body(args, doc_slug=args.doc_slug, markdown=args.markdown)),
    )


def main(argv: list[str] | None = None) -> int:
    load_studio_env()
    arguments = list(sys.argv[1:] if argv is None else argv)
    if arguments and arguments[0] == "data":
        return data_main(arguments[1:], legacy=False)
    parser = parser_for_cli()
    args = parser.parse_args(arguments)
    if args.command == "data":
        parser.error("pass data options after 'studio data'")
    try:
        result = dispatch(args)
        if args.command == "handoff":
            if hasattr(sys.stdout, "reconfigure") and sys.stdout.encoding != "utf-8":
                sys.stdout.reconfigure(encoding="utf-8")
            print(result, end="")
        elif result is not None:
            emit(result)
    except WorkspaceError as exc:
        emit(exc.payload(), stream=sys.stderr)
        return 3 if exc.status == 412 else 2
    except ValidationError as exc:
        emit(
            {
                "error": {
                    "code": "invalid_request",
                    "detail": exc.errors(include_context=False, include_input=False),
                }
            },
            stream=sys.stderr,
        )
        return 2
    except (ValueError, OSError) as exc:
        emit({"error": {"code": str(exc)}}, stream=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
