# Research Studio

**The Local-First, Human-Owned Fundamental Investment Research Workbench — With Zero Built-In AI Chatbox.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Python 3.12+](https://img.shields.io/badge/Python-3.12+-3776AB.svg)](pyproject.toml)
[![React 19 + TypeScript](https://img.shields.io/badge/Frontend-React%2019%20%2B%20TS-61DAFB.svg)](apps/studio-web/package.json)
[![Bilingual EN/ZH](https://img.shields.io/badge/UI-English%20%7C%20%E4%B8%AD%E6%96%87-10B981.svg)](#bilingual-workbench)

**English** | [简体中文](README.zh-CN.md) · [**Live Cloud Run Demo Sandbox →**](https://research-studio-856206696998.us-central1.run.app)

> **Why we deleted the built-in AI chatbox:** When an LLM lives inside your financial spreadsheet or memo editor, it silently overwrites your thesis, mixes run-rate ARR with quarterly GAAP revenue, and hallucinates arithmetic. **Research Studio** flips the architecture: human beliefs, immutable revision chains, primary source anchors, and deterministic `Decimal` operating models live as plain-text Git files on disk. External AI harnesses (**Kiro CLI**, Claude Code, Codex, OpenCode, or any MCP/ACP client) connect via **bidirectional loopback ACP + MCP** — Studio dispatches live Focus context to `kiro-cli acp`, automatically injects its live `/mcp` server, and receives **sandboxed proposals** — never direct overwrites.

![Research Studio — Post-IPO Anthropic Beliefs Ledger & Core Thesis](docs/assets/beliefs-light.png)

---

## Visual Tour: Dual Palettes, Native Kiro ACP & Sandbox Model Diff

| Native Kiro ACP Co-Researcher (Swiss Archival Graphite Dark) | Same-Data Sandbox Model Diff & Atomic Review |
| :---: | :---: |
| ![Models Lab & Native Kiro ACP Console](docs/assets/models-acp-graphite-dark.png) | ![Threads Sandbox Model Diff](docs/assets/threads-sandbox-diff.png) |

---

## The "Frankenstein" Architecture

Research Studio stitches five radically different disciplines into a single cohesive workbench:

```mermaid
flowchart LR
    H["Human Analyst (Web UI · EN/ZH · Dual Palettes)"] <-->|"ETag Optimistic Locking + SSE"| API["FastAPI Core + Deterministic Decimal Engine"]
    API <-->|"Plain-Text Git Files (JSON / CSV / MD)"| WS["Research Workspace (Beliefs · Models · Memos · Threads)"]
    API <-->|"Offline Parquet + DuckDB"| DATA["Multi-Market Data Engine (US · CN A-Share · HK)"]
    API -->|"Loopback ACP (kiro-cli acp + auto /mcp injection)"| AGENT["External AI Harness (Kiro · Claude · Codex · OpenCode)"]
    AGENT -->|"Stateless Loopback MCP (/mcp, 11 tools) + CLI"| API
    AGENT -.->|"Sandboxed Proposals Only (Never Direct Overwrite)"| WS
```

1. **Git-Native Belief Ledger (`ledger/`)**: First-class human judgments (`my_call`, `hunch`, `open_question`) with explicit **falsifiers**, **immutable `supersedes` revision chains**, and **`rs://` margin annotations**. Contested beliefs automatically trigger live red/amber alert badges across linked model assumptions and causal graph nodes.
2. **Deterministic Multi-Period Operating Engine (`models/`)**: Strict `Decimal` arithmetic (38-digit precision) with **unit & `measure_kind` enforcement** (`Q_flow` vs. `run_rate` vs. `ratio` can never be accidentally summed), `actuals`/`forecast` period dispatch, qualitative causal skeletons, **2D sensitivity heatmaps**, **waterfall bridges**, **1-factor elasticity tornado charts**, and immutable pinned snapshots.
3. **Bidirectional Loopback ACP + MCP Agent Loop (`/api/v1/acp` + `/mcp` + `threads/`)**:
   - **Native ACP Bridge (`kiro-cli acp`)**: Dispatch live Focus context directly from the Focus Bar into your local Kiro CLI (or Claude / Codex / OpenCode / Gemini ACP harness) with real-time streaming, tool-call telemetry, interactive permission approval, and automatic loopback `/mcp` URL injection — **zero built-in LLM API keys and zero window switching**. Automatically disabled in hosted/Cloud Run mode (`STUDIO_DISABLE_ACP=1`).
   - **Stateless Loopback MCP (11 tools) + CLI**: Agents call `studio_get_focus`, `studio_model_inspect`, `studio_model_diff`, and submit isolated proposals (`propose_model_revision`, `challenge_belief`, `add_source`). You inspect a full **Sandbox Model Diff** (structure delta + Decimal output deltas + affected scenarios) before clicking **Accept** — backed by **1-click Atomic Undo** with drift protection.
4. **Offline-First Multi-Market Data Engine (`packages/data-engine`)**: Free-first market data pipeline across **US (SEC EDGAR XBRL, Tiingo, Finnhub, FRED)**, **China A-Shares (FTShare, BaoStock, CNINFO)**, and **Hong Kong (HKEXnews)** stored in partitioned Parquet + in-memory DuckDB. Explicit `fetch` vs. zero-network `query` separation.
5. **Publication-Grade Visual Workbench (`apps/studio-web`)**: Built with React 19, TypeScript, Tailwind v4, SVG/d3-scale institutional charts, TradingView Lightweight Charts, interactive Causal Mechanism DAG, **dual Light/Dark institutional palettes** (**Warm Limestone / Obsidian** & **Swiss Archival Graphite**), full **EN / 中文 live toggle**, and **3× HD PNG export**.

---

## 60-Second Quickstart (Zero API Keys Required)

Research Studio bundles a complete, self-contained **Demo Sandbox** featuring:
- **`anthropic-s1`** (Flagship Post-IPO Coverage — `NASDAQ: ANT`): Reconciles Anthropic's November 19, 2026 Form 424B4 final IPO prospectus, November 25 Form 8-K, and live Week-1 Nasdaq trading (`$83.00` offer -> `$82.79` close): `$33.24B` 9M revenue (`$16.96B` Q3, `$81B` Oct ARR), Note 8 customer-serving gross margin (`85.7%`) vs. `$5.0B` Q3 short-term burst compute, `+$6.57B` 9M operating cash flow, `$232.35B` pro forma cash, and `$900.9B` in multi-year compute commitments (`$451.6B` through 2030) — complete with an immutable belief revision chain, contested commitment alert, multi-year per-share valuation model, and a ready-for-review exploration round with **Sandbox Model Diff**.
- **`sh688008-montage`** (China A-Share): Montage Technology DDR5 & PCIe Retimer multi-year operating model.
- **Offline Market Cache**: Pre-cached `US.ANT`, `US.NVDA`, `US.AMZN`, `CN.SH.688008`, and `HK.00700` price bars and financial facts.

```bash
# 1. Install Python dependencies (Python 3.12+ & uv)
uv sync

# 2. Build the frontend SPA (Node 20+ & pnpm)
pnpm --dir apps/studio-web install --frozen-lockfile
pnpm --dir apps/studio-web run build

# 3. Launch the ephemeral Demo Sandbox (zero API keys needed)
uv run studio serve --demo --host 127.0.0.1 --port 8765
```

Open **`http://127.0.0.1:8765/`** in your browser. Feel free to edit beliefs, drag assumption sliders, preview Sandbox Model Diffs, accept or rebut proposals, and click **Demo Sandbox → Reset** in the sidebar footer at any time to restore the pristine workspace.

---

## Connecting External AI Agents (Kiro / Claude Code / Codex)

Start Research Studio against your own Git workspace:

```bash
export RESEARCH_WORKSPACE_DIR=/path/to/your-research-workspace
export RESEARCH_CACHE_DIR=/path/to/your-research-cache
uv run studio serve --host 127.0.0.1 --port 8765
```

Register the local loopback MCP endpoint in **Kiro** (`.kiro/settings/mcp.json`) or any MCP-compatible coding agent:

```json
{
  "mcpServers": {
    "research-studio": {
      "url": "http://127.0.0.1:8765/mcp",
      "disabled": false
    }
  }
}
```

### Example Human ↔ Agent Loop (ACP Direct or Clipboard Cue)
1. **Direct Local ACP (Recommended)**: Pin a contested belief or model assumption to the **Focus Bar** and click **Kiro ACP**. Studio spawns `kiro-cli acp` locally, automatically attaches your running `/mcp` server and live Focus context, and streams tool calls (`studio_get_focus`, `studio_model_inspect`, `studio_thread_submit_proposal`) directly inside the drawer.
2. **Clipboard / Cloud Handoff**: Click **Copy Agent Cue** (for any external terminal MCP agent) or **Handoff Pack** (for self-contained cloud research).
3. Back in **Review Threads**, click **Preview Sandbox Diff** to compare structural & numerical deltas across scenarios, then **Accept**, **Rebut**, or **Atomic Undo**.

---

## Deploying the Public Demo Sandbox (Google Cloud Run)

A zero-secret multi-stage [`Dockerfile`](Dockerfile) is included for instant serverless deployment:

```bash
gcloud run deploy research-studio \
  --source . \
  --region us-central1 \
  --allow-unauthenticated \
  --memory 1Gi \
  --max-instances 3 \
  --set-env-vars STUDIO_DEMO_MODE=1
```

In `STUDIO_DEMO_MODE=1`:
- Each container runs against an ephemeral sandbox copy of `examples/workspace` and offline `examples/cache`.
- Outbound market fetches (`/api/v1/data/fetch`, `/filings/*`) return `403 demo_fetch_disabled`; `/mcp` remains locked to loopback-only headers.
- Visitors get a one-click **Reset Sandbox** control and automatic English default (`?lang=en|zh` override supported).

See [docs/DEPLOY_CLOUD_RUN.md](docs/DEPLOY_CLOUD_RUN.md) for Cloud Console zero-CLI deployment steps.

---

## Repository Layout

| Path | Description |
| --- | --- |
| `packages/studio-core` | Project protocol (`base/`, `ledger/`, `models/`, `research/`, `threads/`), deterministic `Decimal` formula/graph/diff/elasticity engine, FastAPI + SSE + loopback MCP server, `studio` CLI |
| `packages/data-engine` | Free-first multi-market data connectors (US/CN/HK), XBRL/filing normalization, partitioned Parquet + DuckDB cache |
| `apps/studio-web` | Bilingual EN/ZH React 19 + TypeScript + BoardUI financial workbench, SVG/d3 charts, Causal DAG, Sandbox Diff UI |
| `examples/` | Bundled flagship demo workspace (`anthropic-s1`, `sh688008-montage`) and compact offline market cache (`US.ANT`, `US.NVDA`, `US.AMZN`, `CN.SH.688008`, `HK.00700`) |
| `tests/` | Comprehensive pytest suite covering formulas, unit safety, belief revision chains, atomic review/undo, MCP security, and demo sandbox |
| `docs/` | Architecture specification ([docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)) and Cloud Run deployment guide ([docs/DEPLOY_CLOUD_RUN.md](docs/DEPLOY_CLOUD_RUN.md)) |

---

## CLI Cheat Sheet

```bash
# Inspect projects and validate all formulas, unit dimensions, and citations
uv run studio --workspace-dir examples/workspace project list
uv run studio --workspace-dir examples/workspace project check anthropic-s1

# Run deterministic model with 1-factor elasticity tornado & waterfall bridge
uv run studio --workspace-dir examples/workspace model run anthropic-s1 operating_cash_valuation --elasticity

# Preview Sandbox Model Diff for a pending agent proposal ($451.6B pre-2031 commitment floor)
uv run studio --workspace-dir examples/workspace model diff anthropic-s1 operating_cash_valuation --round r01_commitment_wall_stress_test --item it_model_commitment_floor --scenario commitment_overhang

# Multi-scenario comparison (Base vs. Bear $901B Commitment Overhang vs. Bull Enterprise Breakthrough)
uv run studio --workspace-dir examples/workspace model compare anthropic-s1 operating_cash_valuation base commitment_overhang enterprise_breakthrough
```

## License

Released under the [MIT License](LICENSE).
