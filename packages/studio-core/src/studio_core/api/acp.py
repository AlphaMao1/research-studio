"""Loopback-only HTTP + SSE router for native ACP agent collaboration."""

from __future__ import annotations

import asyncio
import json
import os
import re
from typing import Literal

from fastapi import APIRouter, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from ..acp import AcpManager, build_focus_context_prefix
from ..workspace import WorkspaceError
from .mcp import LOCAL_ORIGIN, LOOPBACK_AUTHORITY, _local

router = APIRouter(tags=["acp"])


def _env_truthy(name: str) -> bool:
    return os.environ.get(name, "").strip().lower() in {"1", "true", "yes", "on"}


def _is_loopback_request(request: Request) -> bool:
    hosts = request.headers.getlist("host")
    if len(hosts) != 1 or not _local(hosts[0], LOOPBACK_AUTHORITY, re.IGNORECASE):
        return False
    origins = request.headers.getlist("origin")
    if origins and (len(origins) != 1 or not _local(origins[0], LOCAL_ORIGIN)):
        return False
    client_host = (request.client.host if request.client else "") or ""
    return not (client_host and client_host not in {"127.0.0.1", "::1", "localhost", "testclient"})


def _acp_availability(request: Request) -> tuple[bool, str | None]:
    if _env_truthy("STUDIO_DISABLE_ACP") or os.environ.get("K_SERVICE"):
        return False, "disabled_in_hosted_env"
    if not _is_loopback_request(request):
        return False, "loopback_only"
    return True, None


def _require_acp_allowed(request: Request) -> AcpManager:
    allowed, reason = _acp_availability(request)
    if not allowed:
        raise WorkspaceError(f"acp_unavailable:{reason}", 403)
    return request.app.state.acp_manager


def _mcp_url_for_request(request: Request) -> str:
    host = request.headers.get("host") or "127.0.0.1:8765"
    # Normalize localhost / 127.0.0.1 host header into a loopback HTTP MCP URL
    if host.lower().startswith("localhost"):
        suffix = host[len("localhost") :]
        host = f"127.0.0.1{suffix}"
    return f"http://{host}/mcp"


class CreateSessionBody(BaseModel):
    pid: str = Field(min_length=1, max_length=120)
    agent_id: str | None = Field(default=None, max_length=40)
    force_new: bool = False


class PromptBody(BaseModel):
    prompt: str = Field(min_length=1, max_length=32000)
    include_focus: bool = True
    locale: Literal["zh", "en"] = "en"


class PermissionBody(BaseModel):
    request_id: str = Field(min_length=1, max_length=80)
    option_id: str = Field(min_length=1, max_length=120)


@router.get("/status")
def acp_status(request: Request, pid: str | None = Query(default=None)):
    allowed, reason = _acp_availability(request)
    manager: AcpManager = request.app.state.acp_manager
    if not allowed:
        return {
            "available": False,
            "reason": reason,
            "mcp_url": None,
            "default_agent": None,
            "agents": [],
            "sessions": [],
        }
    agents = [spec.to_dict() for spec in manager.list_agents()]
    default_agent = manager.default_agent_id()
    return {
        "available": bool(default_agent),
        "reason": None if default_agent else "no_local_agent_found",
        "mcp_url": _mcp_url_for_request(request),
        "default_agent": default_agent,
        "agents": agents,
        "sessions": manager.list_sessions(pid=pid),
    }


@router.post("/sessions")
async def create_session(request: Request, body: CreateSessionBody):
    manager = _require_acp_allowed(request)
    # Validate project exists before launching subprocess
    request.app.state.workspace.project(body.pid)
    mcp_url = _mcp_url_for_request(request)
    session = await run_in_threadpool(
        manager.get_or_create_session,
        pid=body.pid,
        mcp_url=mcp_url,
        agent_id=body.agent_id,
        force_new=body.force_new,
    )
    return session.snapshot()


@router.get("/sessions/{session_id}")
def get_session(request: Request, session_id: str):
    manager = _require_acp_allowed(request)
    return manager.get_session(session_id).snapshot()


@router.post("/sessions/{session_id}/prompt", status_code=202)
def send_prompt(request: Request, session_id: str, body: PromptBody):
    manager = _require_acp_allowed(request)
    session = manager.get_session(session_id)
    user_text = body.prompt.strip()
    if not user_text:
        raise WorkspaceError("empty_prompt", 422)
    full_prompt = user_text
    if body.include_focus:
        project = request.app.state.workspace.project(session.pid)
        prefix = build_focus_context_prefix(
            project,
            request.app.state.cache_dir,
            mcp_url=session.mcp_url,
            locale=body.locale,
        )
        full_prompt = f"{prefix}\n\n---\n{user_text}"
    return session.send_prompt_async(full_prompt, display_text=user_text)


@router.post("/sessions/{session_id}/cancel")
def cancel_session(request: Request, session_id: str):
    manager = _require_acp_allowed(request)
    session = manager.get_session(session_id)
    session.cancel_turn()
    return {"cancelled": True}


@router.post("/sessions/{session_id}/permission")
def resolve_permission(request: Request, session_id: str, body: PermissionBody):
    manager = _require_acp_allowed(request)
    session = manager.get_session(session_id)
    session.respond_permission(body.request_id, body.option_id)
    return {"resolved": True}


@router.delete("/sessions/{session_id}")
def delete_session(request: Request, session_id: str):
    manager = _require_acp_allowed(request)
    manager.close_session(session_id)
    return {"closed": True}


@router.get("/sessions/{session_id}/events")
async def session_events(request: Request, session_id: str):
    manager = _require_acp_allowed(request)
    session = manager.get_session(session_id)
    loop = asyncio.get_running_loop()
    queue = session.subscribe(loop)

    async def stream():
        try:
            snap = json.dumps(session.snapshot(), ensure_ascii=False)
            yield f"event: snapshot\ndata: {snap}\n\n"
            while True:
                if await request.is_disconnected():
                    break
                try:
                    item = await asyncio.wait_for(queue.get(), timeout=15.0)
                    payload = json.dumps(item["data"], ensure_ascii=False)
                    yield f"event: {item['event']}\ndata: {payload}\n\n"
                except TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            session.unsubscribe(queue)

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
