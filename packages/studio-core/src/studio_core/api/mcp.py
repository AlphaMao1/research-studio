"""Loopback-only, stateless MCP access to project context and exploration drafts."""

import json
import re

from fastapi import APIRouter, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ValidationError
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import Headers

from .. import focus, threads
from ..contracts import ProposalSubmit, ThreadNotes, ThreadOpen
from ..views import show_project
from ..workspace import WorkspaceError

router = APIRouter(tags=["mcp"])
LOOPBACK_AUTHORITY = r"(?:localhost|127\.0\.0\.1|\[::1\])(?::(?P<port>[0-9]{1,5}))?"
LOCAL_ORIGIN = rf"http://{LOOPBACK_AUTHORITY}"
VERSIONS = ("2025-03-26", "2025-06-18")


def _local(value, pattern, flags=0):
    match = re.fullmatch(pattern, value, flags)
    return match is not None and (match["port"] is None or int(match["port"]) <= 65535)


class LocalMcpMiddleware:
    """Check loopback headers before CORS can answer a preflight request."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        path = scope.get("path", "").removeprefix(scope.get("root_path", ""))
        if scope["type"] == "http" and path in {"/mcp", "/mcp/"}:
            headers = Headers(scope=scope)
            hosts, origins = headers.getlist("host"), headers.getlist("origin")
            error = None
            if len(hosts) != 1 or not _local(hosts[0], LOOPBACK_AUTHORITY, re.IGNORECASE):
                error = "invalid_mcp_host"
            elif origins and (len(origins) != 1 or not _local(origins[0], LOCAL_ORIGIN)):
                error = "invalid_mcp_origin"
            if error:
                await JSONResponse({"error": {"code": error}}, status_code=403)(scope, receive, send)
                return
        await self.app(scope, receive, send)


class NoArguments(BaseModel):
    model_config = {"extra": "forbid"}


class ProjectArguments(NoArguments):
    pid: str


class AssetArguments(ProjectArguments):
    aid: str


class RoundArguments(ProjectArguments):
    round_id: str


class OpenArguments(ThreadOpen, ProjectArguments):
    pass


class NotesArguments(ThreadNotes, RoundArguments):
    expected_etag: str | None


class ProposalArguments(ProposalSubmit, RoundArguments):
    expected_etag: str | None


TOOLS = {
    "studio_status": ("Check whether the local Studio MCP service is available.", NoArguments),
    "studio_list_projects": ("List research projects and their project IDs or slugs.", NoArguments),
    "studio_get_focus": (
        "Read human focus, active annotations, judgments and the source index first.",
        ProjectArguments,
    ),
    "studio_get_project": ("Read the project manifest and asset tree.", ProjectArguments),
    "studio_read_asset": (
        "Read an asset and its exact ETag using a project-relative asset ID.",
        AssetArguments,
    ),
    "studio_thread_open": (
        "Open an exploration round and record its relationship to existing work.",
        OpenArguments,
    ),
    "studio_thread_save_notes": (
        "Save Markdown draft notes using their exact ETag or null for creation.",
        NotesArguments,
    ),
    "studio_thread_submit_proposal": (
        "Submit atomic suggestions for human review using the proposal ETag.",
        ProposalArguments,
    ),
    "studio_thread_status": ("Read the round, draft ETags, proposal and human decisions.", RoundArguments),
}


def _tool_list():
    return [
        {"name": name, "description": description, "inputSchema": arguments.model_json_schema()}
        for name, (description, arguments) in TOOLS.items()
    ]


def _run_tool(state, name, values):
    if name == "studio_status":
        return {"status": "ok"}
    if name == "studio_list_projects":
        return {"projects": state.workspace.list()}
    project = state.workspace.project(values.pop("pid"))
    if name == "studio_get_focus":
        return focus.get_focus(project, state.cache_dir)
    if name == "studio_get_project":
        return show_project(project)
    if name == "studio_read_asset":
        return project.get(values["aid"]).as_dict()
    if name == "studio_thread_open":
        return threads.open_thread(project, values)
    rid = values.pop("round_id")
    if name == "studio_thread_save_notes":
        return threads.save_notes(project, rid, values["markdown"], values["expected_etag"]).as_dict()
    if name == "studio_thread_submit_proposal":
        return threads.submit_proposal(project, rid, values)
    return threads.get_thread(project, rid)


def _rpc_error(request_id, code, message, *, status=200):
    return JSONResponse(
        {"jsonrpc": "2.0", "id": request_id, "error": {"code": code, "message": message}},
        status_code=status,
    )


def _rpc_result(request_id, result):
    return JSONResponse({"jsonrpc": "2.0", "id": request_id, "result": result})


def _tool_result(request_id, result, *, error=False):
    return _rpc_result(
        request_id,
        {
            "content": [{"type": "text", "text": json.dumps(result, ensure_ascii=False, allow_nan=False)}],
            "isError": error,
        },
    )


def _invalid_constant(_):
    raise ValueError("invalid_json_constant")


def _accepted(request):
    header = request.headers.get("accept", "*/*")
    offered = {entry.partition(";")[0].strip().lower() for entry in header.split(",")}
    return bool(offered & {"application/json", "text/event-stream", "*/*"})


@router.get("/mcp", status_code=405, response_class=Response)
def no_server_stream():
    return Response(status_code=405, headers={"Allow": "POST"})


@router.post(
    "/mcp",
    responses={
        202: {"description": "Notification accepted"},
        400: {"description": "Invalid JSON-RPC request"},
        403: {"description": "Host or Origin is outside the allowed loopback addresses"},
    },
)
async def message(request: Request):
    version = request.headers.get("mcp-protocol-version")
    if version is not None and version not in VERSIONS:
        return _rpc_error(None, -32600, "Unsupported MCP-Protocol-Version", status=400)
    if not _accepted(request):
        return _rpc_error(None, -32600, "Unsupported Accept header", status=406)
    try:
        body = json.loads((await request.body()).decode("utf-8"), parse_constant=_invalid_constant)
    except (ValueError, RecursionError):
        return _rpc_error(None, -32700, "Parse error", status=400)
    if (
        not isinstance(body, dict)
        or body.get("jsonrpc") != "2.0"
        or not isinstance(body.get("method"), str)
        or ("id" in body and type(body["id"]) not in (int, str))
    ):
        return _rpc_error(None, -32600, "Invalid Request", status=400)

    method, params = body["method"], body.get("params", {})
    if "id" not in body:
        return Response(status_code=202)
    request_id = body["id"]
    if not isinstance(params, dict):
        return _rpc_error(request_id, -32602, "Invalid params")
    if method == "initialize":
        offered = params.get("protocolVersion")
        if not isinstance(offered, str):
            return _rpc_error(request_id, -32602, "protocolVersion is required")
        return _rpc_result(
            request_id,
            {
                "protocolVersion": offered if offered in VERSIONS else VERSIONS[-1],
                "serverInfo": {"name": "research-studio", "version": request.app.version},
                "capabilities": {"tools": {}},
            },
        )
    if method == "ping":
        return _rpc_result(request_id, {})
    if method == "tools/list":
        return _rpc_result(request_id, {"tools": _tool_list()})
    if method != "tools/call":
        return _rpc_error(request_id, -32601, "Method not found")

    name = params.get("name")
    if not isinstance(name, str) or name not in TOOLS:
        return _rpc_error(request_id, -32602, "Unknown tool")
    try:
        args = TOOLS[name][1].model_validate(params.get("arguments", {}))
    except ValidationError:
        return _rpc_error(request_id, -32602, "Invalid tool arguments")
    try:
        result = await run_in_threadpool(
            _run_tool, request.app.state, name, args.model_dump(exclude_unset=True)
        )
        return _tool_result(request_id, result)
    except WorkspaceError as exc:
        return _tool_result(request_id, exc.payload(), error=True)
    except ValidationError:
        return _tool_result(request_id, {"error": {"code": "invalid_tool_input"}}, error=True)
    except ValueError as exc:
        return _tool_result(request_id, {"error": {"code": str(exc)}}, error=True)
    except OSError:
        return _tool_result(request_id, {"error": {"code": "io_error"}}, error=True)
    except Exception:  # noqa: BLE001 - Unexpected tool failures still use the JSON-RPC envelope.
        return _rpc_error(request_id, -32603, "Internal error")
