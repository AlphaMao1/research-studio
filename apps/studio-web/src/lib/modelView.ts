import type {
  AssumptionSpec,
  BeliefAlert,
  ModelCompareResult,
  ModelFormulaNode,
  ModelOutput,
  ModelRunResult,
} from '../api/types';
import type { SeriesItem } from '../components/charts';
import { formatValue } from './format';
import { trLocale, type Locale } from './i18n';

export interface PendingModelRevision {
  roundId: string;
  roundTitle: string;
  itemId: string;
  itemTitle: string;
  changeSummary: string;
}

export interface HeroSpectrumStop {
  id: string;
  label: string;
  value: number;
  formatted: string;
}

export interface MetricSummary {
  val: number | null;
  periodLabel: string | null;
  deltaText: string | null;
  deltaPositive?: boolean;
  trend: number[];
}

export interface DerivedModelView {
  outputEntries: Array<[string, ModelOutput]>;
  visibleOutputs: Array<[string, ModelOutput]>;
  qualitativeNodes: ModelFormulaNode[];
  periods: string[];
  actualThrough: string | null | undefined;
  focusPeriod: string | null;
  firstForecastPeriod: string | null;
  heroEntry: [string, ModelOutput] | undefined;
  supportEntries: Array<[string, ModelOutput]>;
  primaryChartOutputs: Array<[string, ModelOutput]>;
  primaryChartRows: Array<Record<string, string | number | null>>;
  primaryChartSeries: SeriesItem[];
  assumptionList: AssumptionSpec[];
  alertsByAssumption: Map<string, BeliefAlert[]>;
  highBeliefAlerts: BeliefAlert[];
  fragileAssumptionIds: Set<string>;
  termLabels: Record<string, string>;
}

export function shortScenarioLabel(sid: string, rawTitle?: string, locale?: Locale): string {
  if (rawTitle) {
    const head = rawTitle.split(/[：:]/)[0]?.trim();
    if (head && head.length <= 16) return head;
    return rawTitle.length > 16 ? `${rawTitle.slice(0, 15)}…` : rawTitle;
  }
  if (sid === 'base') return trLocale('基准情景', 'Base Case', locale);
  return sid;
}

export function summarizeFormulaSpec(spec: ModelFormulaNode | undefined, locale?: Locale): string {
  if (!spec) return '—';
  const parts: string[] = [];
  if (spec.actuals) parts.push(`${trLocale('实绩', 'Actuals', locale)}: ${spec.actuals}`);
  if (spec.forecast) parts.push(`${trLocale('预测', 'Forecast', locale)}: ${spec.forecast}`);
  if (spec.period_expressions && typeof spec.period_expressions === 'object') {
    for (const [p, expr] of Object.entries(spec.period_expressions)) {
      if (expr) parts.push(`${p}: ${expr}`);
    }
  }
  if (spec.expression) parts.push(spec.expression);
  return parts.join(' | ') || '—';
}

export function extractEnrichmentSpec(views: Array<Record<string, unknown>> | undefined) {
  if (!views) return { wfNodes: [] as string[], sensView: undefined };
  const wfNodes = views
    .filter((v) => (v.chart_type || v.type) === 'waterfall' && typeof v.node_id === 'string')
    .map((v) => String(v.node_id));
  const sensView = views.find(
    (v) => (v.chart_type || v.type) === 'sensitivity_heatmap' && v.x && v.y && v.node_id,
  ) as
    | {
        x: { assumption_id: string; values: number[] };
        y: { assumption_id: string; values: number[] };
        node_id: string;
        period_id?: string;
      }
    | undefined;
  return { wfNodes, sensView };
}

export function resolveFirstForecastPeriod(
  periods: string[],
  actualThrough?: string | null,
): string | null {
  if (!periods.length) return null;
  if (!actualThrough) return periods[periods.length - 1];
  const idx = periods.indexOf(actualThrough);
  return idx >= 0 && idx + 1 < periods.length ? periods[idx + 1] : periods[periods.length - 1];
}

export function computeSliderBounds(
  spec: AssumptionSpec,
  baseVal: number,
): { min: number; max: number; step: number } {
  const hint = spec.range_hint;
  const isPct = spec.unit === '%' || spec.unit === 'percent';
  const anchor = Number.isFinite(baseVal) ? baseVal : 0;
  const min =
    hint?.min ??
    (isPct
      ? Math.max(-100, Math.floor(anchor * 0.4 * 10) / 10)
      : Math.floor(anchor * 0.5));
  const max =
    hint?.max ??
    (isPct
      ? Math.ceil(Math.max(anchor * 1.8, anchor + 20) * 10) / 10
      : Math.ceil(Math.max(anchor * 1.6, anchor + 10)));
  const span = Math.max(max - min, 0.01);
  const step =
    hint?.step ??
    (isPct
      ? span <= 10
        ? 0.1
        : 0.5
      : span <= 10
        ? 0.1
        : span <= 100
          ? 1
          : Math.pow(10, Math.floor(Math.log10(span)) - 2));
  return { min, max: max > min ? max : min + step * 10, step };
}

export function readMetricSummary(
  out: ModelOutput,
  periods: string[],
  targetPeriod: string | null,
  locale: Locale,
): MetricSummary {
  if (typeof out.value === 'number' || out.value === null) {
    return { val: out.value, periodLabel: null, deltaText: null, trend: [] };
  }
  const p = targetPeriod;
  const val = p ? (out.value[p] ?? null) : null;
  const trend = periods
    .map((k) => (out.value && typeof out.value === 'object' ? out.value[k] : null))
    .filter((n): n is number => typeof n === 'number');

  let deltaText: string | null = null;
  let deltaPositive: boolean | undefined;
  if (p && val !== null) {
    const pIdx = periods.indexOf(p);
    const prevKey = pIdx > 0 ? periods[pIdx - 1] : null;
    const prevVal = prevKey && typeof out.value === 'object' ? out.value[prevKey] : null;
    if (typeof prevVal === 'number' && prevVal !== 0) {
      const pct = ((val - prevVal) / Math.abs(prevVal)) * 100;
      deltaPositive = pct >= 0;
      deltaText = `${trLocale('较 ', 'vs ', locale)}${prevKey} ${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
    }
  }
  return { val, periodLabel: p, deltaText, deltaPositive, trend };
}

export function deriveHeroSpectrum(
  heroEntry: [string, ModelOutput] | undefined,
  spectrumCompare: ModelCompareResult | null,
  targetPeriod: string | null,
): HeroSpectrumStop[] | undefined {
  if (!heroEntry || !spectrumCompare) return undefined;
  const [hid, hout] = heroEntry;
  const diff = spectrumCompare.output_differences[hid];
  if (!diff) return undefined;
  type DiffVector = { values: Array<number | null> };
  const vec: DiffVector | undefined = Array.isArray((diff as DiffVector).values)
    ? (diff as DiffVector)
    : targetPeriod
      ? (diff as Record<string, DiffVector>)[targetPeriod]
      : undefined;
  if (!vec) return undefined;
  const stops = spectrumCompare.scenarios
    .map((sc, idx) => {
      const val = vec.values[idx];
      if (typeof val !== 'number' || !Number.isFinite(val)) return null;
      return {
        id: `${sc.scenario_id ?? idx}`,
        label: sc.label,
        value: val,
        formatted: formatValue(val, {
          unit: hout.unit,
          currency: hout.currency,
          scale: hout.scale,
          compact: hout.scale === 1,
        }),
      };
    })
    .filter((s): s is HeroSpectrumStop => s !== null);
  return stops.length >= 2 ? stops : undefined;
}

export function deriveModelView(runData: ModelRunResult | null): DerivedModelView {
  const outputEntries = Object.entries(runData?.outputs ?? {});
  const visibleOutputs = outputEntries.filter(
    ([, o]) => o.chart_role !== 'hidden' && o.kind !== 'qualitative',
  );
  const qualitativeNodes = Object.values(runData?.formulas ?? {}).filter(
    (n) => n.kind === 'qualitative',
  );
  const periods = runData?.calendar?.period_ids ?? [];
  const actualThrough = runData?.calendar?.actual_through;
  const focusPeriod = periods.length ? periods[periods.length - 1] : null;
  const firstForecastPeriod = resolveFirstForecastPeriod(periods, actualThrough);

  const heroEntry: [string, ModelOutput] | undefined =
    visibleOutputs.find(([, o]) => o.chart_role === 'hero') ||
    visibleOutputs.find(([, o]) => o.chart_role === 'valuation') ||
    visibleOutputs.find(([, o]) => /share|intrinsic|valuation|估值|每股/i.test(o.label)) ||
    visibleOutputs.find(([, o]) => o.chart_role === 'primary') ||
    visibleOutputs[0];

  const roleWeight = (role?: string | null) =>
    role === 'primary' ? 0 : role === 'valuation' ? 1 : 2;
  const supportEntries = [...visibleOutputs]
    .filter(([k]) => k !== heroEntry?.[0])
    .sort((a, b) => roleWeight(a[1].chart_role) - roleWeight(b[1].chart_role))
    .slice(0, 4);

  const seriesOutputs = visibleOutputs.filter(([, o]) => o.kind === 'series');
  const explicitPrimarySeries = seriesOutputs.filter(([, o]) => o.chart_role === 'primary');
  const primaryBarSeries = seriesOutputs.filter(
    ([, o]) => o.unit !== '%' && o.unit !== 'percent',
  );
  const primaryChartOutputs = (
    explicitPrimarySeries.length
      ? explicitPrimarySeries
      : primaryBarSeries.length
        ? primaryBarSeries
        : seriesOutputs
  ).slice(0, 3);

  const primaryChartRows = periods.map((p) => {
    const row: Record<string, string | number | null> = { period: p };
    for (const [id, out] of primaryChartOutputs) {
      row[id] = typeof out.value === 'object' && out.value !== null ? (out.value[p] ?? null) : null;
    }
    return row;
  });

  const primaryChartSeries: SeriesItem[] = primaryChartOutputs.map(([id, out]) => ({
    key: id,
    label: out.label,
    kind: out.chart_role === 'line' || out.unit === '%' || out.unit === 'percent' ? 'line' : 'bar',
    unit: out.unit,
    currency: out.currency,
    scale: out.scale,
  }));

  const assumptionList = Object.values(runData?.assumption_specs ?? {});

  const alertsByAssumption = new Map<string, BeliefAlert[]>();
  for (const alert of runData?.belief_alerts ?? []) {
    if (alert.target_kind === 'assumption') {
      const list = alertsByAssumption.get(alert.target_id) ?? [];
      list.push(alert);
      alertsByAssumption.set(alert.target_id, list);
    }
  }

  const highBeliefAlerts = (runData?.belief_alerts ?? []).filter((a) => a.severity === 'high');

  const fragileAssumptionIds = new Set(
    (runData?.elasticity?.items ?? [])
      .filter((i) => i.fragile && ((i.impact_rank ?? 99) <= 3 || i.evidence_tier === 'contested'))
      .map((i) => i.assumption_id),
  );

  const termLabels: Record<string, string> = {};
  for (const [id, out] of outputEntries) termLabels[id] = out.label;
  for (const a of assumptionList) termLabels[a.id] = a.label;

  return {
    outputEntries,
    visibleOutputs,
    qualitativeNodes,
    periods,
    actualThrough,
    focusPeriod,
    firstForecastPeriod,
    heroEntry,
    supportEntries,
    primaryChartOutputs,
    primaryChartRows,
    primaryChartSeries,
    assumptionList,
    alertsByAssumption,
    highBeliefAlerts,
    fragileAssumptionIds,
    termLabels,
  };
}
