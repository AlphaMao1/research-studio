# Research Studio — Repository Invariants & Agent Guide (AGENTS.md)

This repository contains the source code for **Research Studio**, a local-first, Git-native fundamental investment research workbench with zero built-in LLM chatbox. Current architecture status is summarized in [handoff.current.md](handoff.current.md) and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## 1. Three-Directory Physical Isolation
- **Source Repository (this repo)**: Contains `packages/data-engine`, `packages/studio-core`, `apps/studio-web`, `tests/`, `docs/`, and self-contained demo fixtures under `examples/`. Never commit personal holdings, downloaded PDFs, `.duckdb`/`.sqlite` files, or live market caches into the root tree.
- **Research Workspace (`RESEARCH_WORKSPACE_DIR`)**: Plain-text Git repository storing user research projects (`project.json`, `base/`, `ledger/`, `models/`, `research/`, `threads/`).
- **Local Cache (`RESEARCH_CACHE_DIR`, non-Git)**: Stores reproducible market Parquet shards (`market/`), content-addressed primary filings (`library/<sha256>`), and mutable runtime state (`studio-runtime/focus/` and `studio-runtime/undo/`).

## 2. Core Architectural Invariants
- **Human Cognitive Sovereignty**: External AI agents connect over loopback MCP (`http://127.0.0.1:8765/mcp`) or `studio` CLI using read tools and isolated `threads/<round_id>/` proposals (`studio_thread_open`, `studio_thread_save_notes`, `studio_thread_submit_proposal`). Generic asset endpoints (`PUT/DELETE /assets/*`) reject `ledger/*` and `threads/*` (`403`).
- **Deterministic Financial Arithmetic**: All model evaluation, 2D sensitivity matrices, 1-factor elasticity sweeps, and Sandbox Model Diffs run in Python `Decimal` with strict unit, currency, scale, and `measure_kind` enforcement.
- **Draft Save vs. Evaluation Separation**: Saving drafts, creating partial beliefs, or sketching `kind: "qualitative"` causal nodes never blocks on incomplete formulas or low-conviction assumptions; numerical issues surface strictly as cell/node-level `diagnostics` during `run`.
- **Frontend (`apps/studio-web`)**: Follows [DESIGN.md](DESIGN.md) with React 19, TypeScript (`strict`, `noUnusedLocals`), Tailwind v4, `react-aria-components`, custom SVG/`d3-scale` financial charts, and `lightweight-charts` (**no ECharts or PineTS**).

## 3. Standard Verification Commands
- **Python Lint & Tests**:
  - `uv run ruff check .`
  - `uv run pytest -q`
- **Frontend Typecheck & Production Build**:
  - `pnpm --dir apps/studio-web run build`
- **Workspace & Demo Sandbox Check**:
  - `uv run studio --workspace-dir examples/workspace --cache-dir examples/cache project check anthropic-s1`
  - `uv run studio serve --demo --host 127.0.0.1 --port 8765`
