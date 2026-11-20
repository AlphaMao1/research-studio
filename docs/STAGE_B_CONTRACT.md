# Stage B Architecture Contract: Operating Mechanism Graph, Live Assumptions & Model Structural Evolution

> **Status**: v1.1 Frozen Contract (Post `Codex Astra max` Review & Calibration)  
> **Branch**: `feat/stage4b-mechanism-models`  
> **Prerequisite**: Stage A merged locally into `main` (`4be1cf1`)  
> **Scope**: Backend modeling engine (`packages/studio-core`), Threads/Proposals (`propose_model_revision`), MCP/CLI/HTTP surfaces, OpenAPI spec, Skill guidance, and Stage B frontend (`apps/studio-web` · Antigravity).

---

## 0. First-Principles Goals & Non-Negotiable Constraints

1. **Models are living causal mechanisms, not dead slider spreadsheets**:
   - Every assumption and operating node can bind to human beliefs (`belief_refs`), causal mechanism notes (`mechanism`), and falsifiers (`falsifier`).
2. **Skeleton-first early thinking**:
   - Investors can sketch unquantified operating mechanisms or structural risks as `kind: "qualitative"` nodes inside `model.json` without breaking numerical evaluation, checks, embeds, or sibling quantitative branches.
3. **Clean actuals vs. forecast separation with per-period topological evaluation**:
   - Multi-period models use `actuals`, `forecast`, and `period_expressions` instead of nested `where(period_idx == ...)` formulas, with **per-period topological sort** so historical actuals and forecast formulas may legitimately invert dependency direction across periods (e.g., historical `gross_margin = gross_profit / revenue` vs. forecast `gross_profit = revenue * gross_margin`).
4. **True bidirectional drive between Research (Ledger) and Models**:
   - **Research → Model (`belief_alerts`)**: Fault-tolerant ledger indexing flags superseded, contested, corrupted, missing, or unverified linked beliefs on affected assumptions/nodes.
   - **Model → Research (`elasticity` / 「单因素区间影响」)**: Deterministic one-at-a-time range impact scanning using internal `Decimal` precision and non-monotonic `max - min` spread across `[low, base, high]` identifies **Fragile High-Impact Assumptions** (significant output swing × weak/contested evidence).
5. **Unified Stage A sovereignty & undo for model structural evolution**:
   - Agents pre-verify candidate model revisions via read-only **Sandbox Diff** (`diff_model`), then submit a 9th atomic proposal op **`propose_model_revision`** inside an exploration thread (`threads/<rid>/proposal.json`), reviewed/accepted/rebutted/undone under Stage A's exact outer `.studio.lock`, 3-state `base_etags`, and pre-image undo snapshot engine.
6. **Backward Compatibility & Zero Over-Blocking**:
   - Existing `model.json` files (`interconnect_bridge`, `api_cut_equilibrium`), all 5 existing scenarios, existing `::model-view{...}` Markdown embeds, and frozen `studio-snapshot/1` snapshots keep working cleanly.
   - Draft saves and malformed partial nodes NEVER block saving; errors remain cell/node-level `diagnostics`.

---

## 1. Backward-Compatible `model.json` Schema Extensions

All new fields are strictly optional. Existing fields (`inputs`, `assumptions`, `nodes`, `views`, `checks`, `calendar`) keep identical semantics.

### 1.1 Assumptions & Nodes Metadata
Both `assumptions[]` and `nodes[]` entries accept:
- `belief_refs?: list[str]` — list of asset-valid `belief_id`s referencing `ledger/beliefs/<id>.json`. Must be a list if present; non-list emits `invalid_belief_refs`, non-string or invalid asset IDs emit non-fatal `invalid_belief_ref`, valid IDs are deduplicated preserving order.
- `mechanism?: str` — concise plain-language operating/economic causal mechanism note.

### 1.2 Qualitative Skeleton Nodes (`kind: "qualitative"`)
A `nodes[]` entry may declare `"kind": "qualitative"`:
- Optional fields:
  - `depends_on?: list[str]` — upstream IDs (`input`, `assumption`, or `node` IDs) feeding this qualitative mechanism.
  - `affects?: list[str]` — downstream IDs (`assumption` or `node` IDs only; referencing an `input` or unknown ID emits non-fatal `unknown_graph_ref` and ignores that edge).
  - `mechanism?: str`, `open_question?: str`, `belief_refs?: list[str]`, `source_refs?: list[str | dict]`, `chart_role?: str`.
- **Cross-Consumer Invariants**:
  - `Output.kind` becomes `Literal["scalar", "series", "qualitative"]`.
  - Qualitative nodes NEVER require `expression`, `actuals`, `forecast`, or `period_expressions`. They are skipped during numerical evaluation and emit `Output(label=..., kind="qualitative", unit=None, currency=None, scale=1, chart_role=..., value=None)`.
  - Quantitative formulas and `checks` only emit `FormulaError("qualitative_node_referenced", key)` when evaluation *actually resolves* a qualitative node (preserving `where` short-circuiting and `check_id`/`period_id` context).
  - `compare()`: preserves qualitative nodes in each scenario's `outputs` with `delta_from_first` as `[None, ...]` (no unit/currency mismatch diagnostics).
  - `pin()`: if `outputs` explicitly includes a qualitative node ID, freeze it cleanly in `outputs`; default snapshots keep qualitative outputs as `value: null` metadata.
  - `views.py` (`::model-view{...}`): direct `#<qual_node_id>` resolves cleanly for display; default multi-output view selection (when `view.outputs` is omitted) filters out `kind == "qualitative"` nodes so numeric charts stay intact, while explicit `view.outputs` referencing a qualitative node still resolves.
  - `sensitivity`, `elasticity`, `waterfall`: if explicitly targeting a qualitative node, emit an immediate target diagnostic (`qualitative_target_unsupported`) and return `None` / skip without running empty grids.
  - `rs_asset`: continues reading `model.json` definition without running the model; `show_project(check=True)` checks remaining models and docs cleanly.

### 1.3 Clean `actuals` / `forecast` / `period_expressions` Separation & Per-Period Evaluation
On any non-qualitative node (`kind` is `"series"` or `"scalar"`):
- Existing `expression?: str` remains supported unchanged.
- New optional branch fields (for `series` nodes with a valid `calendar`):
  - `actuals?: str` — formula evaluated for periods `p` where `calendar.actual_through` is valid and `index(p) <= index(actual_through)`.
  - `forecast?: str` — formula evaluated for periods `p` where `calendar.actual_through` is unset/invalid OR `index(p) > index(actual_through)`.
  - `period_expressions?: dict[str, str]` — explicit per-period formula strings keyed by `period_id`.
- **Edge & Error Rules**:
  - Explicit `kind: "series"` without a valid `calendar` retains existing `calendar_required` error.
  - If `actuals`, `forecast`, or `period_expressions` is present on a `scalar` node (or without valid `calendar`), emit node-level diagnostic `calendar_required_for_period_dispatch` and fall back to `expression` if present.
  - If `actuals` is present while `calendar.actual_through` is unset or invalid, emit `actual_through_required` (and treat `actual_through` as unset for `forecast` dispatch).
  - Unknown keys in `period_expressions` emit non-fatal `unknown_period_expression` and are ignored. Non-dict `period_expressions` emits `invalid_period_expressions`.
  - **Deterministic per-period precedence** for period `p` (index `i`):
    1. `period_expressions[p]` if `p in period_expressions` (if empty/non-string/syntax error, THIS cell fails; do NOT silently fall back to `actuals`/`forecast`/`expression` when an explicit period override was chosen!)
    2. `actuals` if `actual_through` is valid and `i <= actual_through_idx` and `"actuals" in spec` and `spec["actuals"] is not None`
    3. `forecast` if (`actual_through` is unset/invalid or `i > actual_through_idx`) and `"forecast" in spec` and `spec["forecast"] is not None`
    4. `expression` if present
    5. Otherwise cell-level `expression_missing` diagnostic for `(node_id, p)`.
- **Formula Compilation & `cum_sum` Cache Isolation (`formulas.py`)**:
  - Keep `compile_formula(expression)` backward-compatible (returning `(expr, direct_deps)` so `_check()` and any external callers don't break), and add a helper `compile_formula_detailed(expression)` returning `(expr, direct_deps, delayed_deps)` where `delayed_deps` collects names inside `lag(arg0, ...)` (excluding `initial=` which stays in `direct_deps`).
  - **Fix `Evaluator.cumulative` cache collision (`formulas.py:319`)**: Scope cumulative cache keys by `(current_node_key, ast_node_id)` (or clear/namespace per node evaluation) so two nodes sharing an identical `cum_sum(round(x))` sub-AST with different `scale`/`unit` never pollute each other's running sum!
- **Per-Period Topological Sort (`modeling.py`)**:
  - For each period index `i`:
    - Build the active quantitative node dependency graph for period `i` using each node's selected compiled branch for period `i`:
      - Scalar nodes only evaluate at `i == 0` (at `i > 0`, references to scalars read their already-computed `cells[scalar][0]` and do NOT create same-period edges!).
      - Direct dependencies (`direct_deps & active_quant_nodes`) form same-period edges; `lag(x, k, initial=y)` has `x` in `delayed_deps` (reads earlier period `i - k`) and `y` in `direct_deps` (active at `i < k`). `diff` and `growth` keep their operand in `direct_deps` (reading current period + prior period).
    - Run `TopologicalSorter` per period `i` (caching sorted order when adjacent periods share identical dependency graphs!).
    - If a cycle exists in period `i` ONLY, mark only the cycle nodes in period `i` with `FormulaError("cycle_detected", path)`; other periods and disjoint branches still evaluate cleanly!
- **Mixed-Period Waterfalls (`_waterfalls`)**:
  - Resolve the effective compiled expression for each `(node_id, period_index)`.
  - For each period:
    - If effective expression is `ast.BinOp` with `Add`/`Sub`/`Mult`, decompose as before (`kind: "sum"` from zero, or `"product"` from baseline scenario) and include `"kind": "sum" | "product"` on the period entry.
    - If effective expression is a bare identifier/constant/non-decomposable branch (e.g. historical actuals `"rev_2024_base"`), emit `{"period_id": period, "kind": None, "start": None, "end": None, "steps": [], "reason": "non_decomposable_period"}` without failing other periods!
  - Only emit `waterfall_expression_unsupported` when NO period of the requested node has a decomposable expression.
  - Top-level `bridges[key]["kind"]`: `"sum"` if all decomposable periods are `"sum"`, `"product"` if all are `"product"`, else `"mixed"` (100% backward-compatible with legacy homogeneous bridges while supporting mixed bridges via per-period `kind`).

---

## 2. Causal Mechanism Graph (`graph`)

Computed deterministically on every `Model.run(...)` (pure in-memory pass) and returned as `RunResult.graph`:

```json
{
  "nodes": [
    {
      "id": "retimer_shipments_2026",
      "label": "2026E AI 运力芯片出货量",
      "category": "assumption",
      "kind": "assumption",
      "layer": 0,
      "hidden": false,
      "chart_role": null,
      "stance_kind": "judgment",
      "mechanism": "...",
      "belief_refs": ["b_aec_threat"],
      "source_refs": ["cninfo_2025_ar#retimer_ramp"],
      "open_question": null,
      "formula_summary": null,
      "self_lagged": false,
      "has_error": false
    }
  ],
  "edges": [
    {
      "source": "retimer_shipments_2026",
      "target": "ai_interconnect_rev",
      "kind": "direct",
      "periods": ["2026E"]
    }
  ],
  "layers": [
    ["rev_2024_base", "retimer_shipments_2026"],
    ["ai_interconnect_rev"],
    ["revenue"],
    ["net_profit"]
  ]
}
```

### Graph Rules
- **Node categories**: `"input"` | `"assumption"` | `"qualitative"` | `"driver"` | `"output"` (quantitative node with `chart_role in ("primary", "hero", "valuation")` OR zero downstream quantitative direct dependents). Helper nodes with `chart_role == "hidden"` set `"hidden": true`.
- **Edge kinds** (union across all periods, preserving original edges, deduplicated by `(source, target, kind)`):
  - `"direct"`: direct same-period dependency in a compiled formula (`periods` lists periods where active when multi-period, or `None` when universal/scalar).
  - `"lagged"`: dependency in `delayed_deps` where `source != target`. When `source == target`, omit self-edge and set `self_lagged: true` on the node.
  - `"qualitative"`: from `depends_on` (`dep -> qual_node`) or `affects` (`qual_node -> target`).
  - Mark cycle metadata cleanly on edges/diagnostics: distinguish cross-period reversal (`cross_period_reversal: true`, valid!), numeric same-period cycle (`numeric_cycle: true`), and qualitative feedback cycle (`qualitative_cycle: true` + non-fatal diagnostic `qualitative_graph_cycle`).
- **Deterministic Layering (`layers[][]`)**:
  - Condense graph via Tarjan SCC (strongly connected components) so cross-period reversals or qualitative feedback loops NEVER hang layering; assign longest-path topological rank on the condensed DAG, preserving declaration order for ties!

---

## 3. Bidirectional Live Intelligence

### 3.1 Research → Model: Fault-Tolerant `belief_alerts[]`
Returned on `RunResult.belief_alerts` (default `[]`):
- **No circular import**: Do NOT top-level import `ledger` inside `modeling.py` (`ledger → views → modeling` already exists!). Put shared pure belief-index logic in a leaf helper (e.g. `belief_index.py` or read directly via `project.ids("ledger/beliefs/*.json")` + `project._read_raw_unlocked` / `read_json` safely).
- **Fault-tolerant lazy indexing**: Only scan `ledger/beliefs/*.json` once per `Model` (or shared snapshot) when at least one valid `belief_ref` is referenced.
  - Per-file isolation: malformed JSON, non-dict, missing `belief_id`, or `belief_id != filename_stem` NEVER crashes `Model.run()`; record corrupted IDs so referencing one emits `"belief_corrupted"` (`severity: "warning"`), cleanly distinguished from `"belief_missing"` (`severity: "warning"`).
  - Build successor map preserving ALL successors (`dict[str, list[str]]`, NOT `setdefault` silently hiding forks!).
  - Bounded chain walk (`visited` set) from a referenced belief:
    - If cycle or fork encountered → emit `latest_belief_id: None`, `chain_issue: "revision_cycle" | "revision_fork"`.
    - Otherwise resolve unique `superseded_by` (immediate successor) and `latest_belief_id` (chain tip) + `latest_belief_title`.
- **Alert codes** (a single belief may emit BOTH `belief_superseded` AND `belief_contested` if both apply!):
  - `"belief_superseded"` (`severity: "high"`): belief has successors (`is_revised == True`). Note: revision itself does NOT overwrite `evidence_status` to `"contested"`.
  - `"belief_contested"` (`severity: "high"`): `evidence_status == "contested"` (summary includes latest `counter_evidence` excerpt).
  - `"belief_corrupted"` (`severity: "warning"`): belief file on disk is unreadable/invalid.
  - `"belief_missing"` (`severity: "warning"`): referenced `belief_id` does not exist.
  - `"belief_unverified"` (`severity: "info"`): `evidence_status == "unverified"` OR `kind == "open_question"` (note `kind` vs `evidence_status` stay cleanly separated!).
- **URIs**: `target_uri` uses `project.slug` (`rs://<slug>/model/<mid>#assumption=<id>` or `#node=<id>`); `belief_uri` is `rs://<slug>/belief/<belief_id>`.
- **`views.py` `_rs_fragment` alignment**: For `kind == "model"` and `key in {"assumption", "node"}`, validate `target` as a valid model identifier (`target.isidentifier() and not keyword.iskeyword(target)`) in addition to asset identifiers, so legitimate non-ASCII Python identifiers (like `毛利`) navigate cleanly via `rs://` links!

### 3.2 Snapshot Boundary (`studio-snapshot/1`)
- `RunResult` adds default-valued fields: `graph: dict[str, Any] = Field(default_factory=dict)`, `belief_alerts: list[dict[str, Any]] = Field(default_factory=list)`, `elasticity: dict[str, Any] | None = None`.
- **`pin()` shared snapshot projection**: BOTH paths in `pin()` (`request.run is None` AND caller-supplied `request.run`) pass through a single `_snapshot_projection(run)` helper that explicitly excludes `graph`, `belief_alerts`, and `elasticity` from `studio-snapshot/1` JSON on disk.
- Frozen snapshots and `::model-view{ref="snap:..."}` embeds remain 100% immutable even if ledger beliefs change later!

### 3.3 Model → Research: Opt-in One-at-a-Time Range Impact (`elasticity`)
- Opt-in via `RunRequest.elasticity: ElasticityRequest | bool | None = None`:
  ```python
  class ElasticityRequest(BaseModel):
      model_config = {"extra": "forbid"}
      target_node_id: str | None = None
      period_id: str | None = None
      fallback_delta_pct: FiniteFloat = Field(default=10.0, gt=0, le=100)
  ```
- Budget guard: `MAX_ELASTICITY_ASSUMPTIONS = 64`. If `len(self.assumptions) > 64`, emit diagnostic `elasticity_budget_exceeded` and return `elasticity = None` while keeping the base run intact.
- Auto-target selection (when `target_node_id` omitted):
  - First quantitative non-hidden node with `chart_role == "valuation"`, else `"hero"`, else last `"primary"`, else last quantitative non-hidden node. If all nodes are qualitative/hidden, emit `elasticity_target_missing` and return `None`.
  - Auto `period_id`: if target node `kind == "scalar"`, `period_id = None` (even when model has a calendar—matching `interconnect_bridge`'s `implied_2026_mcap_b`!); if `kind == "series"`, first forecast period after valid `actual_through`, else last period in `calendar.period_ids`.
- Effective value & perturbation (all calculations in internal `Decimal`, converting to JSON only at the end):
  - Effective base input per assumption: `request.overrides` > `scenario.overrides` > `spec.default_value` (perturbing assumption `a` preserves all other effective overrides!).
  - Bounds `[low_input, high_input]` in the assumption's display unit (converted once by `Quantity.read`):
    - Valid `range_hint`: must be a dict with finite non-bool numeric `min` and `max` where `min < max`. Span `[min(base_val, r_min), max(base_val, r_max)]`, `bounds_source = "range_hint"`.
    - Invalid/missing `range_hint` and `base_val != 0`: `delta = abs(base_val) * Decimal(str(fallback_delta_pct)) / Decimal(100)`, `[base_val - delta, base_val + delta]`, `bounds_source = "fallback_pct"` (e.g. `20%` with `±10%` → `18%` and `22%`).
    - Invalid/missing `range_hint` and `base_val == 0`: use valid positive non-bool finite `range_hint.step` if present, else `Decimal(1)`, `[-step, +step]`, `bounds_source = "fallback_zero"`.
- **Non-monotonic spread & compatibility**:
  - Evaluate target `Quantity` at `low_input` and `high_input`. Check each endpoint's `(currency, unit, scale)` compatibility against the base target cell (if unit/currency flipped via `where`, treat that endpoint as incompatible / `None` with `status: "unit_mismatch"`).
  - Compute signed `delta_low = low - base` and `delta_high = high - base` (in display `Decimal`).
  - Collect comparable non-null values among `[low, base, high]`:
    - If both `low` and `high` failed/incomparable → `swing_abs = None`, `swing_pct = None`, `status = "failed"` (excluded from ranking!).
    - If one side failed → `status = "partial"`, `swing_abs = max(comparable) - min(comparable)`.
    - If both succeeded → `status = "ok"`, `swing_abs = max(low, base, high) - min(low, base, high)` (correctly handles non-monotonic curves like `100 - a²`!).
  - `swing_pct = swing_abs / abs(base)` when `base not in (None, 0)` else `None`.
  - **No misleading `share_of_swing`** (dropped per Astra review!).
- **Evidence Tier & Fragile Detection**:
  - `evidence_tier`:
    - `"contested"` if any linked belief has `belief_contested` or `belief_superseded` alert
    - `"weak"` if `stance_kind == "judgment"` OR any linked belief is `unverified`/`open_question`/`missing`/`corrupted` OR (no `source_refs` and no `belief_refs`)
    - `"strong"` if `stance_kind == "fact_bound"` OR (valid linked beliefs exist and all are `verified` without alerts)
    - `"partial"` otherwise
  - Rank comparable items with `swing_abs is not None` by `swing_abs` descending (`impact_rank = 1, 2, ...`; failed items placed after with `impact_rank = None`).
  - `fragile: bool`: `True` when `swing_abs > 0` AND `evidence_tier in {"contested", "weak"}` AND (
    (`swing_pct is not None and swing_pct >= 0.10`) OR
    (`swing_pct is None and impact_rank is not None and impact_rank <= 3`)
  ) — prevents tiny near-zero drivers from being falsely flagged fragile purely by rank!
  - `fragility_reasons`: explicit codes (`"large_output_swing"`, `"top_impact_driver"`, `"linked_belief_contested"`, `"linked_belief_superseded"`, `"linked_belief_unverified"`, `"judgment_stance"`, `"no_source_or_belief"`).

---

## 4. Model Structural Evolution: Sandbox Diff & Unified `propose_model_revision`

### 4.1 Shared Candidate Normalization & Read-Only Sandbox Diff (`diff_model`)
- **Shared normalization helper `normalize_model_candidate(mid, candidate)`** (used by BOTH `diff_model` and `propose_model_revision` accept):
  - Reject non-`dict` root (`invalid_model_candidate`).
  - Reject non-JSON constants (`NaN`, `Infinity`, `-Infinity`, overflowed floats like `1e999`) via `json_bytes(candidate)`.
  - If `"model_id"` is present in `candidate` and `candidate["model_id"] != mid`, raise `ValueError("model_id_mismatch")`.
  - If `"model_id"` is absent, normalize copy with `{"model_id": mid, **candidate}` (accepts `{}` as a valid empty draft!).
  - Internal malformed sections/calendar/duplicate IDs/unfinished formulas stay intact and produce localized `diagnostics`.
- **In-memory `Model` & Single-Snapshot Same-Data Capture**:
  - `Model.__init__(self, project, mid, *, definition=None, snapshot=None)`: uses `definition is None` (NOT `if not definition:`) to decide whether to read `models/<mid>/model.json` from disk.
  - `diff_model(project, mid, request: ModelDiffRequest) -> ModelDiffResult`:
    - Mutually exclusive input validation (enforced in both Pydantic validator AND JSON Schema):
      - Inline `candidate: dict[str, Any]`, OR
      - `round_id: str` AND `item_id: str` (both required together; neither may be combined with `candidate`).
    - **Single atomic read snapshot under `write_lock(project.lock)`** using unlocked helpers (ZERO nested lock calls!), then release lock before executing numerical runs:
      - If `round_id` + `item_id` mode: load `threads/<rid>/thread.json` and `proposal.json` (plus `proposal_etag`):
        - Reject archived thread (`thread_archived`, 409), missing proposal/item (`proposal_item_not_found`, 404), non-pending item (`proposal_item_not_pending`, 409), wrong op (`invalid_proposal_op`, 400), or `payload.model_id != mid` (`model_id_mismatch`, 400).
        - Scan sibling pending `upsert_table` items in the same proposal and record `related_table_items: list[dict]` (`item_id`, `table_id`, `title`) + `preview_scope = "single_item_same_data"`!
      - Check `models/<mid>/model.json`: ONLY `404` (file absent) sets `is_new_model = True`, `before_def = None`, `before_etag = None`. Corrupted JSON on disk raises its real error (never silently masked as a new model!).
      - Capture all referenced tables' exact `(csv_bytes, meta_bytes, etag)` (union of before + candidate table refs), all `models/<mid>/scenarios/*.json` bytes, and `ledger/beliefs/*.json` bytes ONCE so `before` and `after` run on 100% identical data (`data_etags`)!
    - **Concise Single-Source Diff Result (`ModelDiffResult`)** (no duplicate `before_graph`/`after_graph` bloat!):
      - `model_id`, `scenario_id`, `is_new_model`, `before_etag`, `proposal_etag` (when previewing from thread), `preview_scope: "single_item_same_data"`, `related_table_items: list[dict]`, `data_etags: dict[str, str]`.
      - `structure`:
        - `title_changed: bool`, `calendar_changed: bool`, `before_calendar`, `after_calendar`
        - Per section (`inputs`, `assumptions`, `nodes`, `views`, `checks`) following `_indexed()` first-wins semantics (plus `ignored_entries` count/ids if duplicate/invalid IDs exist):
          - `added`: `[{ id, label, kind?, summary? }]`
          - `removed`: `[{ id, label, kind? }]`
          - `modified`: `[{ id, label, changed_fields: list[str], field_diffs: { field: { before, after } } }]`
          - `order_changed: bool` (true when common IDs changed relative declaration order!)
        - `graph_delta`: `{ added_nodes: list[str], removed_nodes: list[str], added_edges: list[dict], removed_edges: list[dict] }`
      - `output_deltas`: keyed by non-hidden output ID across union of before/after:
        - `label`, `before_kind`, `after_kind`, `unit`, `currency`, `scale`
        - `status`: `"unchanged"` | `"changed"` | `"added"` | `"removed"` | `"unit_changed"` | `"kind_changed"`
        - For scalar: `before`, `after`, `delta`, `delta_pct`
        - For series: `periods: { [period_id]: { status, before, after, delta, delta_pct } }` (aligned by period ID across union of calendars, distinguishing missing period vs null value vs changed value).
      - `affected_scenarios`: per scenario file in `models/<mid>/scenarios/*.json` (isolated if a scenario file has bad JSON or non-dict `overrides`, noting `error`):
        - `scenario_id`, `title`, `removed_assumptions: list[str]` (removed by THIS revision), `already_dangling_assumptions: list[str]` (already absent in before), `changed_unit_or_scale_assumptions: list[dict]` (`id`, `before_unit`, `after_unit`, `before_currency`, `after_currency`, `before_scale`, `after_scale`), `error: str | None`.
      - `candidate_diagnostics: list[Diagnostic]`
      - `candidate_belief_alerts: list[dict]`

### 4.2 9th Atomic Proposal Op: `propose_model_revision`
Added to `ProposalOp` in `contracts.py` and `_accept()` in `threads.py`:
- **Payload**:
  ```json
  {
    "model_id": "interconnect_bridge",
    "model": { "...complete candidate model.json..." },
    "change_summary": "..."
  }
  ```
- **Invariants in `_accept()`**:
  - `mid = identifier(payload.get("model_id"))`
  - **Human override sovereignty**: `raw_model = decision.human_override["model"] if "model" in decision.human_override else payload.get("model")` — NEVER read `human_override` from `payload`!
  - Validate & normalize via shared `normalize_model_candidate(mid, raw_model)`.
  - `aid = f"models/{mid}/model.json"`
  - **Same-batch conflict guard**: Track accepted `propose_model_revision` model IDs within the current `review_thread` call; if two accepted items in the same batch target the same `model_id`, raise `WorkspaceError("duplicate_model_revision_in_batch", 409, model_id=mid)`!
  - `batch.check_base(aid)` — exact Stage A 3-state `base_etags` lock (omitted allows creation only; `null` requires absence; hash requires exact match; `force` only bypasses `base_etags`, NEVER `proposal_etag` or target identity!).
  - `batch.put(aid, normalized)` — participates in the single atomic promotion & pre-image undo snapshot alongside tables (`.csv` + `.meta.json`), docs, beliefs, annotations, and thread/proposal metadata!

---

## 5. HTTP, CLI & MCP Surface Parity

### 5.1 HTTP (`packages/studio-core/src/studio_core/api/projects.py`)
- **Extended**: `POST /api/v1/projects/{pid}/models/{mid}/run` — accepts optional `elasticity: ElasticityRequest | bool | None = None`, returns `graph`, `belief_alerts`, and optional `elasticity`.
- **New**: `POST /api/v1/projects/{pid}/models/{mid}/diff` — accepts `ModelDiffRequest` (`extra="forbid"`), returns `ModelDiffResult`.
- **Direct human editing**: Reuses existing `GET` / `PUT /api/v1/projects/{pid}/assets/models/{mid}/model.json` with `If-Match` / `expected_etag`.

### 5.2 CLI (`packages/studio-core/src/studio_core/cli.py`)
- **Extended**: `studio model run <pid> <model_id>` adds `--elasticity`, `--target-node`, `--period-id`, `--fallback-delta-pct`.
- **New**: `studio model diff <pid> <model_id>` dispatched **BEFORE** constructing `Model(project, mid)` (so brand-new models work!). Supports `--candidate <FILE>` (or `--json`/`--file`) OR `--round <ROUND_ID> --item <ITEM_ID>`, plus `model_options`.

### 5.3 MCP (`packages/studio-core/src/studio_core/api/mcp.py`)
- Expands from 9 tools to **11 tools** (updating `tests/test_stage_a_interfaces.py:243` explicitly to assert the exact 11-tool allowlist, maintaining the invariant of ZERO direct main-workspace mutation tools!):
  1. **`studio_model_inspect`**: `pid`, `model_id`, optional `scenario_id="base"`, optional `overrides={}`, optional `elasticity=False` (or `ElasticityRequest`), optional `waterfall=[]`.
  2. **`studio_model_diff`**: `pid`, `model_id`, mutually exclusive (`candidate` OR `round_id` + `item_id`), optional `scenario_id="base"`, optional `overrides={}`.
- **Implementation hygiene**:
  - Dispatch `studio_model_inspect` and `studio_model_diff` BEFORE `rid = values.pop("round_id")` in `_run_tool()`.
  - `extra="forbid"` on argument wrappers and nested option models; candidate model dict remains open.
  - Enforce a practical MCP request body limit (2 MB → JSON-RPC error `-32600` / HTTP `413`) and response truncation guard / clean error if serialized response exceeds safe bounds (e.g. 4 MB).
  - Strict parity: REST, CLI, and MCP all invoke the exact same `Model.run` and `diff_model` services!

### 5.4 Docs & Skill Sync
- Regenerate `docs/openapi.v1.json`.
- Update `.agents/skills/research-studio-agent/SKILL.md` (documenting `studio_model_inspect`, `studio_model_diff`, `actuals`/`forecast`/`period_expressions`, `kind: "qualitative"`, `belief_refs`, `propose_model_revision`, and reminding Agents to stick to read + thread draft commands only).

---

## 6. Stage B Frontend Scope (`apps/studio-web` · Antigravity Owned)

Implemented by Antigravity after Stage B backend passes Code Review & full test suite:
1. **「机制与模型」(`AssumptionLabSurface.tsx`)**:
   - Interactive **Causal Mechanism Graph** (auto-layered BoardUI SVG + cards, hiding `hidden: true` helper nodes by default, showing dashed qualitative edges and lagged indicators; clicking a node highlights upstream/downstream links, inspects its branch formulas / qualitative mechanism, and offers「加入焦点」/「质疑此机制」).
   - **Live Assumption Cards**: Surface `belief_alerts` (amber/rose clickable `rs://` links to contested/superseded beliefs), **「单因素区间影响」** (Tornado panel + Fragile High-Impact badge + one-click「核验此假设」), lightweight inline editor for assumption metadata (`rationale`, `falsifier`, `stance_kind`, `mechanism`, `belief_refs`, `range_hint`), and「+ 新增定性骨架节点」modal/drawer (saved via optimistic `ETag` `PUT`).
   - **Pending Structural Revision Banner & Interactive Sandbox Diff Modal**: Surfaces pending `propose_model_revision` items for the active model, displays `structure` changes + `affected_scenarios` + `related_table_items` notice + same-data `output_deltas` table, with direct jump to review in `ThreadsReviewSurface.tsx`.
2. **「探索评审」(`ThreadsReviewSurface.tsx`)**:
   - Rich card rendering for `propose_model_revision`: displays `change_summary` + on-demand inline Sandbox Diff (`POST /models/{mid}/diff` with `round_id` + `item_id`) directly inside the review card before accepting/rebutting/undoing!
