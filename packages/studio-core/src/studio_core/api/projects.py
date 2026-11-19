"""Stage 2 project API backed by the same services as the CLI."""

import json
from collections.abc import AsyncIterator
from contextlib import aclosing
from typing import Annotated, Any

from fastapi import APIRouter, Header, Query, Request, Response
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel

from ..contracts import (
    AssetPut,
    AssetResult,
    CompareCase,
    CompareRequest,
    CompareResult,
    ConflictResponse,
    PinRequest,
    ProjectInit,
    ProjectShow,
    ResolveRequest,
    ResolveResult,
    RunRequest,
    RunResult,
    SourceAdd,
    TableImport,
    TableQuery,
    TableRows,
)
from ..events import watch
from ..modeling import Model, pin
from ..tables import import_table, query_rows
from ..views import add_source, resolve, show_project

router = APIRouter(tags=["projects"])
IfMatch = Annotated[
    str | None, Header(description="Strong ETag from the last read, or * for an existing asset.")
]
CONFLICT = {412: {"model": ConflictResponse, "description": "The asset changed on disk."}}
ETAG = {"headers": {"ETag": {"schema": {"type": "string"}, "description": "Quoted SHA-256."}}}


class Projects(BaseModel):
    projects: list[dict[str, Any]]


def project(request, pid):
    return request.app.state.workspace.project(pid)


def reply(response, asset):
    response.headers["ETag"] = f'"{asset.etag}"'
    return asset.as_dict()


@router.get("", response_model=Projects)
def list_projects(request: Request):
    return {"projects": request.app.state.workspace.list()}


@router.post("", response_model=AssetResult, status_code=201, responses={201: ETAG})
def init_project(request: Request, response: Response, body: ProjectInit):
    return reply(response, request.app.state.workspace.init(body.model_dump()))


@router.get("/{pid}", response_model=ProjectShow, response_model_exclude_unset=True)
def get_project(request: Request, pid: str):
    return show_project(project(request, pid))


@router.get("/{pid}/check", response_model=ProjectShow, response_model_exclude_unset=True)
def check_project(request: Request, pid: str):
    return show_project(project(request, pid), check=True)


@router.get("/{pid}/assets/{aid:path}", response_model=AssetResult, responses={200: ETAG})
def get_asset(request: Request, response: Response, pid: str, aid: str):
    return reply(response, project(request, pid).get(aid))


@router.put("/{pid}/assets/{aid:path}", response_model=AssetResult, responses={200: ETAG, **CONFLICT})
def put_asset(
    request: Request, response: Response, pid: str, aid: str, body: AssetPut, if_match: IfMatch = None
):
    return reply(response, project(request, pid).put(aid, body.content, if_match or body.expected_etag))


@router.delete("/{pid}/assets/{aid:path}", status_code=204, response_class=Response, responses=CONFLICT)
def delete_asset(
    request: Request, pid: str, aid: str, if_match: IfMatch = None, expected_etag: str | None = None
):
    project(request, pid).delete(aid, if_match or expected_etag)


@router.post(
    "/{pid}/tables/import", response_model=AssetResult, status_code=201, responses={201: ETAG, **CONFLICT}
)
def import_base_table(
    request: Request, response: Response, pid: str, body: TableImport, if_match: IfMatch = None
):
    if if_match is not None:
        body = body.model_copy(update={"expected_etag": if_match})
    return reply(response, import_table(project(request, pid), request.app.state.cache_dir, body))


@router.post("/{pid}/tables/{tid}/query", response_model=TableRows, responses={200: ETAG})
def table_rows(
    request: Request,
    response: Response,
    pid: str,
    tid: str,
    body: TableQuery,
    layer: Annotated[str | None, Query(pattern="^(base|research)$")] = None,
):
    result = query_rows(project(request, pid), f"{layer}/tables/{tid}" if layer else tid, body)
    response.headers["ETag"] = f'"{result["etag"]}"'
    return result


@router.post(
    "/{pid}/sources", response_model=AssetResult, status_code=201, responses={201: ETAG, **CONFLICT}
)
def create_source(
    request: Request, response: Response, pid: str, body: SourceAdd, if_match: IfMatch = None
):
    if if_match is not None:
        body = body.model_copy(update={"expected_etag": if_match})
    return reply(response, add_source(project(request, pid), body))


@router.get("/{pid}/sources/{sid}", response_model=AssetResult, responses={200: ETAG})
def get_source(request: Request, response: Response, pid: str, sid: str):
    from ..workspace import identifier

    return reply(response, project(request, pid).get(f"base/sources/{identifier(sid)}.json"))


FILE_CONTENT = {
    "application/octet-stream": {"schema": {"type": "string", "format": "binary"}},
    "application/pdf": {"schema": {"type": "string", "format": "binary"}},
}


@router.get(
    "/{pid}/sources/{sid}/file",
    response_class=FileResponse,
    responses={
        200: {"content": FILE_CONTENT, **ETAG},
        206: {"content": FILE_CONTENT, "description": "Partial content", **ETAG},
        416: {"description": "Requested range is outside the file"},
    },
)
def source_file(
    request: Request, pid: str, sid: str, range_header: Annotated[str | None, Header(alias="Range")] = None
):
    path, tag = project(request, pid).library_file(sid, request.app.state.cache_dir)
    pdf = path.suffix.lower() == ".pdf"
    return FileResponse(
        path,
        headers={"ETag": f'"{tag}"', "X-Content-Type-Options": "nosniff"},
        filename=path.name,
        media_type="application/pdf" if pdf else "application/octet-stream",
        content_disposition_type="inline" if pdf else "attachment",
    )


@router.post("/{pid}/models/{mid}/run", response_model=RunResult, response_model_exclude_unset=True)
def run_model(request: Request, pid: str, mid: str, body: RunRequest):
    return Model(project(request, pid), mid).run(body)


@router.post("/{pid}/models/{mid}/compare", response_model=CompareResult)
def compare_models(request: Request, pid: str, mid: str, body: CompareRequest):
    cases = [CompareCase(scenario_id=case) if isinstance(case, str) else case for case in body.scenarios]
    return Model(project(request, pid), mid).compare(cases)


@router.post(
    "/{pid}/models/{mid}/snapshots", response_model=AssetResult, status_code=201, responses={201: ETAG}
)
def pin_snapshot(request: Request, response: Response, pid: str, mid: str, body: PinRequest):
    return reply(response, pin(project(request, pid), mid, body))


@router.post("/{pid}/views/resolve", response_model=ResolveResult, response_model_exclude_unset=True)
def resolve_views(request: Request, pid: str, body: ResolveRequest):
    return resolve(project(request, pid), body)


@router.get(
    "/{pid}/events",
    response_class=StreamingResponse,
    responses={
        200: {
            "content": {
                "text/event-stream": {
                    "schema": {"type": "string"},
                    "example": 'id: 1\nevent: change\ndata: {"seq":1,"changed_assets":["research/overview.md"],'
                    '"etags":{"research/overview.md":"sha256"},"timestamp":"2026-01-01T00:00:00Z"}\n\n',
                }
            }
        },
    },
)
async def project_events(request: Request, pid: str):
    target = project(request, pid)

    async def stream() -> AsyncIterator[str]:
        async with aclosing(watch(target)) as events:
            async for event in events:
                if event is None:
                    yield ": keepalive\n\n"
                else:
                    data = json.dumps(event, ensure_ascii=False, separators=(",", ":"))
                    yield f"id: {event['seq']}\nevent: change\ndata: {data}\n\n"

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
