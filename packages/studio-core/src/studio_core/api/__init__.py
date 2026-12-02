"""Local HTTP surface for the shared Research Studio services."""

import os
import shutil
import tempfile
import threading
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from research_data.env import load_studio_env
from research_data.metrics import MetricError
from research_data.transport import SourceError

from ..acp import AcpManager
from ..workspace import Workspace, WorkspaceError
from .acp import router as acp_router
from .data import router as data_router
from .mcp import LOCAL_ORIGIN, LocalMcpMiddleware
from .mcp import router as mcp_router
from .projects import router as project_router

REPO_ROOT = Path(__file__).resolve().parents[5]
DEFAULT_WEB_DIST = REPO_ROOT / "apps" / "studio-web" / "dist"
DEFAULT_EXAMPLES_DIR = REPO_ROOT / "examples"


def _ignore_runtime_locks(_directory: str, contents: list[str]) -> list[str]:
    return [name for name in contents if name.endswith(".lock") or name == ".studio.lock"]


def _env_truthy(name: str) -> bool:
    return os.environ.get(name, "").strip().lower() in {"1", "true", "yes", "on"}


def _prepare_demo_sandbox(
    template_workspace: Path,
    template_cache: Path | None,
    runtime_root: Path | None = None,
) -> tuple[Path, Path | None]:
    root = runtime_root or Path(tempfile.mkdtemp(prefix="research-studio-demo-"))
    sandbox_workspace = root / "workspace"
    if sandbox_workspace.exists():
        shutil.rmtree(sandbox_workspace)
    shutil.copytree(template_workspace, sandbox_workspace, ignore=_ignore_runtime_locks)

    sandbox_cache: Path | None = None
    if template_cache is not None and template_cache.exists():
        sandbox_cache = root / "cache"
        if sandbox_cache.exists():
            shutil.rmtree(sandbox_cache)
        shutil.copytree(template_cache, sandbox_cache, ignore=_ignore_runtime_locks)
    return sandbox_workspace, sandbox_cache


def create_app(
    cache_dir=None,
    workspace_dir=None,
    web_dist_dir=None,
    *,
    demo_mode: bool | None = None,
):
    load_studio_env()
    is_demo = _env_truthy("STUDIO_DEMO_MODE") if demo_mode is None else bool(demo_mode)
    template_workspace: Path | None = None
    template_cache: Path | None = None
    if is_demo:
        template_workspace = Path(
            workspace_dir
            or os.environ.get("STUDIO_DEMO_TEMPLATE_DIR")
            or (DEFAULT_EXAMPLES_DIR / "workspace")
        )
        candidate_cache = Path(
            cache_dir
            or os.environ.get("STUDIO_DEMO_CACHE_DIR")
            or (DEFAULT_EXAMPLES_DIR / "cache")
        )
        template_cache = candidate_cache if candidate_cache.exists() else None
        runtime_dir = os.environ.get("STUDIO_DEMO_RUNTIME_DIR")
        sandbox_ws, sandbox_cache = _prepare_demo_sandbox(
            template_workspace,
            template_cache,
            Path(runtime_dir) if runtime_dir else None,
        )
        workspace_dir = sandbox_ws
        cache_dir = sandbox_cache

    acp_manager = AcpManager(REPO_ROOT)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        try:
            yield
        finally:
            acp_manager.close_all()

    app = FastAPI(title="Research Studio", version="1.0.0", lifespan=lifespan)
    app.state.demo_mode = is_demo
    app.state.demo_template_workspace = template_workspace
    app.state.demo_sandbox_workspace = Path(workspace_dir) if is_demo and workspace_dir else None
    app.state.demo_reset_lock = threading.Lock()
    app.state.cache_dir = cache_dir
    app.state.workspace = Workspace(workspace_dir)
    app.state.acp_manager = acp_manager
    app.include_router(data_router, prefix="/api/v1/data")
    app.include_router(project_router, prefix="/api/v1/projects")
    app.include_router(acp_router, prefix="/api/v1/acp")
    app.include_router(mcp_router)

    @app.get("/api/v1/demo/status")
    def demo_status():
        return {
            "demo_mode": bool(app.state.demo_mode),
            "default_locale": "en" if app.state.demo_mode else None,
            "can_reset": bool(app.state.demo_mode and app.state.demo_template_workspace),
        }

    @app.post("/api/v1/demo/reset")
    def demo_reset():
        if not app.state.demo_mode or app.state.demo_template_workspace is None:
            raise WorkspaceError("demo_mode_not_enabled", 404)
        template_projects = app.state.demo_template_workspace / "projects"
        sandbox_ws = app.state.demo_sandbox_workspace
        if sandbox_ws is None or not template_projects.exists():
            raise WorkspaceError("demo_template_missing", 500)
        with app.state.demo_reset_lock:
            target_projects = sandbox_ws / "projects"
            if target_projects.exists():
                shutil.rmtree(target_projects)
            shutil.copytree(template_projects, target_projects, ignore=_ignore_runtime_locks)
            projects = app.state.workspace.list()
        return {"reset": True, "projects": projects}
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


_default_app: FastAPI | None = None


def __getattr__(name: str):
    global _default_app
    if name == "app":
        if _default_app is None:
            _default_app = create_app()
        return _default_app
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
