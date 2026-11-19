"""Local HTTP surface for the shared Research Studio services."""

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from research_data.metrics import MetricError
from research_data.transport import SourceError

from .data import router


def create_app(cache_dir=None):
    app = FastAPI(title="Research Studio", version="1.0.0")
    app.state.cache_dir = cache_dir
    app.include_router(router, prefix="/api/v1/data")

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

    return app


app = create_app()
