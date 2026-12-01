# Research Studio — Visual & Component Design System

## 1. Visual Philosophy & Surface Hierarchy

- **Institutional Editorial Calm + Tactile Precision**:
  - **Light Mode (Warm Architectural Limestone & Editorial Ivory)**:
    - App Frame / Rail (`--bg-app-frame`, `--bg-sidebar`): `#e9e5dd`
    - Stage Ground (`--bg-stage`, `--bg-canvas`): `#f6f4ef`
    - Elevated Card Surfaces (`--bg-surface`): `#fffefc` with crisp hairline borders (`--border-card: rgb(20 20 18 / 0.095)`) and warm multi-layered shadow (`--shadow-studio-card`).
  - **Dark Mode (Obsidian Terminal)**:
    - App Frame / Rail: `#06080b`
    - Stage Ground: `#0b0e14`
    - Card Surfaces: `#11161f` with subtle top-edge specular inset (`inset 0 1px 0 0 rgb(255 255 255 / 0.06)`).
- **Single Floating Navigation Rail**:
  - One left navigation rail (`w-[252px]`) grouping project switching, primary research surfaces (`Beliefs`, `Models`, `Memos`, `Review`, `Dossier`, `Markets`), live `EN | 中` locale toggle, theme toggle, and Demo Sandbox reset.
  - Sub-surfaces use clean horizontal segmented controls at the top of the stage — never stack two vertical sidebars side-by-side.
- **Progressive Disclosure**:
  - Assumption cards stay compact (`label` + `NumberInputField` + `Slider` + `belief_alerts` pill); detailed rationale, falsifiers, and provenance anchors live inside accessible tooltips and click-to-inspect drawers instead of cluttering every card.

## 2. Color & Typography Tokens (`apps/studio-web/src/index.css`)

- **Bundled Variable Typography (Zero External Font Requests)**:
  - UI Sans (`--font-inter`): `'Inter Variable'` + `'PingFang SC'` / `'Microsoft YaHei UI'` (`cv02`, `cv03`, `cv04`, `cv11`).
  - Editorial Thesis Headings (`--font-editorial`): `'Newsreader Variable'` + `'Songti SC'` / `'Source Han Serif SC'`.
  - Financial & Code Mono (`--font-mono-source`): `'JetBrains Mono Variable'` with `font-variant-numeric: tabular-nums lining-nums` across all tickers, dates, formulas, and financial numerals.
- **Semantic & Data Palette**:
  - **Primary Accent / Historical Actuals (`--accent`, `--chart-series-1`)**: Sovereign Oxford Petrol (`#116676` light) / Luminous Teal (`#2dd4bf` dark).
  - **Working Assumptions & Forecast Periods (`--assumption`, `--chart-series-3`)**: Burnished Ochre (`#b45309` / `#c26a1b` light) / Warm Amber (`#f59e0b` / `#fbbf24` dark).
  - **Positive / Constructive (`--positive`, `--chart-series-2`)**: Emerald (`#059669` light / `#34d399` dark).
  - **Contested / Downside / Rebuttal (`--negative`)**: Rose (`#e11d48` light / `#fb7185` dark).

## 3. Component Registry (`apps/studio-web/src/`)

- **Core UI & Application Primitives (`src/components/ui/*`, `src/components/application/*`)**:
  - Tactile `Button`, measured sliding-pill `SegmentedControl`, React Aria `NumberInputField`, `StudioDialog`, `DataTableView`, `ThemeToggle` (View Transition circular reveal), and `DirectionProvider`.
- **Financial Visualization Suite (`src/components/charts/*`)**:
  - `ChartCard`: Hairline-framed card container with lazy-loaded 3× Retina PNG export (`html-to-image`).
  - `SparklineCard`: KPI stat card with smooth D3 monotone area sparkline.
  - `DonutChart`: Compound ring chart (`<DonutChart.Center />`, `<DonutChart.Labels />`, `<DonutChart.Legend />`).
  - `SeriesBarLineChart`: Rounded column tracks, solid actuals vs. ochre-accented forecast bars, reference lines, and `motion` spring transitions.
  - `WaterfallBridgeChart` & `SensitivityMatrixView`: Variance/additive bridges and 2D sensitivity heatmaps (`d3-scale`).
  - `MarketPriceCanvas`: Theme-synchronized `lightweight-charts` v5 financial OHLCV price canvas (lazy-loaded on `MarketDataDesk`).
- **Causal & Sandbox Modeling Suite (`src/components/model/*`)**:
  - `CausalMechanismGraph`: Auto-layered topological DAG rendering quantitative drivers, dashed `qualitative` skeleton mechanisms, lagged edges, and live `belief_alerts`.
  - `ElasticityTornadoCard`: 1-factor `Decimal` range impact tornado highlighting Fragile High-Impact Assumptions.
  - `ModelDiffPanel` & `ModelNodeEditors`: Side-by-side structural, scenario, and numerical Sandbox Model Diff inspector plus optimistic-locked inline assumption/skeleton editors.

## 4. UI Copy Sanity Rules

- Zero internal storage/protocol jargon (`Parquet`, `DuckDB`, `ETag`, `run_id`) in end-user badges, zero raw `snake_case` slugs in navigation chrome, and zero raw formula expressions inside KPI summary cards.
- Every user-facing string supports instant bilingual switching (`EN` / `中`) via `src/lib/i18n.tsx`.
