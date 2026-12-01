# Research Studio — Current Architecture & Handoff Status (handoff.current.md)

> Last Updated: 2026-12-01  
> Status: Stage A (Human Cognitive Sovereignty + Loopback MCP) + Stage B (Causal Mechanism Graph + Sandbox Model Diff) + Ephemeral Demo Sandbox (`--demo`) + Full EN/ZH Bilingual Workbench

---

## 1. Directory Isolation & MCP Integration

- **Source Repo (`research-studio`)**: Monorepo housing `packages/data-engine`, `packages/studio-core`, `apps/studio-web`, `examples/`, `tests/`, and `docs/`.
- **Research Workspace (`RESEARCH_WORKSPACE_DIR`)**: Plain-text Git workspace (`project.json`, `base/`, `ledger/`, `models/`, `research/`, `threads/`). Bundled demo workspace lives at `examples/workspace` (`anthropic-s1` and `sh688008-montage`).
- **Local Cache (`RESEARCH_CACHE_DIR`)**: Non-Git directory holding partitioned Parquet market data (`market/`), content-addressed filing originals (`library/`), and runtime state (`studio-runtime/focus/` and `studio-runtime/undo/`). Compact offline demo cache lives at `examples/cache`.
- **Loopback MCP Endpoint**: `http://127.0.0.1:8765/mcp` (enforced loopback-only `Host`/`Origin` via `LocalMcpMiddleware`; configure in `.kiro/settings/mcp.json` or any MCP client). Exposes 11 read + sandboxed-thread tools with zero direct main-workspace mutation tools.
- **Agent Skill**: `.agents/skills/research-studio-agent/SKILL.md` documents the 11 MCP tools, CLI parity, `measure_kind` table schemas, and `propose_model_revision` workflow.

---

## 2. Delivered Capabilities

### Stage A: Human Cognitive Sovereignty & Sandboxed Review Loop
- **Belief Ledger (`ledger/beliefs/*`) & Margin Annotations (`ledger/annotations/*`)**: Orthogonal modeling of human stance (`my_call`, `hunch`, `open_question`) vs. evidence status (`verified`, `partial`, `contested`, `unverified`) with unidirectional immutable `supersedes` chains.
- **Live Focus Bar (`studio-runtime/focus/*`) & Symmetric Deep Links (`rs://<slug>/<kind>/<id>#...`)**: Pin beliefs, annotations, model assumptions, or sources with a short note; copy an agent cue or export a self-contained Markdown handoff pack (`studio handoff pack`).
- **Sandboxed Exploration Rounds (`threads/<rid>/`), Selective Promotion & Atomic Undo**: Agents write isolated notes and typed atomic proposals (`base_etags` 3-state optimistic lock). Analysts accept (with optional inline override), ignore, or rebut items under `.studio.lock`, backed by pre-image snapshots and ETag-verified 1-click Atomic Undo.

### Stage B: Causal Mechanism Graph, Elasticity & Sandbox Model Diff
- **Clean Multi-Period Dispatch & Per-Period Topological Sort**: Supports `actuals`, `forecast`, and `period_expressions` with per-period dependency resolution, `cum_sum` node-scoped cache isolation, and mixed-period waterfall bridges.
- **Qualitative Causal Skeletons (`kind: "qualitative"`)**: Capture unquantified operating mechanisms and structural risks inside `model.json` (`depends_on`, `affects`, `mechanism`, `belief_refs`) without blocking numerical runs or snapshots.
- **Bidirectional Research ↔ Model Intelligence**:
  - `belief_alerts`: Automatically flags superseded, contested, unverified, missing, or corrupted linked beliefs on model assumptions and graph nodes.
  - `elasticity`: 1-factor `Decimal` range sweeps across `[low, base, high]` (`max - min` spread) identifying Fragile High-Impact Assumptions.
- **Sandbox Model Diff (`diff_model` & `propose_model_revision`)**: Evaluates candidate `model.json` revisions against an identical locked snapshot of base tables and scenarios, reporting structural changes, affected scenarios, and per-period `Decimal` output deltas before promotion.

### Demo Sandbox & Production Readiness
- **Zero-Key Ephemeral Demo Mode (`--demo` / `STUDIO_DEMO_MODE=1`)**: Copies `examples/workspace` into an isolated temp runtime, enables 1-click **Reset Sandbox**, defaults to English (`EN | 中` instant toggle), and blocks outbound `/data/fetch` (`403 demo_fetch_disabled`).
- **Performance & Bundle Discipline**: Thread-local in-memory DuckDB connection reuse, cached instrument search, single-pass strict JSON parsing, lazy-loaded secondary React views/charts (`index` entry ~113 kB), and strict Ruff + TypeScript hygiene.

---

## 3. Verification & Quick Launch

- **Backend**: `uv run ruff check .` (0 errors) · `uv run pytest -q` (`111 passed`)
- **Frontend**: `pnpm --dir apps/studio-web run build` (`tsc -b && vite build`, 0 errors, 0 chunk warnings)

```bash
# Ephemeral Demo Sandbox (bundled Anthropic post-IPO + Montage projects)
uv run studio serve --demo --host 127.0.0.1 --port 8765

# Persistent Workspace Mode (for live MCP exploration rounds that persist to disk)
uv run studio serve --host 127.0.0.1 --port 8765 --workspace-dir examples/workspace --cache-dir examples/cache
```
