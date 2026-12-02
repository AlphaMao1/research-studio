# Product: Research Studio

Research Studio is a local-first, Git-native workbench for fundamental investment research. It has **no built-in LLM API and no embedded chatbox**. This is a deliberate product decision, not a missing feature.

## Thesis

Human beliefs, revision chains, primary-source anchors and operating models live as plain-text files in a Git repository the analyst owns. An AI inside the editor can silently overwrite a thesis or mix incompatible measures (run-rate ARR vs. quarterly GAAP revenue). Research Studio keeps the human as the sole author of record and treats AI agents as external, sandboxed collaborators.

## Human Cognitive Sovereignty

- External agents (Kiro, Claude Code, Codex, any MCP client) connect only through the stateless loopback MCP endpoint `http://127.0.0.1:8765/mcp` or the `studio` CLI.
- Agents write only to isolated `threads/<round_id>/` rounds: Markdown notes and one atomic proposal per round.
- Agents never mutate `ledger/` (human beliefs) or committed `models/` directly. A human reviews a Sandbox Model Diff and explicitly accepts, rebuts or undoes (atomic undo with drift protection).
- Generic asset endpoints (`PUT/DELETE /assets/*`) return `403` for `ledger/*` and `threads/*`.

## MCP tools (exactly 11, defined in `packages/studio-core/src/studio_core/api/mcp.py`)

| Tool | Purpose |
|---|---|
| `studio_status` | Check that the local MCP service is available. |
| `studio_list_projects` | List projects and their IDs or slugs. |
| `studio_get_focus` | Read human focus, active annotations, judgments and the source index. Call this first. |
| `studio_get_project` | Read the project manifest and asset tree. |
| `studio_read_asset` | Read an asset and its exact ETag by project-relative asset ID. |
| `studio_thread_open` | Open an exploration round and record its relationship to existing work. |
| `studio_thread_save_notes` | Save Markdown draft notes using the exact ETag (or null to create). |
| `studio_thread_submit_proposal` | Submit atomic suggestions for human review using the proposal ETag. |
| `studio_thread_status` | Read the round, draft ETags, proposal and human decisions. |
| `studio_model_inspect` | Run a model with temporary overrides; read causal graph, belief alerts, optional range impact (read-only). |
| `studio_model_diff` | Preview an inline or pending model revision against the same captured data (read-only). |

Do not add, rename or remove tools without updating this table, `mcp.py` and the tests.

## Core capabilities

- **Belief ledger** (`ledger/`): `my_call`, `hunch`, `open_question`, with falsifiers and immutable `supersedes` chains. Contested beliefs raise alerts on linked assumptions and causal nodes.
- **Deterministic operating models** (`models/`): multi-period, actuals/forecast dispatch, qualitative causal skeletons, 2D sensitivity, elasticity sweeps, pinned snapshots.
- **Multi-market data engine**: US, CN A-share, HK. Explicit `fetch` (network) vs. `query` (offline).
- **Bilingual UI**: English and Chinese, switchable live.

## Demo

`anthropic-s1` (flagship) and `sh688008-montage` ship under `examples/workspace` with an offline cache in `examples/cache`. No API keys needed.
