"""Transport contracts. Draft research objects are stored as open JSON objects."""

from typing import Any, Literal

from pydantic import BaseModel, Field, FiniteFloat, StrictBool, model_validator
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


class ElasticityRequest(BaseModel):
    model_config = {"extra": "forbid"}

    target_node_id: str | None = None
    period_id: str | None = None
    fallback_delta_pct: FiniteFloat = Field(default=10.0, gt=0, le=100)


class RunRequest(BaseModel):
    scenario_id: str = "base"
    overrides: Overrides = Field(default_factory=dict)
    sensitivity: Sensitivity | None = None
    waterfall: list[str] = Field(default_factory=list)
    elasticity: ElasticityRequest | bool | None = None


class ModelDiffRequest(BaseModel):
    model_config = {
        "extra": "forbid",
        "json_schema_extra": {
            "oneOf": [
                {
                    "required": ["candidate"],
                    "properties": {"candidate": {"type": "object"}},
                    "not": {"anyOf": [{"required": ["round_id"]}, {"required": ["item_id"]}]},
                },
                {
                    "required": ["round_id", "item_id"],
                    "properties": {"round_id": {"type": "string"}, "item_id": {"type": "string"}},
                    "not": {"required": ["candidate"]},
                },
            ]
        },
    }

    candidate: dict[str, Any] | None = None
    round_id: str | None = None
    item_id: str | None = None
    scenario_id: str = "base"
    overrides: Overrides = Field(default_factory=dict)

    @model_validator(mode="after")
    def require_one_candidate_source(self):
        selector = self.model_fields_set & {"candidate", "round_id", "item_id"}
        if selector == {"candidate"} and self.candidate is not None:
            return self
        if selector == {"round_id", "item_id"} and self.round_id is not None and self.item_id is not None:
            return self
        raise ValueError("provide_candidate_or_round_and_item")


class ModelDiffResult(BaseModel):
    model_id: str
    scenario_id: str
    is_new_model: bool
    before_etag: str | None
    proposal_etag: str | None = None
    preview_scope: Literal["single_item_same_data"] = "single_item_same_data"
    related_table_items: list[dict[str, Any]]
    data_etags: dict[str, str]
    structure: dict[str, Any]
    output_deltas: dict[str, dict[str, Any]]
    affected_scenarios: list[dict[str, Any]]
    candidate_diagnostics: list[Diagnostic]
    candidate_belief_alerts: list[dict[str, Any]]


class CompareCase(BaseModel):
    scenario_id: str = "base"
    overrides: Overrides = Field(default_factory=dict)
    label: str | None = None


class CompareRequest(BaseModel):
    scenarios: list[str | CompareCase] = Field(min_length=2, max_length=4)


class Output(BaseModel):
    label: str
    kind: Literal["scalar", "series", "qualitative"]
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
    graph: dict[str, Any] = Field(default_factory=dict)
    belief_alerts: list[dict[str, Any]] = Field(default_factory=list)
    elasticity: dict[str, Any] | None = None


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


class RsLink(BaseModel):
    uri: str
    line: int
    valid: bool
    kind: str | None = None
    aid: str | None = None
    fragment: str | None = None
    reason: str | None = None


class ResolveResult(BaseModel):
    views: list[dict[str, Any]]
    citations: list[dict[str, Any]]
    rs_links: list[RsLink]
    diagnostics: list[Diagnostic]


class ConflictResponse(BaseModel):
    error: dict[str, str]
    etag: str | None
    latest: AssetResult | None
    aid: str | None = None
    drifted_paths: list[str] | None = None


class WriteFailure(BaseModel):
    error: dict[str, str]
    unrestored_paths: list[str]


SourceRefs = list[str | dict[str, Any]]
BeliefKind = Literal["my_call", "hunch", "open_question"]
EvidenceStatus = Literal["verified", "partial", "contested", "unverified"]
AnnotationStatus = Literal["active", "addressed", "resolved"]
ThreadStatus = Literal["open", "ready_for_review", "reviewed", "archived"]
ItemStatus = Literal["pending", "accepted", "rejected", "rebutted"]
ProposalOp = Literal[
    "add_source",
    "upsert_document",
    "upsert_table",
    "upsert_chart",
    "attach_evidence_to_belief",
    "challenge_belief",
    "propose_belief",
    "address_annotation",
    "propose_model_revision",
]


class BeliefFields(BaseModel):
    title: str = ""
    kind: BeliefKind = "open_question"
    statement: str = ""
    reasoning: str = ""
    falsifier: str = ""
    conviction: Literal["high", "medium", "low"] | None = None
    evidence_status: EvidenceStatus = "unverified"
    source_refs: SourceRefs = Field(default_factory=list)
    linked_targets: list[str] = Field(default_factory=list)
    supersedes: str | None = None
    revision_note: str | None = None
    origin_thread_id: str | None = None


class BeliefCreate(BeliefFields):
    belief_id: str | None = None


class BeliefUpdate(BeliefFields):
    expected_etag: str | None = None


class BeliefRevise(BeliefUpdate):
    new_belief_id: str


class BeliefResult(BeliefFields):
    belief_id: str
    created_at: str
    updated_at: str
    superseded_by: str | None
    is_revised: bool
    etag: str
    counter_evidence: list[dict[str, Any]] = Field(default_factory=list)


class BeliefsResult(BaseModel):
    beliefs: list[BeliefResult]


class AnnotationFields(BaseModel):
    target_uri: str = ""
    target_label: str = ""
    quote: str = ""
    body: str = ""
    intent: Literal["question", "challenge", "note", "todo"] = "note"
    status: AnnotationStatus = "active"
    addressed_by_thread: str | None = None
    response_summary: str | None = None


class AnnotationCreate(AnnotationFields):
    annotation_id: str | None = None


class AnnotationUpdate(AnnotationFields):
    expected_etag: str | None = None


class AnnotationResult(AnnotationFields):
    annotation_id: str
    created_at: str
    updated_at: str
    etag: str


class AnnotationsResult(BaseModel):
    annotations: list[AnnotationResult]


class ThreadOpen(BaseModel):
    round_id: str | None = None
    title: str = ""
    question: str = ""
    relation_kind: Literal["opens", "supports", "drills_into", "challenges"] = "opens"
    parent_uris: list[str] = Field(default_factory=list)
    owner_agent: str | None = None


class DraftWrite(BaseModel):
    expected_etag: str | None = Field(
        None,
        description=(
            "Exact current ETag or an explicit null for an absent draft. "
            "If-Match can supply the ETag."
        ),
    )


class ThreadNotes(DraftWrite):
    markdown: str


class ProposalItem(BaseModel):
    item_id: str
    op: ProposalOp
    title: str = ""
    summary: str = ""
    payload: dict[str, Any] = Field(
        default_factory=dict,
        description=(
            "Draft operation fields. add_source uses source_id and source fields. "
            "upsert_document uses doc_slug, markdown and mode. "
            "upsert_table uses table_id, csv and metadata. "
            "upsert_chart uses chart_id and spec. attach_evidence_to_belief uses belief_id, source_refs "
            "and evidence_status. challenge_belief uses belief_id, counter_evidence, source_refs and "
            "suggested_statement. propose_belief uses belief_id and belief fields. address_annotation "
            "uses annotation_id and response_summary. propose_model_revision uses model_id, model and "
            "change_summary."
        ),
    )
    status: ItemStatus = "pending"
    decision_at: str | None = None
    rebuttal_annotation_id: str | None = None
    applied_promote_id: str | None = None


class ProposalSubmit(DraftWrite):
    summary: str = ""
    base_etags: dict[str, str | None] = Field(
        default_factory=dict,
        description=(
            "Keyed by logical asset path. Omission permits creation. Null requires absence. "
            "A hash must match the current asset exactly. Use the combined ETag at a table's CSV path."
        ),
    )
    items: list[ProposalItem] = Field(default_factory=list)


class ProposalResult(BaseModel):
    round_id: str
    summary: str
    base_etags: dict[str, str | None]
    items: list[ProposalItem]


class ThreadCounts(BaseModel):
    pending: int
    accepted: int
    rejected: int
    rebutted: int


class ThreadSummary(ThreadOpen):
    round_id: str
    status: ThreadStatus
    counts: ThreadCounts
    promote_history: list[dict[str, Any]]
    last_promote_id: str | None
    created_at: str
    updated_at: str
    proposal_etag: str | None


class ThreadDetail(ThreadSummary):
    notes: str | None
    notes_etag: str | None
    proposal: ProposalResult | None


class ThreadsResult(BaseModel):
    threads: list[ThreadSummary]


class ReviewDecision(BaseModel):
    item_id: str
    action: Literal["accept", "reject", "rebut"]
    rebuttal_text: str | None = None
    human_override: dict[str, Any] = Field(default_factory=dict)


class ReviewRequest(BaseModel):
    promote_id: str
    proposal_etag: str
    decisions: list[ReviewDecision] = Field(min_length=1)
    force: StrictBool = False


class ReviewResult(BaseModel):
    round_id: str
    promote_id: str
    timestamp: str
    item_ids: list[str]
    status: ThreadStatus
    counts: ThreadCounts
    proposal_etag: str


class UndoRequest(BaseModel):
    promote_id: str


class UndoResult(UndoRequest):
    round_id: str
    undone: bool
    thread: ThreadDetail


class FocusSet(BaseModel):
    active_surface: str | None = None
    active_target: str | None = None
    pinned_refs: list[str | dict[str, Any]] = Field(default_factory=list)
    user_note: str = ""


class FocusResult(FocusSet):
    focus_seq: int
    updated_at: str | None
    active_annotations: list[AnnotationResult]
    active_beliefs: list[BeliefResult]
    source_index: list[dict[str, Any]]
    active_threads: list[dict[str, Any]]
