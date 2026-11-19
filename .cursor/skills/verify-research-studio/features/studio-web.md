# Studio Web UI

## Build check

From the repository root:

~~~powershell
pnpm --dir apps/studio-web run build
~~~

Confirm `tsc -b && vite build` exits 0 and emits `apps/studio-web/dist/index.html` plus split vendor assets.

## Live studio serve + browser check

Start `studio serve --port 8765` against the target workspace and cache:

1. Open `http://127.0.0.1:8765/` and verify the SPA renders with zero console or page errors.
2. Switch across all three peer project surfaces (`独立研究主稿`, `经营假设与推演`, `工作资料底稿`):
   - **独立研究主稿**: Inline `::chart`, `::table`, and pinned `::model-view{ref="snap:..."}` render natively inside Markdown; clicking an `[@source:...]` pill opens the right-hand `SourceInspectorDrawer` with verbatim anchor quotes.
   - **经营假设与推演**: Adjusting a native `<input type="range">` assumption updates KPI cards, SVG `Actual` (solid) vs `Estimate` (45° diagonal hatch) bars, waterfall bridge, and 2D sensitivity heatmap in real time; toggling `多情景并排对照` displays scenario diffs.
   - **工作资料底稿**: Sortable `DataTableView` toggles `aria-sort` cleanly and displays accounting basis metadata (`measure_kind`, `currency`, `scale`).
3. Switch to `多市场数据底座` (`?view=market-desk`) and verify cached price canvas + financial facts render cleanly.
4. Toggle `纸感浅色` / `石墨深色` / `跟随系统` in the bottom-left `ThemeSwitch` and verify `<meta name="color-scheme">` and OKLCH tokens update cleanly.
