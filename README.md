# Research Studio

**An AI-assisted fundamental research workbench built around one rule: let AI do the heavy lifting, while you stay in full control of the thesis and operating model.**

[**Try the Live Demo →**](https://research-studio-856206696998.us-central1.run.app) *(No signup · Preloaded with Anthropic `NASDAQ: ANT` & [Duan Yongping × PDD `NASDAQ: PDD`](https://research-studio-856206696998.us-central1.run.app/?project=pdd-duan-zh&surface=models))* · **[🇨🇳 简体中文文档](README.zh-CN.md)** | **English**

![Research Studio — Human-in-Control Fundamental Research Loop](docs/assets/hero-overview.png)

---

## The Core Idea

Most open-source financial AI projects focus on technical indicators, price signals, or quantitative backtesting. **Research Studio** is built from a **fundamental, primary-market investor's perspective**.

In fundamental investing, a 5-year model is not about chasing false precision to the third decimal place. What matters is **projecting your business judgment onto the company's long-term operating drivers** — and knowing immediately how a change in the business affects the long-term outcome.

### 1. Keep Research and Operating Assumptions Permanently in Sync
In real research, two tracks constantly drift apart: reading filings and refining your thesis on one side, and maintaining operating assumptions in a model on the other.
- Write down your calls, hunches, open questions, and explicit **falsifiers** (*"what would prove me wrong"*), anchored directly to verbatim SEC / earnings quotes.
- Bind those beliefs to the operating drivers in your model — and even sketch unquantified qualitative risks directly inside the **Causal Mechanism Graph** before you have formulas for them.
- When new evidence contradicts a premise or you revise a belief (`v1 → v2`), the affected assumptions in your valuation model flag automatically.

### 2. Delegate the Heavy Lifting to AI — Without Losing Control or Comprehension
The real risk of letting AI drive an investment research project is **loss of control**: an agent produces sprawling numbers and prose, and you no longer understand where the assumptions came from, how the business was decomposed, or whether you can actually bet capital on it.

![Inspect AI Model Diffs Across Scenarios Before Adopting](docs/assets/sandbox-model-diff.gif)

Research Studio enforces a clear management boundary:
- **AI handles the heavy lifting**: gathering filings, checking data, decomposing business drivers, running stress tests, and proposing structural model updates.
- **You keep comprehension and final authority**: every AI proposal lands in an isolated review round showing the **exact formula diff**, **causal chain**, and **same-data valuation impact across Base, Bear, and Bull cases** (for example, binding Anthropic's `$451.6B` pre-2031 compute commitment floor moves Bull Case by just `-1.1%` and Base Case by `-5.5%`, while cutting Bear Case by **`-62.4%`**, `$32.67 → $12.30/sh`). Adopt item by item, write a rebuttal, or roll back cleanly in one click.

### 3. Compound Your Judgment Over Quarters, Not Ticks
Fundamental research does not require staring at price screens all day — it needs a clean place to accumulate evolving views over time, monitor what threatens core assumptions, and keep every file under your own ownership.
- **Global multi-market coverage**: free-first US (SEC EDGAR, Tiingo, Finnhub, FRED), China A-Share, and Hong Kong data cached locally in Parquet/DuckDB.
- **Built for daily reading & publishing**: full **English / 中文** live toggle, **Warm Limestone** & **Swiss Archival Graphite** Light/Dark palettes, 3× HD chart PNG export, and 100% plain-text Git files on disk.

| Beliefs Ledger & Revision History (Limestone Light) | Models Lab & Causal Drivers (Graphite Dark) |
| :---: | :---: |
| ![Beliefs Ledger & Primary Source Evidence](docs/assets/beliefs-light.png) | ![Models Lab & Causal Drivers in Graphite Dark](docs/assets/models-acp-graphite-dark.png) |

**Two-layer valuation (Model 1 3-Statement Core × Model 2 Human Option Pricing)**: keep filing-grounded operating math separate from explicit regime odds and unseen-market option sliders:

![Human Option Pricing Desk — Regime Odds & Direct Fair-Value Verdict](docs/assets/option-pricing-desk.png)

---

## Try Locally in 60 Seconds (Zero API Keys Required)

The repository bundles a self-contained **Demo Sandbox** with three real workspaces:
- **`anthropic-s1` / `anthropic-ant-zh` (`NASDAQ: ANT`)**: Post-IPO EN/ZH coverage reconciling Anthropic's Form 424B4 (`$33.24B` 9M revenue, `85.7%` Note 8 customer-serving gross margin, `$5.0B` Q3 burst compute, `$232.35B` pro forma cash, and `$900.9B` infrastructure commitments) against its `$83.00` IPO watermark — with belief chains, live scenarios (`$12.30` Bear / `$86.64` Base / `$183.26` Bull), a Human Option Pricing layer (Model 2: `$97.21` option-adjusted fair value vs. the `$111.78` Dec 2 close → Wait), and ready-to-review Sandbox Model Diffs.
- **`pdd-duan-zh` (`NASDAQ: PDD`, ZH)**: Complete 11-year translation of Duan Yongping's 2015–2026 PDD thesis (`344` primary Xueqiu posts, interviews, and H&H SEC `13F-HR` holdings) reconciled against PDD FY2024–2026 Q3 SEC `6-K` filings — featuring a 9-layer physical-business-to-accounting Causal Mechanism Graph (Domestic Marketplace, Duoduo Grocery, Temu Full/Semi-Managed), liquidation-clean net financial assets (`$69.31B` / `$47.01/ADS` strictly below `$70.95B` equity), a continuous 2027E+ tariff stress-test review round (`r01`: `$111.43 → $108.38` Base), and a 10-year "4,000-SKU Online Costco" Human Option Pricing desk (`$85.13` Base vs. `$87.46` Dec 10 close · [Open directly in Live Demo →](https://research-studio-856206696998.us-central1.run.app/?project=pdd-duan-zh&surface=models)).

```bash
# 1. Sync Python 3.12 dependencies (uv installs Python 3.12 automatically)
uv sync

# 2. Build the web workbench (Node 20+ & pnpm)
pnpm --dir apps/studio-web install --frozen-lockfile
pnpm --dir apps/studio-web run build

# 3. Launch the Demo Sandbox
uv run studio serve --demo --host 127.0.0.1 --port 8765
```

Or run via Docker with zero local Python/Node setup:

```bash
docker build -t research-studio . && docker run --rm -p 127.0.0.1:8765:8080 research-studio
```

Open **`http://127.0.0.1:8765/`** in your browser. Click **Reset** in the sidebar footer anytime to restore the pristine sandbox.

---

## For AI Agents & Developers

This section documents the exact protocols, invariants, and interfaces for coding/research agents (**Kiro**, Claude Code, Codex, OpenCode, Gemini CLI) and developers extending Research Studio.

### Agent Protocol Quick Reference

| Surface | Endpoint / Entrypoint | Purpose & Boundary |
| --- | --- | --- |
| **Loopback MCP** | `http://127.0.0.1:8765/mcp` | Stateless MCP server (11 tools). Loopback `Host`/`Origin` enforced. Agents read Focus/assets/models and submit isolated proposals; never overwrite committed ledger/models directly. |
| **Loopback ACP Bridge** | `/api/v1/acp/*` (`kiro-cli acp` / custom ACP) | Spawns a local ACP harness from the Focus Bar, automatically injects the live `/mcp` URL into `session/new.mcpServers`, and streams tool calls & permission prompts. Disabled automatically in hosted mode (`STUDIO_DISABLE_ACP=1`). |
| **Workspace CLI** | `uv run studio <group> <cmd>` | Headless access to `data`, `project`, `focus`, `model`, `thread`, and `handoff` commands over the exact same Python service layer. |
| **Cloud Handoff** | `GET /api/v1/projects/{pid}/handoff-pack` | Exports a self-contained Markdown bundle for web-based Deep Research tools without local disk access. |

**11 MCP Tools**:
`studio_status` · `studio_list_projects` · `studio_get_focus` · `studio_get_project` · `studio_read_asset` · `studio_thread_open` · `studio_thread_save_notes` · `studio_thread_submit_proposal` · `studio_thread_status` · `studio_model_inspect` · `studio_model_diff`

**Standard Agent Workflow**:
1. Call `studio_get_focus(pid)` to read the analyst's pinned `rs://` refs, active margin notes, and directive.
2. Call `studio_read_asset(pid, aid)` and `studio_model_inspect(pid, model_id, ...)` to inspect filings, beliefs, and temporary scenario overrides.
3. Open an isolated exploration round (`studio_thread_open`), save draft analysis (`studio_thread_save_notes`), and submit structured proposals (`studio_thread_submit_proposal` — supports `propose_model_revision`, `challenge_belief`, `attach_evidence_to_belief`, `propose_belief`, `add_source`, `upsert_document`, `upsert_table`, `upsert_chart`, `address_annotation`).

**Register MCP in Kiro (`.kiro/settings/mcp.json`) or any MCP host**:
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

### Architecture & Guarantees

```mermaid
flowchart LR
    H["Human Analyst (Web UI · EN/ZH · Dual Palettes)"] <-->|"SHA-256 ETag + SSE"| API["FastAPI Core + 38-Digit Decimal Compiler"]
    API <-->|"Plain-Text Git Workspace"| WS["base/ · ledger/ · models/ · research/ · threads/"]
    API <-->|"Offline Parquet + DuckDB"| DATA["Multi-Market Data Engine (US · CN · HK)"]
    API -->|"Loopback ACP (auto /mcp injection)"| AGENT["External AI Harness (Kiro · Claude · Codex · OpenCode)"]
    AGENT -->|"Loopback MCP (11 tools) + CLI"| API
    AGENT -.->|"Isolated Proposals Only (threads/)"| WS
```

- **38-digit `Decimal` financial compiler**: Enforces unit, currency, scale, and `measure_kind` isolation (`Q_flow`, `YTD_flow`, `run_rate`, `point_balance`, `commitment`, `USD/share`) so incomparable figures cannot be silently summed.
- **Draft-save vs. evaluation separation**: Saving early hunches or incomplete models never blocks; formula and citation diagnostics report cleanly on run.
- **Three-directory physical isolation**: Source repo (this repo), plain-text Git workspace (`RESEARCH_WORKSPACE_DIR`), and non-Git offline cache (`RESEARCH_CACHE_DIR`).
- **Optimistic locking & atomic undo**: SHA-256 `If-Match` ETags on writes, `403` guards blocking generic writes to `ledger/*` and `threads/*`, and 1-click atomic undo with drift verification.

### Repository Layout & CLI

| Path | Description |
| --- | --- |
| `packages/studio-core` | Workspace protocol, `Decimal` formula/graph/diff/elasticity engine, FastAPI + SSE + MCP/ACP bridges, `studio` CLI |
| `packages/data-engine` | Free-first US/CN/HK connectors, XBRL normalization, partitioned Parquet + DuckDB cache |
| `apps/studio-web` | Bilingual EN/ZH React 19 + TypeScript workbench, SVG/d3 financial charts, Causal DAG, Sandbox Diff UI |
| `examples/` | Bundled `anthropic-s1`, `anthropic-ant-zh`, and `pdd-duan-zh` workspaces plus offline multi-market cache (`US.ANT`, `US.PDD`, etc.) |
| `.kiro/` | Kiro steering rules, validation hooks, MCP sovereignty contract spec, and loopback MCP config |
| `tests/` | 130 pytest backend tests (plus studio-web TypeScript build CI) covering formulas, unit safety, belief chains, atomic undo, MCP contracts, ACP bridge, option desk, and demo sandbox |

```bash
# Run against your own Git research workspace
export RESEARCH_WORKSPACE_DIR=/path/to/your-research-workspace
export RESEARCH_CACHE_DIR=/path/to/your-research-cache
uv run studio serve --host 127.0.0.1 --port 8765

# Validate formulas, unit dimensions, and citations
uv run studio --workspace-dir examples/workspace project check anthropic-s1

# Run model with 1-factor elasticity ranking & waterfall bridge
uv run studio --workspace-dir examples/workspace model run anthropic-s1 operating_cash_valuation --elasticity

# Compute same-data Sandbox Model Diff for a pending proposal
uv run studio --workspace-dir examples/workspace model diff anthropic-s1 operating_cash_valuation --round r01_commitment_wall_stress_test --item it_model_commitment_floor --scenario commitment_overhang
```

### Deploying to Google Cloud Run

A zero-secret multi-stage [`Dockerfile`](Dockerfile) is included (live demo: https://research-studio-856206696998.us-central1.run.app). See [docs/DEPLOY_CLOUD_RUN.md](docs/DEPLOY_CLOUD_RUN.md) for CLI and Cloud Console instructions.

---

Part of [investment-ai-lab](https://github.com/AlphaMao1/investment-ai-lab/blob/main/README.en.md) · More projects at [github.com/AlphaMao1](https://github.com/AlphaMao1) · Released under the [MIT License](LICENSE).
