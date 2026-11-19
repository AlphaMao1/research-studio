"""Shared CLI and HTTP request and response contracts."""

from datetime import date
from decimal import Decimal
from typing import Any, Literal

from pydantic import AliasChoices, BaseModel, ConfigDict, Field, model_validator

Profile = Literal["personal_free", "free_demo", "personal_advanced"]


class DataRequest(BaseModel):
    dataset: str | None = None
    instrument_ids: list[str] = Field(
        default_factory=list,
        validation_alias=AliasChoices("instrument_ids", "security_ids"),
        max_length=50,
    )
    instrument_id: str | None = Field(None, validation_alias=AliasChoices("instrument_id", "security_id"))
    series_id: str | None = None
    fields: list[str] = Field(default_factory=list)
    section: str | None = None
    start: date | None = Field(None, validation_alias=AliasChoices("start", "start_date"))
    end: date | None = Field(None, validation_alias=AliasChoices("end", "end_date"))
    pit_mode: Literal["latest", "as_filed"] = "latest"
    as_of: str | None = Field(None, validation_alias=AliasChoices("as_of", "known_at"))
    captured_before: str | None = None
    adjust: Literal["none", "forward"] = "none"
    profile: Profile | None = None
    vintage_date: date | None = None
    options: dict[str, Any] = Field(default_factory=dict)
    limit: int = Field(40, ge=1, le=2000)
    offset: int = Field(0, ge=0)
    force: bool = False

    @property
    def symbols(self):
        return list(
            dict.fromkeys([*self.instrument_ids, *([self.instrument_id] if self.instrument_id else [])])
        )

    @model_validator(mode="before")
    @classmethod
    def translate_known_at(cls, value):
        if isinstance(value, dict) and value.get("known_at") and "pit_mode" not in value:
            return {**value, "pit_mode": "as_filed"}
        return value

    @model_validator(mode="after")
    def validate_window(self):
        if self.start and self.end and self.start > self.end:
            raise ValueError("start_after_end")
        if self.pit_mode == "as_filed" and not self.as_of:
            raise ValueError("as_of_required")
        return self


class FilingsRequest(DataRequest):
    forms: list[str] = Field(default_factory=list)
    cached_only: bool = False


class DocumentRequest(BaseModel):
    instrument_id: str = Field(validation_alias=AliasChoices("instrument_id", "security_id"))
    release_id: str = Field(validation_alias=AliasChoices("release_id", "accession"))
    profile: Profile | None = None


class MetricDefinition(BaseModel):
    key: str
    name: str
    expression: str
    inputs: dict[str, str]
    parameters: dict[str, Any] = Field(default_factory=dict)
    period: Literal["quarterly", "annual", "cumulative", "ttm", "half_year"] = "ttm"
    unit: str = "multiple"
    description: str = ""
    base_version: str | None = None


class MetricRequest(DataRequest):
    metric_id: str
    parameters: dict[str, Any] = Field(default_factory=dict)


class Coverage(BaseModel):
    from_: str | None = Field(None, alias="from")
    through: str | None = None


class Requirement(BaseModel):
    dataset: str
    subject: str
    status: Literal["satisfied", "partial", "missing"]
    actual_from: str | None = None
    actual_through: str | None = None
    missing: list[str]


class Record(BaseModel):
    model_config = ConfigDict(extra="allow")

    provider: str


class PriceRecord(Record):
    instrument_id: str
    session_date: str
    currency: str
    open: int | float | None
    high: int | float | None
    low: int | float | None
    close: int | float | None
    volume: int | float | None
    amount: int | float | None


class FactRecord(Record):
    issuer_id: str
    metric_id: str
    source_tag: str
    period_start: str | None
    period_end: str
    fiscal_year: int | None
    fiscal_period: str | None
    measure_kind: str
    currency: str | None
    unit: str
    scale: int = 1
    value: int | float | None
    release_id: str
    accepted_at: str | None
    public_at: str | None
    first_seen_at: str
    captured_at: str


class SeriesRecord(Record):
    series_id: str
    obs_date: str
    value: int | float | None
    unit: str
    frequency: str
    vintage_date: str | None
    public_at: str | None


class FilingRecord(Record):
    release_id: str
    accession: str
    form: str
    original_url: str
    public_at: str | None
    filing_date: str


DataRecord = PriceRecord | FactRecord | SeriesRecord | FilingRecord | Record


class SubjectResult(BaseModel):
    subject: str
    instrument_id: str | None = None
    issuer_id: str | None = None
    rows: list[DataRecord]
    total: int
    data_version: str | None
    coverage: Coverage
    missing: list[str]
    provider_used: list[str]
    requirement: Requirement
    attempts: list[dict[str, str]] = Field(default_factory=list)


class DataResult(BaseModel):
    dataset: str
    section: str | None = None
    pit_mode: str
    as_of: str | None = None
    adjust: str
    rows: list[DataRecord]
    data_version: str | None
    coverage: Coverage
    missing: list[str]
    provider_used: list[str]
    results: list[SubjectResult]
    requirement: Requirement | None = None
    metadata: dict[str, Any]


class FilingsResult(BaseModel):
    rows: list[FilingRecord]
    data_version: str | None = None
    coverage: Coverage
    missing: list[str]
    provider_used: list[str]
    metadata: dict[str, Any]


class LibraryResult(BaseModel):
    release_id: str
    library_sha256: str
    library_path: str


def json_data(value):
    if isinstance(value, Decimal):
        return int(value) if value == value.to_integral_value() else float(value)
    if isinstance(value, dict):
        return {key: json_data(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [json_data(item) for item in value]
    return value
