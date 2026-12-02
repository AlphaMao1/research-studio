# Technology & Engineering Rules

## Stack

- **Backend**: Python 3.12 (`>=3.12,<3.13`), `uv` workspace (`packages/data-engine`, `packages/studio-core`), FastAPI, Pydantic, DuckDB (in-memory) over Parquet. Lint with Ruff (line length 108; rules E, F, W, I, UP, B, SIM, PERF, C4, PIE, RUF).
- **Frontend** (`apps/studio-web`): React 19, TypeScript (`strict`, `noUnusedLocals`), Vite, Tailwind v4, `react-aria-components`, custom SVG charts with `d3-scale`/`d3-shape`, `lightweight-charts` for price canvases. **No ECharts. No PineTS.**
- **Tests**: `pytest` under `tests/`.

## Invariants

1. **Three-directory isolation**
   - Source repo: code, docs, self-contained demo fixtures in `examples/`. Never commit personal holdings, downloaded PDFs, `.duckdb`/`.sqlite` files or live market caches.
   - Research workspace (`RESEARCH_WORKSPACE_DIR`, Git): `project.json`, `base/`, `ledger/`, `models/`, `research/`, `threads/`.
   - Local cache (`RESEARCH_CACHE_DIR`, non-Git): `market/` Parquet shards, `library/<sha256>` filings, `studio-runtime/focus/` and `studio-runtime/undo/`.
2. **Deterministic arithmetic**: all model evaluation, 2D sensitivity, 1-factor elasticity and Sandbox Model Diffs run in Python `Decimal`. Enforce unit, currency, scale and `measure_kind` (`Q_flow`, `YTD_flow`, `H1_flow`, `FY_flow`, `point_balance`, `run_rate`, `ratio`). Never sum incompatible kinds. Never use float for financial sums.
3. **Draft save vs. evaluation**: saving drafts, partial beliefs and `kind: "qualitative"` causal nodes must never block on incomplete formulas or low-conviction assumptions. Numerical problems surface as cell/node-level `diagnostics` during `run`.
4. **Optimistic locking**: asset writes use `If-Match` ETag (SHA-256 of file bytes); conflicts return `412` with current content. Project writes are serialized by the `.studio.lock` sidecar and use atomic replace.
5. **Agent boundary**: MCP is stateless and loopback-only. Agents write only under `threads/<round_id>/`.

## Frontend rules (from `DESIGN.md`)

- Light surfaces: Limestone (`#e9e5dd` frame, `#f6f4ef` stage, `#fffefc` cards) with Oxford Petrol accent (`#116676`). Dark surfaces: Obsidian (`#06080b` frame, `#0b0e14` stage, `#11161f` cards) with Teal accent (`#2dd4bf`). Use tokens from `src/index.css`, not ad-hoc colors.
- Ochre/amber marks assumptions and forecasts; emerald positive; rose contested/downside.
- One left navigation rail; sub-surfaces use horizontal segmented controls. Never two vertical sidebars.
- Bundled variable fonts only (Inter, Newsreader, JetBrains Mono with tabular lining numerals). No external font requests.
- Every user-facing string goes through `src/lib/i18n.tsx` with **EN and ZH parity**.
- No storage or protocol jargon (`Parquet`, `DuckDB`, `ETag`, `run_id`) in UI badges, no raw `snake_case` slugs in navigation, no raw formula expressions in KPI cards.

## Local commands

```bash
uv run ruff check .
uv run pytest -q
pnpm --dir apps/studio-web run build
uv run studio --workspace-dir examples/workspace --cache-dir examples/cache project check anthropic-s1
uv run studio serve --demo --host 127.0.0.1 --port 8765
```

Run Ruff and pytest after Python changes, the frontend build after TypeScript changes, and the project check after changing demo workspace fixtures.
