export interface AssetSummary {
  aid: string;
  kind: 'project' | 'source' | 'table' | 'document' | 'chart' | 'model' | 'scenario' | 'snapshot' | string;
  etag?: string | null;
  title?: string | null;
}

export interface Diagnostic {
  code: string;
  reason?: string | null;
  aid?: string | null;
  node_id?: string | null;
  period_id?: string | null;
  line?: number;
  ref?: string;
  detail?: string;
  [key: string]: unknown;
}

export interface ProjectMeta {
  schema_version?: string;
  project_id: string;
  slug: string;
  title: string;
  summary?: string;
  primary_entities?: Array<string | Record<string, unknown>>;
  tags?: string[];
  stance?:
    | string
    | {
        direction?: string;
        conviction?: string;
        thesis?: string;
        falsifier?: string;
        updated_at?: string;
        [key: string]: unknown;
      }
    | null;
  created_at?: string;
  updated_at?: string;
}

export interface ProjectShow {
  project: ProjectMeta;
  assets: {
    project: AssetSummary[];
    base: AssetSummary[];
    research: AssetSummary[];
    models: AssetSummary[];
  };
  diagnostics: Diagnostic[];
}

export interface AssetEnvelope<T = unknown> {
  aid: string;
  kind: string;
  etag: string;
  content: T;
}

export interface ColumnDefinition {
  col_id: string;
  label?: string;
  dtype?: string;
  measure_kind?: string;
  currency?: string | null;
  unit?: string | null;
  scale?: number;
  description?: string;
}

export interface TableMetadata {
  table_id?: string;
  title?: string;
  subtitle?: string;
  source_note?: string;
  columns?: ColumnDefinition[];
  source_refs?: Array<string | Record<string, unknown>>;
  row_dimensions?: Record<string, string>;
  row_dimension_columns?: string[];
  data_version?: string | null;
  coverage?: { from?: string | null; through?: string | null };
  missing?: string[];
  [key: string]: unknown;
}

export interface TableRowsResponse {
  aid: string;
  etag: string;
  metadata: TableMetadata;
  columns: string[];
  rows: Array<Record<string, string | number | boolean | null>>;
  total: number;
  offset: number;
  limit: number;
}

export interface SourceAnchor {
  anchor_id: string;
  label?: string;
  quote?: string;
  pdf_page?: number | { pdf?: number; printed?: number };
  time_range_ms?: [number, number];
  note?: string;
}

export interface SourceContent {
  source_id: string;
  title: string;
  type?: 'filing' | 'transcript' | 'report' | 'interview' | 'web' | string;
  url?: string | null;
  library_sha256?: string | null;
  library_path?: string | null;
  published_at?: string | null;
  anchors?: SourceAnchor[];
}

export interface ChartSeriesSpec {
  key: string;
  label?: string;
  kind?: 'bar' | 'line';
  unit?: string;
  scale?: number;
}

export interface ChartSpec {
  chart_id?: string;
  title: string;
  subtitle?: string;
  takeaway?: string;
  chart_type: 'bar' | 'stacked_bar' | 'line' | 'waterfall' | 'sensitivity_heatmap' | string;
  table_ref?: string;
  x_key?: string;
  series?: ChartSeriesSpec[];
  actual_through?: string;
  unit?: string;
  currency?: string;
  scale?: number;
  source_note?: string;
  reference_lines?: Array<{ value: number; label: string }>;
  data?: Array<Record<string, string | number | null>>;
}

export interface AssumptionSpec {
  id: string;
  label: string;
  default_value: number;
  unit?: string | null;
  currency?: string | null;
  scale?: number;
  stance_kind?: 'fact_bound' | 'working_assumption' | 'judgment' | string;
  rationale?: string;
  falsifier?: string;
  range_hint?: { min: number; max: number; step?: number };
  source_refs?: string[];
}

export interface ModelOutput {
  label: string;
  kind: 'scalar' | 'series';
  unit?: string | null;
  currency?: string | null;
  scale: number;
  chart_role?: string | null;
  value: number | Record<string, number | null> | null;
}

export interface WaterfallStep {
  term: string;
  label?: string;
  from: number;
  to: number;
  change: number;
}

export interface WaterfallBridge {
  kind: 'sum' | 'product';
  periods: Array<{
    period_id: string | null;
    start: number | null;
    end: number | null;
    steps: WaterfallStep[];
  }>;
}

export interface SensitivityResult {
  x: { assumption_id: string; values: number[] };
  y: { assumption_id: string; values: number[] };
  node_id: string;
  period_id: string | null;
  matrix: Array<Array<number | null>>;
}

export interface ModelRunResult {
  run_id: string;
  project_id: string;
  model_id: string;
  scenario_id: string;
  narrative: {
    title?: string;
    summary?: string;
    conditions?: string[];
    falsifiers?: string[];
    [key: string]: unknown;
  };
  timestamp: string;
  calendar: {
    period_ids?: string[];
    actual_through?: string;
  };
  input_hashes: Record<string, string>;
  data_versions: Record<string, string>;
  assumptions: Record<string, number | null>;
  assumption_specs: Record<string, AssumptionSpec>;
  overrides: Record<string, number>;
  scenario_overrides: Record<string, number>;
  formulas: Record<string, { id: string; label?: string; expression: string; unit?: string; currency?: string; scale?: number; kind?: string; chart_role?: string }>;
  views: Array<Record<string, unknown>>;
  outputs: Record<string, ModelOutput>;
  diagnostics: Diagnostic[];
  sensitivity?: SensitivityResult | null;
  waterfall?: Record<string, WaterfallBridge>;
}

export interface ModelCompareResult {
  scenarios: Array<ModelRunResult & { label: string }>;
  assumption_differences: Array<{
    id: string;
    label?: string;
    unit?: string;
    currency?: string;
    scale?: number;
    stance_kind?: string;
    values: Array<number | null>;
    delta_from_first: Array<number | null>;
  }>;
  output_differences: Record<
    string,
    | { values: Array<number | null>; delta_from_first: Array<number | null> }
    | Record<string, { values: Array<number | null>; delta_from_first: Array<number | null> }>
  >;
  narrative_comparison: Array<Record<string, unknown>>;
  diagnostics: Diagnostic[];
}

export interface ResolvedViewItem {
  kind: 'table' | 'chart' | 'model-view';
  line: number;
  ref?: string;
  attributes?: Record<string, string>;
  data?: Record<string, unknown>;
}

export interface ResolvedCitation {
  source_id: string;
  anchor_id: string;
  line: number;
  source?: AssetEnvelope<SourceContent>;
  anchor?: SourceAnchor;
}

export interface ResolveMarkdownResult {
  views: ResolvedViewItem[];
  citations: ResolvedCitation[];
  diagnostics: Diagnostic[];
}

export interface InstrumentInfo {
  instrument_id: string;
  issuer_id: string;
  market: 'CN' | 'US' | 'HK';
  exchange: string;
  trading_currency: string;
  name?: string | null;
  names?: string[];
}
