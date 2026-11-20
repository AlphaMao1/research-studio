"""Local HTTP surface for the shared Research Studio services."""

import os
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from research_data.env import load_studio_env
from research_data.metrics import MetricError
from research_data.transport import SourceError

from ..workspace import Workspace, WorkspaceError
from .data import router as data_router
from .mcp import LOCAL_ORIGIN, LocalMcpMiddleware
from .mcp import router as mcp_router
from .projects import router as project_router

DEFAULT_WEB_DIST = Path(__file__).resolve().parents[5] / "apps" / "studio-web" / "dist"


def create_app(cache_dir=None, workspace_dir=None, web_dist_dir=None):
    load_studio_env()
    app = FastAPI(title="Research Studio", version="1.0.0")
    app.state.cache_dir = cache_dir
    app.state.workspace = Workspace(workspace_dir)
    app.include_router(data_router, prefix="/api/v1/data")
    app.include_router(project_router, prefix="/api/v1/projects")
    app.include_router(mcp_router)
    app.add_middleware(
        CORSMiddleware,
        allow_origin_regex=LOCAL_ORIGIN,
        allow_methods=["GET", "HEAD", "POST", "PUT", "DELETE"],
        allow_headers=["Content-Type", "If-Match", "If-Range", "Range", "MCP-Protocol-Version"],
        expose_headers=["ETag", "Content-Range", "Accept-Ranges"],
    )
    app.add_middleware(LocalMcpMiddleware)

    @app.exception_handler(WorkspaceError)
    def workspace_error(request: Request, error: WorkspaceError):
        headers = {"ETag": f'"{error.latest.etag}"'} if error.latest else {}
        return JSONResponse(status_code=error.status, content=error.payload(), headers=headers)

    @app.exception_handler(ValueError)
    def invalid_request(request: Request, error: ValueError):
        return JSONResponse(status_code=422, content={"error": {"code": str(error)}})

    @app.exception_handler(SourceError)
    def source_error(request: Request, error: SourceError):
        status = (
            404
            if error.code == "filing_not_listed"
            else 503
            if error.code.startswith("missing_key:")
            else 502
        )
        return JSONResponse(status_code=status, content={"error": {"code": error.code}})

    @app.exception_handler(MetricError)
    def metric_error(request: Request, error: MetricError):
        status = {"metric_not_found": 404, "version_conflict": 409}.get(str(error), 422)
        return JSONResponse(status_code=status, content={"error": {"code": str(error)}})

    dist_path = Path(web_dist_dir or os.environ.get("STUDIO_WEB_DIST_DIR") or DEFAULT_WEB_DIST)
    if (dist_path / "index.html").is_file():
        app.mount("/", StaticFiles(directory=dist_path, html=True), name="studio_web")

    return app


app = create_app()
