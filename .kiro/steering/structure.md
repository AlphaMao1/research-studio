# Repository Structure

```text
research-studio/
├── packages/
│   ├── data-engine/          # Multi-market data: catalog, query (offline), fetch (network), PIT facts, bars
│   └── studio-core/
│       └── src/studio_core/  # Workspace, ledger, formulas, modeling, model_diff, model_elasticity,
│           ├── api/          #   model_graph, threads, focus, views, events, cli
│           └── ...           # api/mcp.py = loopback MCP server (11 tools)
├── apps/studio-web/          # React 19 SPA (src/components/{ui,application,charts,model}, src/lib/i18n.tsx)
├── tests/                    # pytest suites (stage A/B interfaces, modeling, threads, demo sandbox)
├── examples/
│   ├── workspace/            # Demo research workspace (projects/anthropic-s1, sh688008-montage)
│   └── cache/                # Offline demo market cache
├── docs/ARCHITECTURE.md      # Frozen architecture and protocol contract
├── DESIGN.md                 # Frontend design system
├── AGENTS.md                 # Repository invariants and agent guide
└── handoff.current.md        # Current architecture status
```

## Research workspace layout (`RESEARCH_WORKSPACE_DIR/projects/<slug>/`)

```text
project.json
base/{sources,tables}/        # one file per source or table, stable IDs
ledger/                       # human beliefs. Human-owned. Agents never write here
models/<model_id>/            # model.json, scenarios/, snapshots/
research/                     # Markdown memos, tables, charts
threads/<round_id>/           # agent notes and proposals. The only agent-writable area
```

## Cache layout (`RESEARCH_CACHE_DIR`, not in Git)

```text
market/                       # Parquet shards and manifests
library/<sha256[:2]>/<sha256>.<ext>   # content-addressed filings
studio-runtime/{focus,undo}/  # mutable runtime state
```

## Conventions

- One file per object with a stable ID. Do not introduce monolithic index files, which cause Git conflicts.
- Keep the demo fixtures in `examples/` self-contained. Do not add real holdings or downloaded filings.
- Backend logic belongs in `packages/`. The web app and CLI share the same service layer.
- When adding a user-facing string, add both EN and ZH entries in `apps/studio-web/src/lib/i18n.tsx`.
- Tests go in `tests/` and use the existing `test_*.py` naming.
