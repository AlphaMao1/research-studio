---
name: research-studio-agent
description: Read Research Studio context and work with evidence, models and human-reviewed exploration through local MCP or the studio CLI.
---

# Research Studio projects

## Get focus before research

- Connect to `http://127.0.0.1:8765/mcp` or use the `studio` CLI. Find the project with `studio_list_projects` or `studio project list`.
- Read `studio_get_focus` or `studio focus get <pid>` first. Start with the user's pinned references, active annotations and current beliefs. Check `source_index` and active rounds before searching for evidence or reopening a line of inquiry.
- Use `studio_get_project` or `studio project show <pid>` for the asset tree. Use `studio_read_asset` or `studio asset get <pid> <aid>` for content and ETags.

Select the right workflow (source verification, data retrieval, or deterministic modeling) from the research question. For a cloud agent without local disk access, `studio handoff pack <pid>` exports a self-contained Markdown packet with the current focus, referenced content, and research context.

## Explore and submit

For agent work, use read commands and thread drafts. Leave main-workspace edits, review decisions and undo to the human.

1. Open a round with `studio_thread_open` or `studio thread open <pid> [round_id]`. Record the question, `relation_kind` and `parent_uris` so its relationship to the user's work is visible.
2. Save Markdown with `studio_thread_save_notes` or `studio thread notes <pid> <round_id> --file <notes.md> --expected-etag null`. First saves declare `expected_etag: null`. For later saves, copy `notes_etag` or `proposal_etag` from `studio_thread_status` or `studio thread show <pid> <round_id>`.
3. Submit suggestions with `studio_thread_submit_proposal` or `studio thread propose <pid> <round_id> --file <proposal.json>`. Give each item a stable `item_id` and one atomic `op`. Put the last read ETag in `base_etags[aid]` for every existing write target, or `null` when the target must be absent. Use the combined ETag at the CSV asset path for a table. Read and merge again after a conflict. Use new item IDs when following up on decided items.
4. Read human decisions and any active rebuttal annotations on the next pass. A rebuttal links to `rs://<slug>/thread/<round_id>#item=<item_id>` and becomes visible in focus immediately. Changes to beliefs and annotations belong to human endpoints or the human review flow. Keep alternative statements and evidence in proposals until review.

Use `studio project init <slug> --title <title>` when asked to create a project. Set `--workspace-dir <path>` or `RESEARCH_WORKSPACE_DIR` to select a workspace. Start the local service with `studio serve --workspace-dir <path> --cache-dir <path>`. See `docs/openapi.v1.json` for HTTP requests and proposal fields.

## Evidence and research

- Keep project work in `projects/<slug>/`. A project may contain only `project.json` and a Markdown note under `research/`. Record a clear research stance and the evidence or working assumptions behind it. Use models when a numerical relationship helps the research.
- Paths are relative to the project and use forward slashes. For an explicitly requested direct edit of a research asset, use `studio asset put <pid> <aid> --file <path> --expected-etag <etag>`. Pass Markdown as text and JSON as objects. For a table, use the CSV path and pass `--csv-file` and `--meta-file` together. An ETag conflict exits with code 3 and returns the latest asset.
- For evidence, use `studio source add <pid> <source_id> --file <source.json>` and `studio source show <pid> <source_id>`. A source can hold a URL, a content-addressed library reference, and anchors with stable IDs, quotes and page or time positions. Cite a specific anchor with `[@source:<source_id>#<anchor_id>]`. Use `pdf_page` as a positive integer or an object of positive page numbers, and `time_range_ms` as `[start, end]` in milliseconds.
- Put independently editable comparisons in `research/tables/`. Preserve stable CSV column IDs and record display labels, types, units and scale in the companion `.meta.json`. For mixed evidence tables, declare e.g. `"row_dimensions":{"measure_kind":"basis","unit":"units","qualifier":"bound"}` and optionally scope it with `"row_dimension_columns":["value"]`. This preserves distinctions among recognized flow, annualized run rate, point balances and contractual bounds. Use `studio table import <pid> <table_id> --file <data-query.json>` for Stage 1 cache results. The import records the query, coverage and data version in `base/tables/`. `studio table rows <pid> <table_id> --filters <json> --limit 40` reads selected rows.
- Save chart specs in `research/charts/<chart_id>.json`, with `chart_type`, `table_ref` or inline `series`, and axis/series encodings. A chart can reference either table layer. Save optional display fields such as `actual_through`, reference lines, labels and source notes in the chart spec. Use `::table{ref="peers" columns="company,measure"}` and `::chart{ref="market_map"}` on their own Markdown lines. Use a layer-qualified table path if the short ID is shared by both layers.

## Operating scenarios

Save the definition at `models/<model_id>/model.json`. Each input has an `id`, `table_ref` and `value_column`. Specify `filters` (column-to-value object or filter clauses), a `period_column` and optional `period_map` to align reported periods. An unqualified scalar or period binding with multiple matching rows needs an explicit `aggregate`. An optional `calendar` supplies ordered `period_ids` and `actual_through`. Assumptions use `id`, `label`, `default_value`, unit/currency/scale, and a `stance_kind` of `fact_bound`, `working_assumption` or `judgment`. Add the rationale, falsifier, range hint and source references when available.

A quantitative node has an `id`, expression and optional kind, unit, currency, scale and chart role. Series can use `actuals` through `calendar.actual_through` and `forecast` afterward. `period_expressions` overrides either branch for a named period. `expression` is the fallback. Use `lag(cash_close, 1, initial=cash_0) + fcf` for a cash balance. The prior period follows the declared calendar. Percent inputs with unit `%` use display amounts such as `15` for 15%. Use `fx(amount, rate, "CNY")` for an explicit conversion. For compatible input amounts, `scale` converts from the stored value to base units during calculation and back to display units at output.

Use `kind: "qualitative"` for an unquantified mechanism. Set `depends_on` to input, assumption or node IDs and `affects` to assumption or node IDs. Add `mechanism`, `open_question` or `source_refs` as available. Assumptions and nodes may link human judgments by ID in `belief_refs`.

- Save named scenarios under `models/<model_id>/scenarios/` with `overrides` and optional narrative, conditions and falsifiers. Run `studio model run <pid> <model_id> --scenario base --set growth=15`, and pass a JSON request to scan `sensitivity` or select nodes for a `waterfall`. Run overrides are temporary.
- Read a model with `studio_model_inspect` or `studio model run`. Inspect `graph` for dependency direction and `belief_alerts` for linked evidence changes. Pass `elasticity: true` or `--elasticity` to scan one assumption range at a time. A scan can specify `target_node_id` and `period_id`.
- Preview a revision with `studio_model_diff` or `studio model diff <pid> <model_id> --candidate <model.json>`. Preview a pending item with `--round <round_id> --item <item_id>`. Both runs use the same captured data. Sibling table proposals appear in `related_table_items`.
- Submit the complete candidate as a `propose_model_revision` item with `payload.model_id`, `payload.model` and `payload.change_summary`. Set the model asset's current ETag in `base_etags`, or use null for a new model. Promotion and undo use the human review flow.
- Compare `studio model compare <pid> <model_id> base upside`. For two cases of the same scenario with different overrides, pass a request file with a `scenarios` list of objects containing `scenario_id`, `label` and `overrides`.
- Capture a run's JSON output and pass it to `studio model pin <pid> <model_id> <snapshot_id> --run-file <run.json>` to preserve the original inputs, formulas and outputs. Use an optional `--outputs` list for a slice. Render a live result with `::model-view{ref="operating#cash_close" scenario="upside"}`. Cite a pinned output or view with `::model-view{ref="snap:operating/review_01#cash_close"}`.

Use `studio project check <pid>` or `studio view resolve <pid> <doc_slug>` to inspect draft diagnostics. Use `rs://<slug>/<kind>/<id>` for navigation, for example `rs://<slug>/model/operating#assumption=growth`. Keep source citations and pinned model embeds in their existing syntax. Use `studio project watch <pid>` or the project's SSE endpoint to observe durable edits and re-read current round status after reconnecting.
