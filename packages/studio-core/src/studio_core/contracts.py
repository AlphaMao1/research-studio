"""Transport contracts. Draft research objects are stored as open JSON objects."""

from typing import Any, Literal

from pydantic import BaseModel, Field, FiniteFloat
from research_data.contracts import DataRequest

Cell = str | int | float | bool | None
Overrides = dict[str, FiniteFloat]


class ProjectInit(BaseModel):
    slug: str
    project_id: str | None = None
    title: str | None = None
    summary: str = ""
    primary_entities: list[str | dict[str, Any]] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)
    stance: dict[str, Any] | str | None = None


class AssetResult(BaseModel):
    aid: str
    kind: str
    etag: str
    content: dict[str, Any] | str


class AssetPut(BaseModel):
    content: dict[str, Any] | str
    expected_etag: str | None = None


class Diagnostic(BaseModel):
    model_config = {"extra": "allow"}

    code: str
    reason: str | None = None
    aid: str | None = None
    node_id: str | None = None
    period_id: str | None = None


class AssetSummary(BaseModel):
    aid: str
    kind: str
    etag: str | None = None
    title: str | None = None


class ProjectShow(BaseModel):
    project: dict[str, Any]
    assets: dict[str, list[AssetSummary]]
    diagnostics: list[Diagnostic]


class Clause(BaseModel):
    column: str
    op: Literal["eq", "ne", "in", "contains", "lt", "lte", "gt", "gte"] = "eq"
    value: Cell | list[Cell]


Filters = dict[str, Cell] | list[Clause]


class TableQuery(BaseModel):
    filters: Filters = Field(default_factory=dict)
    columns: list[str] | None = None
    offset: int = Field(0, ge=0)
    limit: int = Field(100, ge=1, le=2000)


class TableRows(BaseModel):
    aid: str
    etag: str
    metadata: dict[str, Any]
    columns: list[str]
    rows: list[dict[str, Cell]]
    total: int
    offset: int
    limit: int


class TableImport(BaseModel):
    table_id: str
    title: str | None = None
    query: DataRequest
    source_refs: list[str | dict[str, Any]] = Field(default_factory=list)
    expected_etag: str | None = None


class SourceAdd(BaseModel):
    source_id: str
    title: str = ""
    type: Literal["filing", "transcript", "report", "interview", "web"] | None = None
    url: str | None = None
    library_sha256: str | None = None
    library_path: str | None = None
    published_at: str | None = None
    anchors: list[dict[str, Any]] = Field(default_factory=list)
    expected_etag: str | None = None


class SensitivityAxis(BaseModel):
    assumption_id: str
    values: list[FiniteFloat] = Field(min_length=1, max_length=50)


class Sensitivity(BaseModel):
    x: SensitivityAxis
    y: SensitivityAxis
    node_id: str
    period_id: str | None = None


class RunRequest(BaseModel):
    scenario_id: str = "base"
    overrides: Overrides = Field(default_factory=dict)
    sensitivity: Sensitivity | None = None
    waterfall: list[str] = Field(default_factory=list)


class CompareCase(BaseModel):
    scenario_id: str = "base"
    overrides: Overrides = Field(default_factory=dict)
    label: str | None = None


class CompareRequest(BaseModel):
    scenarios: list[str | CompareCase] = Field(min_length=2, max_length=4)


class Output(BaseModel):
    label: str
    kind: Literal["scalar", "series"]
    unit: str | None = None
    currency: str | None = None
    scale: float
    chart_role: str | None = None
    value: int | float | dict[str, int | float | None] | None


class RunResult(BaseModel):
    run_id: str
    project_id: str
    model_id: str
    scenario_id: str
    narrative: dict[str, Any]
    timestamp: str
    calendar: dict[str, Any]
    input_hashes: dict[str, str]
    data_versions: dict[str, str]
    assumptions: dict[str, float | None]
    assumption_specs: dict[str, dict[str, Any]] = Field(default_factory=dict)
    overrides: Overrides
    scenario_overrides: dict[str, Any] = Field(default_factory=dict)
    formulas: dict[str, Any]
    views: list[dict[str, Any]]
    outputs: dict[str, Output]
    diagnostics: list[Diagnostic]
    sensitivity: dict[str, Any] | None = None
    waterfall: dict[str, Any] = Field(default_factory=dict)


class CompareResult(BaseModel):
    scenarios: list[dict[str, Any]]
    assumption_differences: list[dict[str, Any]]
    output_differences: dict[str, Any]
    narrative_comparison: list[dict[str, Any]]
    diagnostics: list[Diagnostic]


class PinRequest(BaseModel):
    snapshot_id: str
    run: RunResult | None = None
    scenario_id: str = "base"
    overrides: Overrides = Field(default_factory=dict)
    outputs: list[str] | None = None


class ResolveRequest(BaseModel):
    doc_slug: str | None = None
    markdown: str | None = None


class ResolveResult(BaseModel):
    views: list[dict[str, Any]]
    citations: list[dict[str, Any]]
    diagnostics: list[Diagnostic]


class ConflictResponse(BaseModel):
    error: dict[str, str]
    etag: str | None
    latest: AssetResult | None
