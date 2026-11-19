---
name: research-studio-agent
description: Work with Research Studio projects, evidence, Markdown, comparison tables and operating models through the studio CLI and file protocol.
---

# Research Studio projects

Use `studio project list` and `studio project show <pid>` to find the project and its asset paths. Use `studio project init <slug> --title <title>` to start a project. Pass `--workspace-dir <path>` or set `RESEARCH_WORKSPACE_DIR` for a different workspace. The service shares the CLI's behavior. Start it with `studio serve --workspace-dir <path> --cache-dir <path>` and consult `docs/openapi.v1.json` for HTTP requests.

## Evidence and research

- Keep project work in `projects/<slug>/`. A project may contain only `project.json` and a Markdown note under `research/`. Record a clear research stance and the evidence or working assumptions behind it. Use models when a numerical relationship helps the research.
- Read the current asset with `studio asset get <pid> <aid>`. Write one asset at a time with `studio asset put <pid> <aid> --file <path> --expected-etag <etag>`. Pass Markdown as text and JSON assets as JSON objects. Paths are relative to the project and use forward slashes. For a table, use the CSV path as the asset ID and pass `--csv-file` and `--meta-file` together. An ETag conflict exits with code 3 and returns the latest asset. Re-read and merge the intended change before retrying.
- For evidence, use `studio source add <pid> <source_id> --file <source.json>` and `studio source show <pid> <source_id>`. A source can hold a URL, a content-addressed library reference, and anchors with stable IDs, quotes and page or time positions. Cite a specific anchor with `[@source:<source_id>#<anchor_id>]`. Use `pdf_page` as a positive integer or an object of positive page numbers, and `time_range_ms` as `[start, end]` in milliseconds.
- Put independently editable comparisons in `research/tables/`. Preserve stable CSV column IDs and record display labels, types, units and scale in the companion `.meta.json`. For mixed evidence tables, declare e.g. `"row_dimensions":{"measure_kind":"basis","unit":"units","qualifier":"bound"}` and optionally scope it with `"row_dimension_columns":["value"]`. This preserves distinctions among recognized flow, annualized run rate, point balances and contractual bounds. Use `studio table import <pid> <table_id> --file <data-query.json>` for Stage 1 cache results. The import records the query, coverage and data version in `base/tables/`. `studio table rows <pid> <table_id> --filters <json> --limit 40` reads selected rows.
- Save chart specs in `research/charts/<chart_id>.json`, with `chart_type`, `table_ref` or inline `series`, and axis/series encodings. A chart can reference either table layer. Save optional display fields such as `actual_through`, reference lines, labels and source notes in the chart spec. Use `::table{ref="peers" columns="company,measure"}` and `::chart{ref="market_map"}` on their own Markdown lines. Use a layer-qualified table path if the short ID is shared by both layers.

## Operating scenarios

Save the definition at `models/<model_id>/model.json`. Each input has an `id`, `table_ref` and `value_column`. Specify `filters` (column-to-value object or filter clauses), a `period_column` and optional `period_map` to align reported periods. An unqualified scalar or period binding with multiple matching rows needs an explicit `aggregate`. An optional `calendar` supplies ordered `period_ids` and `actual_through`. Assumptions use `id`, `label`, `default_value`, unit/currency/scale, and a `stance_kind` of `fact_bound`, `working_assumption` or `judgment`. Add the rationale, falsifier, range hint and source references when available.

A node has an `id`, `expression` and an optional `kind`, unit, currency, scale and chart role. Use `lag(cash_close, 1, initial=cash_0) + fcf` for a cash balance. The prior period follows the declared calendar. Percent inputs with unit `%` use display amounts such as `15` for 15%. Use `fx(amount, rate, "CNY")` for an explicit conversion. For compatible input amounts, `scale` converts from the stored value to base units during calculation and back to display units at output.

- Save named scenarios under `models/<model_id>/scenarios/` with `overrides` and optional narrative, conditions and falsifiers. Run `studio model run <pid> <model_id> --scenario base --set growth=15`, and pass a JSON request to scan `sensitivity` or select nodes for a `waterfall`. Run overrides are temporary.
- Compare `studio model compare <pid> <model_id> base upside`. For two cases of the same scenario with different overrides, pass a request file with a `scenarios` list of objects containing `scenario_id`, `label` and `overrides`.
- Capture a run's JSON output and pass it to `studio model pin <pid> <model_id> <snapshot_id> --run-file <run.json>` to preserve the original inputs, formulas and outputs. Use an optional `--outputs` list for a slice. Render a live result with `::model-view{ref="operating#cash_close" scenario="upside"}`. Cite a pinned output or view with `::model-view{ref="snap:operating/review_01#cash_close"}`.

Use `studio project check <pid>` or `studio view resolve <pid> <doc_slug>` to inspect draft diagnostics. Use `studio project watch <pid>` or the project's SSE endpoint to observe durable edits. Keep each edit scoped to the relevant evidence, note, table, chart or model.
