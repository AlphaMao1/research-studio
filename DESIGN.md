# Research Studio — Visual & Component Design System

## 1. Visual Philosophy & Surface Hierarchy (BoardUI + Linear Crispness)

- **Zero Box-itis & Borderless Surface Nesting**:
  - **Page Ground (`bg-background-full`)**: Pure crisp `#FFFFFF` in Light Mode and `#121212` in Dark Mode. Never wash the entire viewport in dull yellow-gray.
  - **Soft Outer Shells (`bg-background-secondary-default rounded-3xl p-2`)**: Cool-neutral `#F5F6F8` (`dark:#171717`) borderless outer trays that frame floating content without `1px` wireframes everywhere.
  - **Crisp Inner Canvases (`bg-background-inner-default rounded-2xl shadow-card`)**: Pure `#FFFFFF` (`dark:neutral-800/60`) inner cards for charts, tables, assumption controls, and stat-card footers.
- **Single Floating Navigation Rail**:
  - One floating rounded left rail (`w-[260px] rounded-3xl bg-background-secondary-default`).
  - Sub-surfaces (`研究` / `资料`) use clean horizontal pill switchers at the top of the stage — never stack two vertical sidebars side-by-side.
- **Progressive Disclosure**:
  - Assumption cards stay compact (`label` + `NumberInputField` + `Slider`); detailed rationale and falsifiers live inside accessible `TooltipTrigger` + click-to-pin disclosure instead of cluttering every card.

## 2. Color & Typography Tokens

- **Typography**: `Inter` + `'PingFang SC'` / `'Microsoft YaHei UI'` across UI and editorial Markdown; `JetBrains Mono` for tickers, dates, and formulas; `font-variant-numeric: tabular-nums lining-nums` on every financial numeral.
- **Data Palette**:
  - Primary Actuals / Focus: Electric Blue (`#2563EB` light / `#3B82F6` dark)
  - Secondary / Positive: Emerald (`#10B981` light / `#34D399` dark)
  - Tertiary / Judgment: Violet (`#8B5CF6` light / `#A78BFA` dark)
  - Negative / Drawdown: Rose (`#F43F5E` light / `#FB7185` dark)
- **KPI Numerals**: Always pure ink black (`text-text-primary`) on neutral card surfaces; positive/negative direction is carried by compact status pills (`bg-status-lime-background` / `bg-status-rose-background`) in the floating inner footer band.

## 3. Component Registry (`apps/studio-web/src/`)

- **BoardUI Official Primitives (`src/components/base/*`, `src/components/application/*`)**:
  - 5-tier tactile `Button`, measured sliding-pill `SegmentedControl`, React Aria `Slider`, `Tooltip`, `ThemeToggle` (820ms Gaussian-circle View Transition), and `DirectionProvider`.
- **Financial Visualization Suite (`src/components/charts/*`)**:
  - `ChartCard`: BoardUI nested `rounded-3xl -> rounded-2xl` container with 3x Retina PNG export (`html-to-image`).
  - `SparklineCard`: BoardUI `FooterStatCard` layout + smooth D3 monotone area sparkline.
  - `DonutChart`: Dynatrace Strato compound API (`<DonutChart.Center />`, `<DonutChart.Labels />`, `<DonutChart.Legend />`), `0.72` thin inner-radius ring, `2px` crisp slice gaps, and external `%` callouts.
  - `SeriesBarLineChart`: Soft rounded column background tracks, vertical gradient actual bars, translucent + top-cap forecast bars (zero dated 45° hatch stripes), and `motion` spring transitions.
  - `WaterfallBridgeChart` & `SensitivityMatrixView`: Spring-animated variance/additive bridges and rounded-tile 2D sensitivity heatmaps.
  - `MarketPriceCanvas`: Theme-synchronized `lightweight-charts` v5 financial price canvas.

## 4. UI Copy Sanity Rules

- Zero internal engineering jargon (`Parquet`, `DuckDB`, `ETag`, `run_id`), zero raw `snake_case` slugs in navigation, and zero raw formula expressions inside KPI cards.
