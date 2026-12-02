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
    ledger?: AssetSummary[];
    threads?: AssetSummary[];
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
  mechanism?: string;
  belief_refs?: string[];
  range_hint?: { min: number; max: number; step?: number };
  source_refs?: Array<string | Record<string, unknown>>;
}

export interface ModelOutput {
  label: string;
  kind: 'scalar' | 'series' | 'qualitative';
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
  kind: 'sum' | 'product' | 'mixed';
  periods: Array<{
    period_id: string | null;
    kind?: 'sum' | 'product' | null;
    start: number | null;
    end: number | null;
    steps: WaterfallStep[];
    reason?: string;
  }>;
}

export interface SensitivityResult {
  x: { assumption_id: string; values: number[] };
  y: { assumption_id: string; values: number[] };
  node_id: string;
  period_id: string | null;
  matrix: Array<Array<number | null>>;
}

export interface ModelFormulaNode {
  id: string;
  label?: string;
  expression?: string;
  actuals?: string;
  forecast?: string;
  period_expressions?: Record<string, string>;
  unit?: string;
  currency?: string;
  scale?: number;
  kind?: 'scalar' | 'series' | 'qualitative' | string;
  chart_role?: string;
  mechanism?: string;
  open_question?: string;
  depends_on?: string[];
  affects?: string[];
  belief_refs?: string[];
  source_refs?: Array<string | Record<string, unknown>>;
}

export interface ModelGraphNode {
  id: string;
  label: string;
  category: 'input' | 'assumption' | 'qualitative' | 'driver' | 'output';
  kind: string;
  layer: number;
  hidden: boolean;
  chart_role?: string | null;
  stance_kind?: string | null;
  mechanism?: string | null;
  belief_refs: string[];
  source_refs: Array<string | Record<string, unknown>>;
  open_question?: string | null;
  formula_summary?: string | null;
  self_lagged: boolean;
  has_error: boolean;
}

export interface ModelGraphEdge {
  source: string;
  target: string;
  kind: 'direct' | 'lagged' | 'qualitative';
  periods?: string[] | null;
  numeric_cycle?: boolean;
  cross_period_reversal?: boolean;
  qualitative_cycle?: boolean;
}

export interface ModelGraph {
  nodes: ModelGraphNode[];
  edges: ModelGraphEdge[];
  layers: string[][];
}

export interface BeliefAlert {
  belief_id: string;
  target_kind: 'assumption' | 'node';
  target_id: string;
  target_uri: string;
  belief_uri: string;
  code:
    | 'belief_superseded'
    | 'belief_contested'
    | 'belief_corrupted'
    | 'belief_missing'
    | 'belief_unverified';
  severity: 'high' | 'warning' | 'info';
  summary: string;
  kind?: BeliefKind | string | null;
  evidence_status?: EvidenceStatus | string | null;
  superseded_by?: string | null;
  latest_belief_id?: string | null;
  latest_belief_title?: string | null;
  chain_issue?: 'revision_cycle' | 'revision_fork' | null;
}

export interface ElasticityRequest {
  target_node_id?: string | null;
  period_id?: string | null;
  fallback_delta_pct?: number;
}

export interface ElasticityItem {
  assumption_id: string;
  label: string;
  base_input: number | null;
  low_input: number | null;
  high_input: number | null;
  bounds_source: 'range_hint' | 'fallback_pct' | 'fallback_zero' | null;
  low_output: number | null;
  high_output: number | null;
  low_status: string;
  high_status: string;
  delta_low: number | null;
  delta_high: number | null;
  swing_abs: number | null;
  swing_pct: number | null;
  status: 'ok' | 'partial' | 'failed';
  evidence_tier: 'contested' | 'weak' | 'partial' | 'strong';
  impact_rank: number | null;
  fragile: boolean;
  fragility_reasons: string[];
}

export interface ElasticityResult {
  target_node_id: string;
  period_id: string | null;
  unit?: string | null;
  currency?: string | null;
  scale: number;
  base_output: number | null;
  items: ElasticityItem[];
}

export interface ModelSectionDiff {
  added: Array<{ id: string; label: string; kind?: string; summary?: string }>;
  removed: Array<{ id: string; label: string; kind?: string }>;
  modified: Array<{
    id: string;
    label: string;
    changed_fields: string[];
    field_diffs: Record<string, { before: unknown; after: unknown }>;
  }>;
  order_changed: boolean;
  ignored_entries?: {
    before: { count: number; ids: unknown[] };
    after: { count: number; ids: unknown[] };
  };
}

export interface OutputDeltaCell {
  status?: string;
  before: number | null;
  after: number | null;
  delta: number | null;
  delta_pct: number | null;
}

export interface OutputDeltaEntry {
  label: string;
  before_kind: string | null;
  after_kind: string | null;
  unit?: string | null;
  currency?: string | null;
  scale: number;
  status: 'unchanged' | 'changed' | 'added' | 'removed' | 'unit_changed' | 'kind_changed';
  before?: number | null;
  after?: number | null;
  delta?: number | null;
  delta_pct?: number | null;
  periods?: Record<string, OutputDeltaCell>;
}

export interface AffectedScenarioImpact {
  scenario_id: string;
  title: string | null;
  removed_assumptions: string[];
  already_dangling_assumptions: string[];
  changed_unit_or_scale_assumptions: Array<{
    id: string;
    before_unit?: string | null;
    after_unit?: string | null;
    before_currency?: string | null;
    after_currency?: string | null;
    before_scale?: number | null;
    after_scale?: number | null;
  }>;
  error: string | null;
}

export interface ModelDiffResult {
  model_id: string;
  scenario_id: string;
  is_new_model: boolean;
  before_etag: string | null;
  proposal_etag?: string | null;
  preview_scope: 'single_item_same_data';
  related_table_items: Array<{ item_id: string; table_id?: string | null; title: string }>;
  data_etags: Record<string, string>;
  structure: {
    title_changed: boolean;
    calendar_changed: boolean;
    before_calendar?: Record<string, unknown> | null;
    after_calendar?: Record<string, unknown> | null;
    inputs: ModelSectionDiff;
    assumptions: ModelSectionDiff;
    nodes: ModelSectionDiff;
    views: ModelSectionDiff;
    checks: ModelSectionDiff;
    graph_delta: {
      added_nodes: string[];
      removed_nodes: string[];
      added_edges: ModelGraphEdge[];
      removed_edges: ModelGraphEdge[];
    };
  };
  output_deltas: Record<string, OutputDeltaEntry>;
  affected_scenarios: AffectedScenarioImpact[];
  candidate_diagnostics: Diagnostic[];
  candidate_belief_alerts: BeliefAlert[];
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
  formulas: Record<string, ModelFormulaNode>;
  views: Array<Record<string, unknown>>;
  outputs: Record<string, ModelOutput>;
  diagnostics: Diagnostic[];
  sensitivity?: SensitivityResult | null;
  waterfall?: Record<string, WaterfallBridge>;
  graph?: ModelGraph;
  belief_alerts?: BeliefAlert[];
  elasticity?: ElasticityResult | null;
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

export interface RsLink {
  uri: string;
  line: number;
  valid: boolean;
  kind?: string | null;
  aid?: string | null;
  fragment?: string | null;
  reason?: string | null;
}

export interface ResolveMarkdownResult {
  views: ResolvedViewItem[];
  citations: ResolvedCitation[];
  rs_links?: RsLink[];
  diagnostics: Diagnostic[];
}

export type BeliefKind = 'my_call' | 'hunch' | 'open_question';
export type EvidenceStatus = 'verified' | 'partial' | 'contested' | 'unverified';
export type ConvictionLevel = 'high' | 'medium' | 'low';

export interface CounterEvidenceItem {
  round_id?: string;
  item_id?: string;
  counter_evidence?: string | null;
  source_refs?: Array<string | Record<string, unknown>>;
  suggested_statement?: string | null;
}

export interface BeliefItem {
  belief_id: string;
  title: string;
  kind: BeliefKind;
  statement: string;
  reasoning: string;
  falsifier: string;
  conviction: ConvictionLevel | null;
  evidence_status: EvidenceStatus;
  source_refs: Array<string | Record<string, unknown>>;
  linked_targets: string[];
  supersedes: string | null;
  revision_note: string | null;
  origin_thread_id: string | null;
  created_at: string;
  updated_at: string;
  superseded_by: string | null;
  is_revised: boolean;
  etag: string;
  counter_evidence: CounterEvidenceItem[];
}

export type AnnotationIntent = 'question' | 'challenge' | 'note' | 'todo';
export type AnnotationStatus = 'active' | 'addressed' | 'resolved';

export interface AnnotationItem {
  annotation_id: string;
  target_uri: string;
  target_label: string;
  quote: string;
  body: string;
  intent: AnnotationIntent;
  status: AnnotationStatus;
  addressed_by_thread: string | null;
  response_summary: string | null;
  created_at: string;
  updated_at: string;
  etag: string;
}

export interface PinnedRef {
  uri: string;
  label?: string;
  quote?: string;
  kind?: string;
}

export interface SourceIndexItem {
  source_id: string;
  aid: string;
  etag: string;
  title?: string | null;
  type?: string | null;
  url?: string | null;
  library_sha256?: string | null;
  published_at?: string | null;
  anchor_ids: string[];
}

export type ThreadRelationKind = 'opens' | 'supports' | 'drills_into' | 'challenges';
export type ThreadStatus = 'open' | 'ready_for_review' | 'reviewed' | 'archived';
export type ProposalItemStatus = 'pending' | 'accepted' | 'rejected' | 'rebutted';
export type ProposalOp =
  | 'add_source'
  | 'upsert_document'
  | 'upsert_table'
  | 'upsert_chart'
  | 'attach_evidence_to_belief'
  | 'challenge_belief'
  | 'propose_belief'
  | 'address_annotation'
  | 'propose_model_revision';

export interface ThreadCounts {
  pending: number;
  accepted: number;
  rejected: number;
  rebutted: number;
}

export interface ProposalItem {
  item_id: string;
  op: ProposalOp;
  title: string;
  summary: string;
  payload: Record<string, unknown>;
  status: ProposalItemStatus;
  decision_at: string | null;
  rebuttal_annotation_id: string | null;
  applied_promote_id: string | null;
}

export interface ProposalPayload {
  round_id: string;
  summary: string;
  base_etags: Record<string, string | null>;
  items: ProposalItem[];
}

export interface ThreadSummary {
  round_id: string;
  title: string;
  question: string;
  relation_kind: ThreadRelationKind;
  parent_uris: string[];
  owner_agent: string | null;
  status: ThreadStatus;
  counts: ThreadCounts;
  promote_history: Array<{
    promote_id: string;
    timestamp: string;
    item_ids: string[];
    undone?: boolean;
  }>;
  last_promote_id: string | null;
  created_at: string;
  updated_at: string;
  proposal_etag: string | null;
}

export interface ThreadDetail extends ThreadSummary {
  notes: string | null;
  notes_etag: string | null;
  proposal: ProposalPayload | null;
}

export interface ReviewDecisionInput {
  item_id: string;
  action: 'accept' | 'reject' | 'rebut';
  rebuttal_text?: string;
  human_override?: Record<string, unknown>;
}

export interface ReviewResult {
  round_id: string;
  promote_id: string;
  timestamp: string;
  item_ids: string[];
  status: ThreadStatus;
  counts: ThreadCounts;
  proposal_etag: string;
}

export interface UndoResult {
  round_id: string;
  promote_id: string;
  undone: boolean;
  thread: ThreadDetail;
}

export interface FocusState {
  active_surface: string | null;
  active_target: string | null;
  pinned_refs: Array<string | PinnedRef>;
  user_note: string;
  focus_seq: number;
  updated_at: string | null;
  active_annotations: AnnotationItem[];
  active_beliefs: BeliefItem[];
  source_index: SourceIndexItem[];
  active_threads: ThreadSummary[];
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

export interface AcpAgentInfo {
  id: string;
  name: string;
  available: boolean;
  executable?: string | null;
  recommended?: boolean;
  description?: string;
}

export interface AcpMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  thought?: string;
  status?: 'streaming' | 'done' | 'error';
  error?: string;
  created_at?: number;
}

export interface AcpToolCall {
  id: string;
  title?: string;
  kind?: string;
  status?: string;
  created_at?: number;
  updated_at?: number;
}

export interface AcpPermissionOption {
  option_id: string;
  name: string;
  kind: string;
}

export interface AcpPermissionRequest {
  request_id: string;
  title: string;
  kind: string;
  options: AcpPermissionOption[];
  created_at?: number;
}

export interface AcpSessionSnapshot {
  session_id: string;
  remote_session_id: string | null;
  pid: string;
  agent_id: string;
  agent_name: string;
  mcp_url: string;
  mcp_attached: boolean;
  status: 'starting' | 'idle' | 'running' | 'closed' | 'error';
  error: string | null;
  context_usage_pct: number | null;
  messages: AcpMessage[];
  tool_calls: AcpToolCall[];
  pending_permissions: AcpPermissionRequest[];
  created_at: number;
  updated_at: number;
}

export interface AcpStatusResult {
  available: boolean;
  reason: string | null;
  mcp_url: string | null;
  default_agent: string | null;
  agents: AcpAgentInfo[];
  sessions: AcpSessionSnapshot[];
}
