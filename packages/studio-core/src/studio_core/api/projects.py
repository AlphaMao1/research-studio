"""Project API backed by the same services as the CLI."""

import json
from collections.abc import AsyncIterator
from contextlib import aclosing
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, Query, Request, Response
from fastapi.responses import FileResponse, PlainTextResponse, StreamingResponse
from pydantic import BaseModel

from .. import focus, ledger, threads
from ..contracts import (
    AnnotationCreate,
    AnnotationResult,
    AnnotationsResult,
    AnnotationStatus,
    AnnotationUpdate,
    AssetPut,
    AssetResult,
    BeliefCreate,
    BeliefResult,
    BeliefRevise,
    BeliefsResult,
    BeliefUpdate,
    CompareCase,
    CompareRequest,
    CompareResult,
    ConflictResponse,
    FocusResult,
    FocusSet,
    ModelDiffRequest,
    ModelDiffResult,
    PinRequest,
    ProjectInit,
    ProjectShow,
    ProposalSubmit,
    ResolveRequest,
    ResolveResult,
    ReviewRequest,
    ReviewResult,
    RunRequest,
    RunResult,
    SourceAdd,
    TableImport,
    TableQuery,
    TableRows,
    ThreadDetail,
    ThreadNotes,
    ThreadOpen,
    ThreadsResult,
    UndoRequest,
    UndoResult,
    WriteFailure,
)
from ..events import watch
from ..modeling import Model, diff_model, pin
from ..tables import import_table, query_rows
from ..views import add_source, resolve, show_project
from ..workspace import require_generic_write

router = APIRouter(tags=["projects"])
IfMatch = Annotated[
    str | None, Header(description="Strong ETag from the last read, or * for an existing asset.")
]
CONFLICT = {412: {"model": ConflictResponse, "description": "The asset changed on disk."}}
ETAG = {"headers": {"ETag": {"schema": {"type": "string"}, "description": "Quoted SHA-256."}}}
MANAGED = {403: {"description": "This asset requires its dedicated write endpoint."}}
DRAFT_ERRORS = {**CONFLICT, 428: {"description": "An expected ETag or explicit null is required."}}
BATCH_ERRORS = {
    **CONFLICT,
    409: {"description": "The round, decision or undo snapshot does not permit the operation."},
    500: {"model": WriteFailure, "description": "Atomic file replacement or compensation failed."},
}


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


@router.put(
    "/{pid}/assets/{aid:path}",
    response_model=AssetResult,
    dependencies=[Depends(require_generic_write)],
    responses={200: ETAG, **CONFLICT, **MANAGED},
)
def put_asset(
    request: Request, response: Response, pid: str, aid: str, body: AssetPut, if_match: IfMatch = None
):
    return reply(response, project(request, pid).put(aid, body.content, if_match or body.expected_etag))


@router.delete(
    "/{pid}/assets/{aid:path}",
    status_code=204,
    response_class=Response,
    responses={**CONFLICT, **MANAGED},
)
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


@router.post(
    "/{pid}/models/{mid}/diff",
    response_model=ModelDiffResult,
    response_model_exclude_unset=True,
    responses={
        400: {"description": "The proposal item has a different operation or model ID."},
        404: {"description": "The round, proposal item or selected scenario could not be found."},
        409: {"description": "The round is archived or the proposal item has already been decided."},
    },
)
def preview_model_revision(request: Request, pid: str, mid: str, body: ModelDiffRequest):
    return diff_model(project(request, pid), mid, body)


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
                    "example": (
                        'id: 1\nevent: change\ndata: {"seq":1,"changed_assets":["research/overview.md"],'
                        '"etags":{"research/overview.md":"sha256"},"timestamp":"2026-01-01T00:00:00Z"}\n\n'
                    ),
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


def _record_reply(response, record):
    response.headers["ETag"] = f'"{record["etag"]}"'
    return record


def _with_etag(body, if_match):
    return body if if_match is None else body.model_copy(update={"expected_etag": if_match})


def _draft_expected(body, if_match):
    if if_match is not None:
        return if_match
    return body.expected_etag if "expected_etag" in body.model_fields_set else threads.MISSING_ETAG


@router.get("/{pid}/beliefs", response_model=BeliefsResult)
def list_beliefs(request: Request, pid: str):
    return {"beliefs": ledger.list_beliefs(project(request, pid))}


@router.post("/{pid}/beliefs", response_model=BeliefResult, status_code=201, responses={201: ETAG})
def create_belief(request: Request, response: Response, pid: str, body: BeliefCreate):
    return _record_reply(response, ledger.create_belief(project(request, pid), body))


@router.put("/{pid}/beliefs/{bid}", response_model=BeliefResult, responses={200: ETAG, **CONFLICT})
def update_belief(
    request: Request, response: Response, pid: str, bid: str, body: BeliefUpdate, if_match: IfMatch = None
):
    return _record_reply(
        response, ledger.update_belief(project(request, pid), bid, _with_etag(body, if_match))
    )


@router.delete("/{pid}/beliefs/{bid}", status_code=204, response_class=Response, responses=CONFLICT)
def delete_belief(
    request: Request, pid: str, bid: str, if_match: IfMatch = None, expected_etag: str | None = None
):
    ledger.delete_belief(project(request, pid), bid, if_match or expected_etag)


@router.post(
    "/{pid}/beliefs/{bid}/revise",
    response_model=BeliefResult,
    status_code=201,
    responses={201: ETAG, **CONFLICT},
)
def revise_belief(
    request: Request, response: Response, pid: str, bid: str, body: BeliefRevise, if_match: IfMatch = None
):
    return _record_reply(
        response, ledger.revise_belief(project(request, pid), bid, _with_etag(body, if_match))
    )


@router.get("/{pid}/annotations", response_model=AnnotationsResult)
def list_annotations(
    request: Request, pid: str, status: AnnotationStatus | None = None, target_uri: str | None = None
):
    return {
        "annotations": ledger.list_annotations(project(request, pid), status=status, target_uri=target_uri)
    }


@router.post("/{pid}/annotations", response_model=AnnotationResult, status_code=201, responses={201: ETAG})
def create_annotation(request: Request, response: Response, pid: str, body: AnnotationCreate):
    return _record_reply(response, ledger.create_annotation(project(request, pid), body))


@router.put("/{pid}/annotations/{aid}", response_model=AnnotationResult, responses={200: ETAG, **CONFLICT})
def update_annotation(
    request: Request,
    response: Response,
    pid: str,
    aid: str,
    body: AnnotationUpdate,
    if_match: IfMatch = None,
):
    return _record_reply(
        response, ledger.update_annotation(project(request, pid), aid, _with_etag(body, if_match))
    )


@router.delete("/{pid}/annotations/{aid}", status_code=204, response_class=Response, responses=CONFLICT)
def delete_annotation(
    request: Request, pid: str, aid: str, if_match: IfMatch = None, expected_etag: str | None = None
):
    ledger.delete_annotation(project(request, pid), aid, if_match or expected_etag)


@router.get("/{pid}/focus", response_model=FocusResult)
def get_focus(request: Request, pid: str):
    return focus.get_focus(project(request, pid), request.app.state.cache_dir)


@router.put("/{pid}/focus", response_model=FocusResult)
def set_focus(request: Request, pid: str, body: FocusSet):
    return focus.set_focus(project(request, pid), request.app.state.cache_dir, body)


@router.post("/{pid}/focus/clear", response_model=FocusResult)
def clear_focus(request: Request, pid: str):
    return focus.clear_focus(project(request, pid), request.app.state.cache_dir)


class MarkdownResponse(PlainTextResponse):
    media_type = "text/markdown"


@router.get("/{pid}/handoff-pack", response_class=MarkdownResponse)
def handoff_pack(request: Request, pid: str):
    return focus.build_handoff_pack(project(request, pid), request.app.state.cache_dir)


@router.get("/{pid}/threads", response_model=ThreadsResult)
def list_threads(request: Request, pid: str):
    return {"threads": threads.list_threads(project(request, pid))}


@router.post("/{pid}/threads", response_model=ThreadDetail, status_code=201)
def open_thread(request: Request, pid: str, body: ThreadOpen):
    return threads.open_thread(project(request, pid), body)


@router.get("/{pid}/threads/{rid}", response_model=ThreadDetail)
def get_thread(request: Request, pid: str, rid: str):
    return threads.get_thread(project(request, pid), rid)


@router.put("/{pid}/threads/{rid}/notes", response_model=AssetResult, responses={200: ETAG, **DRAFT_ERRORS})
def save_notes(
    request: Request, response: Response, pid: str, rid: str, body: ThreadNotes, if_match: IfMatch = None
):
    result = threads.save_notes(project(request, pid), rid, body.markdown, _draft_expected(body, if_match))
    return reply(response, result)


@router.put(
    "/{pid}/threads/{rid}/proposal", response_model=ThreadDetail, responses={200: ETAG, **DRAFT_ERRORS}
)
def submit_proposal(
    request: Request, response: Response, pid: str, rid: str, body: ProposalSubmit, if_match: IfMatch = None
):
    result = threads.submit_proposal(project(request, pid), rid, body, _draft_expected(body, if_match))
    response.headers["ETag"] = f'"{result["proposal_etag"]}"'
    return result


@router.post("/{pid}/threads/{rid}/review", response_model=ReviewResult, responses=BATCH_ERRORS)
def review_thread(request: Request, pid: str, rid: str, body: ReviewRequest):
    return threads.review_thread(project(request, pid), request.app.state.cache_dir, rid, body)


@router.post("/{pid}/threads/{rid}/archive", response_model=ThreadDetail)
def archive_thread(request: Request, pid: str, rid: str):
    return threads.archive_thread(project(request, pid), rid)


@router.post("/{pid}/threads/{rid}/undo", response_model=UndoResult, responses=BATCH_ERRORS)
def undo_thread(request: Request, pid: str, rid: str, body: UndoRequest):
    return threads.undo_thread(project(request, pid), request.app.state.cache_dir, rid, body.promote_id)
