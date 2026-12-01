"""Stage 1 data router. All finance and storage logic lives in research-data."""

from typing import Annotated, Any

from fastapi import APIRouter, Path, Query, Request
from pydantic import BaseModel
from research_data.contracts import (
    DataRequest,
    DataResult,
    DocumentRequest,
    FilingsRequest,
    FilingsResult,
    LibraryResult,
    MetricDefinition,
    MetricRequest,
    Profile,
)
from research_data.instruments import Instrument
from research_data.metrics import MetricStore, compute
from research_data.service import DataService

from ..workspace import WorkspaceError

router = APIRouter(tags=["data"])


class CatalogResult(BaseModel):
    interface: str
    markets: dict[str, list[str]]
    datasets: list[str]
    dataset_aliases: dict[str, str]
    fields: dict[str, list[str]]
    provider_chains: dict[str, dict[str, list[str]]]
    providers: dict[str, str]
    metadata: dict[str, Any]


class InstrumentsResult(BaseModel):
    instruments: list[Instrument]


class SavedMetric(BaseModel):
    id: str
    version: str
    current_version: str
    key: str
    name: str
    expression: str
    inputs: dict[str, str]
    parameters: dict[str, int | float]
    period: str
    unit: str
    description: str
    resolved_inputs: dict[str, dict[str, Any]]
    ancestor_keys: list[str]


class MetricRow(BaseModel):
    period_end: str
    fiscal_year: int
    fiscal_period: str | None
    value: int | float | None
    reason: str | None
    unit: str


class MetricSubject(BaseModel):
    instrument_id: str
    issuer_id: str
    data_version: str | None
    metric_id: str
    metric_version: str
    total: int
    rows: list[MetricRow]


class ComputedMetrics(BaseModel):
    results: list[MetricSubject]
    metadata: dict[str, Any]
    agent_tokens: int


def _service(request, profile):
    return DataService(request.app.state.cache_dir, profile or "personal_free")


def _require_live_fetch(request: Request):
    if getattr(request.app.state, "demo_mode", False):
        raise WorkspaceError("demo_fetch_disabled", 403)


@router.get("/catalog", response_model=CatalogResult)
def catalog(request: Request, profile: Profile = "personal_free"):
    with _service(request, profile) as service:
        return service.catalog()


@router.get("/instruments", response_model=InstrumentsResult)
def instruments(request: Request, q: str = Query(default="", max_length=120)):
    with _service(request, None) as service:
        return service.search(q)


@router.post("/query", response_model=DataResult)
def query(request: Request, body: DataRequest):
    with _service(request, body.profile) as service:
        return service.query(body)


@router.post("/fetch", response_model=DataResult)
def fetch(request: Request, body: DataRequest):
    _require_live_fetch(request)
    with _service(request, body.profile) as service:
        return service.fetch(body)


@router.post("/filings/list", response_model=FilingsResult)
def filings(request: Request, body: FilingsRequest):
    if not body.cached_only:
        _require_live_fetch(request)
    with _service(request, body.profile) as service:
        return service.filings(body)


@router.post("/filings/cache", response_model=LibraryResult)
def library(request: Request, body: DocumentRequest):
    _require_live_fetch(request)
    with _service(request, body.profile) as service:
        return service.cache_filing(body)


@router.get("/metrics", response_model=list[SavedMetric])
def metrics(request: Request):
    with _service(request, None) as service:
        return MetricStore(service.cache.root).list()


@router.put("/metrics/{id}", response_model=SavedMetric)
def save_metric(request: Request, metric_id: Annotated[str, Path(alias="id")], body: MetricDefinition):
    if metric_id.removeprefix("metric:") != body.key:
        raise ValueError("metric_id_mismatch")
    with _service(request, None) as service:
        return MetricStore(service.cache.root).save(body)


@router.post("/metrics/compute", response_model=ComputedMetrics)
def compute_metric(request: Request, body: MetricRequest):
    with _service(request, body.profile) as service:
        return compute(service, body)
