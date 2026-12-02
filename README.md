# Research Studio

**Interactive causal valuation models wired directly to your investment thesis, primary filings, and AI agents.**

[**Try the Live Demo →**](https://research-studio-856206696998.us-central1.run.app) *(No signup · Preloaded with post-IPO Anthropic `NASDAQ: ANT`)* · **English** | [简体中文](README.zh-CN.md)

![Research Studio — Interactive Valuation Model, Causal Mechanism Graph, Waterfall Bridge & 2D Sensitivity](docs/assets/hero-model-lab.gif)

---

## What Makes Research Studio Different

Most AI finance tools give you a 2,000-word chat report that mixes up numbers, forgets why you disagreed last quarter, and leaves you rebuilding everything in Excel. **Research Studio** puts the **living operating model and your own reasoning** at the center:

### 1. Live Causal Valuation Models — Wired Straight to Your Thesis & Filings
Drag any operating driver and watch **per-share intrinsic value**, the **Causal Mechanism Graph**, **elasticity rankings**, **profit waterfall bridges**, and **2D sensitivity heatmaps** update live.
- **Qualitative risks live inside the same graph**: map unquantified competitive constraints or commitment walls as dashed causal nodes before you even write formulas for them.
- **Automatic premise alerts**: every driver binds back to your thesis and verbatim filing quotes — the moment new evidence contradicts a belief, the affected assumption lights up in your model.

### 2. Review AI Model Changes Like a Code Diff — Before Anything Changes
![Same-Data Sandbox Model Diff — Base -1.5% vs Bear -33.2%](docs/assets/sandbox-model-diff.gif)

When you ask an AI agent to stress-test a risk or refactor a formula, it never overwrites your committed model or notes. It submits an isolated proposal round where you can inspect:
- **Exact formula & structural diffs** (added assumptions, modified edges, rewritten expressions);
- **Same-data valuation impact across scenarios** — e.g., binding Anthropic's `$451.6B` pre-2031 compute commitment floor barely moves Base Case (`-1.5%`), while cutting Bear Case intrinsic value by **`-33.2%` (`$15.50 → $10.35/sh`)**;
- **Selective adoption + 1-click Undo**: accept, rebut, or reject item by item, and roll back any batch cleanly.

### 3. A Living Record of What You Believed — And Why You Changed Your Mind
| Beliefs Ledger & Revision History (Limestone Light) | Models Lab + Live Agent Console (Graphite Dark) |
| :---: | :---: |
| ![Beliefs Ledger & Primary Source Evidence](docs/assets/beliefs-light.png) | ![Models Lab & Agent Console in Graphite Dark](docs/assets/models-acp-graphite-dark.png) |

- **Immutable belief chains (`v1 → v2`)**: record calls, hunches, open questions, and explicit falsifiers (*"what would prove me wrong"*), anchored to exact excerpts from SEC filings or earnings calls.
- **Real global coverage out of the box**: free-first market data across **US** (SEC EDGAR, Tiingo, Finnhub, FRED), **China A-Shares**, and **Hong Kong**, stored offline in Parquet/DuckDB.
- **Built for daily reading and publishing**: full **English / 中文** live toggle, **Warm Limestone** & **Swiss Archival Graphite** Light/Dark palettes, 3× HD chart PNG export, and 100% plain-text Git files you own on disk.

---

## Run Locally in 60 Seconds (Zero API Keys Required)

The repository bundles a self-contained **Demo Sandbox** featuring:
- **`anthropic-s1` (`NASDAQ: ANT`)**: Post-IPO valuation case study reconciling Anthropic's Form 424B4 (`$33.24B` 9M revenue, `85.7%` Note 8 customer-serving gross margin, `$5.0B` Q3 burst compute, `$232.35B` pro forma cash, and `$900.9B` infrastructure commitments) against its `$83.00` IPO watermark — complete with belief revision chains, live scenarios (`$15.50` Bear / `$94.43` Base / `$161.32` Bull), and ready-to-review Sandbox Model Diffs.
- **`sh688008-montage` (`688008.SH`)**: China A-share Montage Technology DDR5 & PCIe Retimer operating model.

```bash
# 1. Install Python dependencies (Python 3.12+ & uv)
uv sync

# 2. Build the web workbench (Node 20+ & pnpm)
pnpm --dir apps/studio-web install --frozen-lockfile
pnpm --dir apps/studio-web run build

# 3. Launch the Demo Sandbox
uv run studio serve --demo --host 127.0.0.1 --port 8765
```

Open **`http://127.0.0.1:8765/`** in your browser. Drag drivers, preview Sandbox Model Diffs, switch palettes/languages, and click **Reset** in the sidebar footer anytime to restore the pristine sandbox.

---

## Under the Hood: Architecture & AI Agent Integration

> **Why no built-in LLM API or chatbox?** Financial arithmetic, unit consistency, and your thesis history should be deterministic and auditable — while research reasoning belongs to whichever best-in-class coding/research harness you already run (**Kiro**, Claude Code, Codex, OpenCode, or cloud Deep Research).

```mermaid
flowchart LR
    H["Human Analyst (Web UI · EN/ZH · Dual Palettes)"] <-->|"ETag Optimistic Locking + SSE"| API["FastAPI Core + 38-Digit Decimal Engine"]
    API <-->|"Plain-Text Git Files (JSON / CSV / MD)"| WS["Research Workspace (Beliefs · Models · Memos · Threads)"]
    API <-->|"Offline Parquet + DuckDB"| DATA["Multi-Market Data Engine (US · CN A-Share · HK)"]
    API -->|"Loopback ACP (kiro-cli acp + auto /mcp injection)"| AGENT["External AI Harness (Kiro · Claude · Codex · OpenCode)"]
    AGENT -->|"Stateless Loopback MCP (/mcp, 11 tools) + CLI"| API
    AGENT -.->|"Sandboxed Proposals Only (Never Direct Overwrite)"| WS
```

### Connecting Your AI Agents (Local ACP, MCP, or Cloud Handoff)

Start Research Studio against your own Git research workspace:

```bash
export RESEARCH_WORKSPACE_DIR=/path/to/your-research-workspace
export RESEARCH_CACHE_DIR=/path/to/your-research-cache
uv run studio serve --host 127.0.0.1 --port 8765
```

Three ways to collaborate with external agents from the bottom **Focus Bar**:
1. **Direct Local ACP (`kiro-cli acp` / Claude / Codex / OpenCode / Gemini)**: Pin any belief, margin note, or assumption to Focus and open the **ACP Console**. Studio spawns your local harness over loopback ACP, automatically injects its live `http://127.0.0.1:<port>/mcp` endpoint and Focus context, and streams tool calls & reasoning directly inside the drawer.
2. **Standard Loopback MCP (`.kiro/settings/mcp.json` or any MCP client)**:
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
   Exposes 11 stateless loopback-only tools (`studio_get_focus`, `studio_read_asset`, `studio_model_inspect`, `studio_model_diff`, `studio_thread_open`, `studio_thread_save_notes`, `studio_thread_submit_proposal`, etc.).
3. **Zero-Setup Cloud Handoff**: Click **Handoff Pack** to export a self-contained Markdown bundle for web-based Deep Research tools.

### Key Engineering Guarantees
- **38-digit `Decimal` financial compiler**: Enforces unit, currency, scale, and `measure_kind` isolation (`Q_flow`, `YTD_flow`, `run_rate`, `point_balance`, `commitment`, `USD/share`) so run-rate ARR can never be summed with quarterly GAAP revenue.
- **Draft-save vs. evaluation separation**: Saving early hunches or incomplete models never blocks; formula and citation diagnostics surface cleanly at run time.
- **Optimistic locking & security boundaries**: SHA-256 ETag checks on writes, 1-click atomic undo with drift detection, loopback-only `/mcp` and `/api/v1/acp`, and automatic hosted-demo guards (`STUDIO_DEMO_MODE=1`, `STUDIO_DISABLE_ACP=1`, `403` on outbound fetches).

---

## Deploying to Google Cloud Run

A zero-secret multi-stage [`Dockerfile`](Dockerfile) is included (live demo: https://research-studio-856206696998.us-central1.run.app):

```bash
gcloud run deploy research-studio \
  --source . \
  --region us-central1 \
  --allow-unauthenticated \
  --memory 1Gi \
  --max-instances 3 \
  --set-env-vars STUDIO_DEMO_MODE=1
```

See [docs/DEPLOY_CLOUD_RUN.md](docs/DEPLOY_CLOUD_RUN.md) for zero-CLI Google Cloud Console setup.

---

## Repository Layout & CLI

| Path | Description |
| --- | --- |
| `packages/studio-core` | Plain-text Git workspace protocol, 38-digit `Decimal` formula/graph/diff/elasticity engine, FastAPI + SSE + loopback MCP & ACP bridges, `studio` CLI |
| `packages/data-engine` | Free-first US/CN/HK market & filings connectors, XBRL normalization, partitioned Parquet + DuckDB offline cache |
| `apps/studio-web` | Bilingual EN/ZH React 19 + TypeScript workbench, SVG/d3 financial charts, Causal DAG, Sandbox Diff UI, Limestone & Graphite palettes |
| `examples/` | Bundled `anthropic-s1` & `sh688008-montage` workspaces plus offline multi-market cache |
| `.kiro/` | Project steering rules, validation hooks, MCP sovereignty contract spec, and loopback MCP config |
| `tests/` | 130 pytest cases covering formulas, unit safety, belief revision chains, atomic review/undo, MCP contracts, ACP bridge, and demo sandbox |

```bash
# Validate formulas, unit dimensions, and filing citations
uv run studio --workspace-dir examples/workspace project check anthropic-s1

# Run model with 1-factor elasticity ranking & waterfall bridge
uv run studio --workspace-dir examples/workspace model run anthropic-s1 operating_cash_valuation --elasticity

# Preview Sandbox Model Diff for a pending proposal
uv run studio --workspace-dir examples/workspace model diff anthropic-s1 operating_cash_valuation --round r01_commitment_wall_stress_test --item it_model_commitment_floor --scenario commitment_overhang
```

## License

Released under the [MIT License](LICENSE).
