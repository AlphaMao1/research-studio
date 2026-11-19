import { useEffect, useMemo, useRef, useState } from 'react';
import { Code2, GitCompareArrows, Pin, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { studioApi } from '../api/client';
import type { ModelCompareResult, ModelOutput, ModelRunResult, ProjectShow } from '../api/types';
import { formatValue, scaleSuffix, stanceBadgeMeta } from '../lib/format';
import {
  ChartCard,
  SensitivityMatrixView,
  SeriesBarLineChart,
  SparklineCard,
  WaterfallBridgeChart,
  type SeriesItem,
} from '../components/charts';
import {
  Button,
  NumberInputField,
  SegmentedControl,
  StudioDialog,
  useStudioToast,
} from '../components/ui';

interface AssumptionLabSurfaceProps {
  projectSlug: string;
  projectData: ProjectShow;
  syncTick: number;
  onProjectMutated: () => void;
}

function shortScenarioLabel(sid: string, rawTitle?: string): string {
  if (rawTitle) {
    const head = rawTitle.split(/[：:]/)[0]?.trim();
    if (head && head.length <= 12) return head;
    return rawTitle.length > 12 ? `${rawTitle.slice(0, 11)}…` : rawTitle;
  }
  if (sid === 'base') return '基准情景';
  return sid;
}

export function AssumptionLabSurface({
  projectSlug,
  projectData,
  syncTick,
  onProjectMutated,
}: AssumptionLabSurfaceProps) {
  const { notify } = useStudioToast();
  const modelAssets = projectData.assets.models ?? [];
  const models = useMemo(() => modelAssets.filter((a) => a.kind === 'model'), [modelAssets]);

  const [modelId, setModelId] = useState('');
  const [scenarioId, setScenarioId] = useState('base');
  const [scenarioTitles, setScenarioTitles] = useState<Record<string, string>>({});
  const [overrides, setOverrides] = useState<Record<string, number>>({});
  const [runData, setRunData] = useState<ModelRunResult | null>(null);
  const [compareMode, setCompareMode] = useState(false);
  const [compareData, setCompareData] = useState<ModelCompareResult | null>(null);
  const [showFormulas, setShowFormulas] = useState(false);
  const [pinOpen, setPinOpen] = useState(false);
  const [snapshotId, setSnapshotId] = useState('');
  const [savingScenario, setSavingScenario] = useState(false);

  const reqSeqRef = useRef(0);

  useEffect(() => {
    const ids = models.map((m) => m.aid.split('/')[1]);
    if (!modelId || !ids.includes(modelId)) {
      setModelId(ids[0] || '');
      setScenarioId('base');
      setOverrides({});
    }
  }, [models, modelId]);

  const scenariosForModel = useMemo(() => {
    const found = modelAssets
      .filter((a) => a.kind === 'scenario' && a.aid.startsWith(`models/${modelId}/scenarios/`))
      .map((a) => a.aid.split('/').pop()!.replace(/\.json$/, ''));
    return Array.from(new Set(['base', ...found]));
  }, [modelAssets, modelId]);

  // Load human-readable scenario titles
  useEffect(() => {
    if (!modelId) return;
    let cancelled = false;
    Promise.all(
      scenariosForModel.map(async (sid) => {
        try {
          const env = await studioApi.getAsset<{ title?: string }>(
            projectSlug,
            `models/${modelId}/scenarios/${sid}.json`,
          );
          return [sid, shortScenarioLabel(sid, env.content.title)] as const;
        } catch {
          return [sid, shortScenarioLabel(sid)] as const;
        }
      }),
    ).then((pairs) => {
      if (!cancelled) setScenarioTitles(Object.fromEntries(pairs));
    });
    return () => {
      cancelled = true;
    };
  }, [projectSlug, modelId, scenariosForModel, syncTick]);

  const snapshotsForModel = useMemo(
    () =>
      modelAssets
        .filter((a) => a.kind === 'snapshot' && a.aid.startsWith(`models/${modelId}/snapshots/`))
        .map((a) => a.aid.split('/').pop()!.replace(/\.json$/, '')),
    [modelAssets, modelId],
  );

  // Execute model run
  useEffect(() => {
    if (!modelId) return;
    const seq = ++reqSeqRef.current;

    const timer = window.setTimeout(async () => {
      try {
        const initial = await studioApi.runModel(projectSlug, modelId, {
          scenario_id: scenarioId,
          overrides,
        });
        if (seq !== reqSeqRef.current) return;

        const wfNodes = initial.views
          .filter((v) => (v.chart_type || v.type) === 'waterfall' && typeof v.node_id === 'string')
          .map((v) => String(v.node_id));

        const sensView = initial.views.find(
          (v) => (v.chart_type || v.type) === 'sensitivity_heatmap' && v.x && v.y && v.node_id,
        ) as
          | {
              x: { assumption_id: string; values: number[] };
              y: { assumption_id: string; values: number[] };
              node_id: string;
              period_id?: string;
            }
          | undefined;

        if (wfNodes.length > 0 || sensView) {
          const enriched = await studioApi.runModel(projectSlug, modelId, {
            scenario_id: scenarioId,
            overrides,
            waterfall: wfNodes,
            sensitivity: sensView ?? null,
          });
          if (seq === reqSeqRef.current) setRunData(enriched);
        } else {
          setRunData(initial);
        }
      } catch {}
    }, 35);

    return () => window.clearTimeout(timer);
  }, [projectSlug, modelId, scenarioId, overrides, syncTick]);

  // Multi-scenario comparison
  useEffect(() => {
    if (!compareMode || !modelId || scenariosForModel.length < 2) {
      setCompareData(null);
      return;
    }
    const cases: Array<string | { scenario_id: string; overrides?: Record<string, number>; label?: string }> =
      scenariosForModel.slice(0, 4).map((sid) => ({
        scenario_id: sid,
        label: scenarioTitles[sid] || shortScenarioLabel(sid),
      }));
    if (Object.keys(overrides).length > 0) {
      cases.push({
        scenario_id: scenarioId,
        overrides,
        label: `${scenarioTitles[scenarioId] || scenarioId}（当前调整）`,
      });
    }
    studioApi
      .compareModel(projectSlug, modelId, cases)
      .then((res) => setCompareData(res))
      .catch(() => {});
  }, [compareMode, projectSlug, modelId, scenariosForModel, scenarioId, overrides, scenarioTitles, syncTick]);

  const handlePersistOverridesToScenario = async () => {
    if (!modelId || !Object.keys(overrides).length) return;
    setSavingScenario(true);
    try {
      const aid = `models/${modelId}/scenarios/${scenarioId}.json`;
      let existing: Record<string, unknown> = { scenario_id: scenarioId };
      let etag: string | null = null;
      try {
        const cur = await studioApi.getAsset<Record<string, unknown>>(projectSlug, aid);
        existing = cur.content;
        etag = cur.etag;
      } catch {}
      const mergedOverrides = {
        ...((existing.overrides as Record<string, number> | undefined) ?? {}),
        ...overrides,
      };
      await studioApi.putAsset(projectSlug, aid, { ...existing, overrides: mergedOverrides }, etag);
      setOverrides({});
      notify(`已保存至「${scenarioTitles[scenarioId] || scenarioId}」`);
      onProjectMutated();
    } finally {
      setSavingScenario(false);
    }
  };

  const handlePinSnapshot = async () => {
    const clean = snapshotId.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!clean || !modelId) return;
    await studioApi.pinSnapshot(projectSlug, modelId, {
      snapshot_id: clean,
      scenario_id: scenarioId,
      overrides,
    });
    setPinOpen(false);
    notify(`快照 ${clean} 已保存`);
    onProjectMutated();
  };

  if (!models.length) {
    return (
      <div className="flex h-full items-center justify-center p-10">
        <div className="max-w-md text-center">
          <SlidersHorizontal className="mx-auto h-7 w-7 text-[var(--ink-muted)]" />
          <h3 className="mt-3 text-[15px] font-semibold text-[var(--ink-primary)]">
            暂无推演模型
          </h3>
          <p className="mt-1.5 text-[13px] text-[var(--ink-secondary)]">
            定性研究可直接在「研究」页记录文稿与对比表；需要测算经营驱动、市场空间或价格弹性时，再按需创建模型。
          </p>
        </div>
      </div>
    );
  }

  const outputEntries = Object.entries(runData?.outputs ?? {});
  const visibleOutputs = outputEntries.filter(([, o]) => o.chart_role !== 'hidden');
  const periods = runData?.calendar?.period_ids ?? [];
  const actualThrough = runData?.calendar?.actual_through;
  const focusPeriod = periods.length ? periods[periods.length - 1] : null;
  const firstForecastPeriod = useMemo(() => {
    if (!periods.length) return null;
    if (!actualThrough) return periods[periods.length - 1];
    const idx = periods.indexOf(actualThrough);
    return idx >= 0 && idx + 1 < periods.length ? periods[idx + 1] : periods[periods.length - 1];
  }, [periods, actualThrough]);

  const heroEntry: [string, ModelOutput] | undefined =
    visibleOutputs.find(([, o]) => o.chart_role === 'hero') ||
    visibleOutputs.find(([, o]) => o.chart_role === 'primary') ||
    visibleOutputs[0];
  const roleWeight = (role?: string | null) =>
    role === 'primary' ? 0 : role === 'valuation' ? 1 : 2;
  const supportEntries = [...visibleOutputs]
    .filter(([k]) => k !== heroEntry?.[0])
    .sort((a, b) => roleWeight(a[1].chart_role) - roleWeight(b[1].chart_role))
    .slice(0, 4);

  const readMetricSummary = (
    out: ModelOutput,
  ): {
    val: number | null;
    periodLabel: string | null;
    deltaText: string | null;
    deltaPositive?: boolean;
    trend: number[];
  } => {
    if (typeof out.value === 'number' || out.value === null) {
      return { val: out.value, periodLabel: null, deltaText: null, trend: [] };
    }
    const p = firstForecastPeriod || focusPeriod;
    const val = p ? (out.value[p] ?? null) : null;
    const trend = periods
      .map((k) => out.value && typeof out.value === 'object' ? out.value[k] : null)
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
        deltaText = `较 ${prevKey} ${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
      }
    }
    return { val, periodLabel: p, deltaText, deltaPositive, trend };
  };

  const seriesOutputs = visibleOutputs.filter(([, o]) => o.kind === 'series');
  const explicitPrimarySeries = seriesOutputs.filter(([, o]) => o.chart_role === 'primary');
  const primaryBarSeries = seriesOutputs.filter(([, o]) => o.unit !== '%' && o.unit !== 'percent');
  const primaryChartOutputs = (
    explicitPrimarySeries.length
      ? explicitPrimarySeries
      : primaryBarSeries.length
        ? primaryBarSeries
        : seriesOutputs
  ).slice(0, 3);

  const primaryChartRows = useMemo(() => {
    return periods.map((p) => {
      const row: Record<string, string | number | null> = { period: p };
      for (const [id, out] of primaryChartOutputs) {
        row[id] = typeof out.value === 'object' && out.value !== null ? (out.value[p] ?? null) : null;
      }
      return row;
    });
  }, [periods, primaryChartOutputs]);

  const primaryChartSeries: SeriesItem[] = primaryChartOutputs.map(([id, out]) => ({
    key: id,
    label: out.label,
    kind: out.chart_role === 'line' || out.unit === '%' || out.unit === 'percent' ? 'line' : 'bar',
    unit: out.unit,
    currency: out.currency,
    scale: out.scale,
  }));

  const assumptionList = Object.values(runData?.assumption_specs ?? {});
  const hasDirtyOverrides = Object.keys(overrides).length > 0;
  const activeScenarioLabel = scenarioTitles[scenarioId] || shortScenarioLabel(scenarioId);

  const termLabels = useMemo(() => {
    const map: Record<string, string> = {};
    for (const [id, out] of outputEntries) map[id] = out.label;
    for (const a of assumptionList) map[a.id] = a.label;
    return map;
  }, [outputEntries, assumptionList]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Top Scenario & Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6 py-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          {models.length > 1 && (
            <select
              value={modelId}
              onChange={(e) => {
                setModelId(e.target.value);
                setScenarioId('base');
                setOverrides({});
              }}
              aria-label="选择模型"
              className="h-[30px] rounded-[7px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 text-[12.5px] font-medium"
            >
              {models.map((m) => {
                const id = m.aid.split('/')[1];
                return (
                  <option key={id} value={id}>
                    {id}
                  </option>
                );
              })}
            </select>
          )}

          {scenariosForModel.length <= 4 ? (
            <SegmentedControl
              ariaLabel="情景切换"
              size="sm"
              value={scenarioId}
              onChange={(next) => {
                setCompareMode(false);
                setScenarioId(next);
                setOverrides({});
              }}
              options={scenariosForModel.map((sid) => ({
                id: sid,
                label: scenarioTitles[sid] || shortScenarioLabel(sid),
              }))}
            />
          ) : (
            <select
              value={scenarioId}
              onChange={(e) => {
                setCompareMode(false);
                setScenarioId(e.target.value);
                setOverrides({});
              }}
              aria-label="情景切换"
              className="h-[30px] rounded-[7px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 text-[12.5px] font-medium"
            >
              {scenariosForModel.map((sid) => (
                <option key={sid} value={sid}>
                  {scenarioTitles[sid] || shortScenarioLabel(sid)}
                </option>
              ))}
            </select>
          )}

          {scenariosForModel.length >= 2 && (
            <Button
              variant={compareMode ? 'tertiary' : 'ghost'}
              size="sm"
              icon={<GitCompareArrows className="h-3.5 w-3.5" />}
              onPress={() => setCompareMode(!compareMode)}
            >
              情景对比
            </Button>
          )}
        </div>

        <div className="flex items-center gap-2">
          {hasDirtyOverrides && (
            <>
              <Button
                variant="ghost"
                size="sm"
                icon={<RotateCcw className="h-3.5 w-3.5" />}
                onPress={() => setOverrides({})}
              >
                重置 ({Object.keys(overrides).length})
              </Button>
              <Button
                variant="secondary"
                size="sm"
                loading={savingScenario}
                onPress={handlePersistOverridesToScenario}
              >
                保存到「{activeScenarioLabel}」
              </Button>
            </>
          )}

          <Button
            variant="primary"
            size="sm"
            icon={<Pin className="h-3.5 w-3.5" />}
            onPress={() => {
              setSnapshotId(`${scenarioId}_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`);
              setPinOpen(true);
            }}
          >
            保存快照
          </Button>
        </div>
      </div>

      {/* Main Split Stage */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left: Assumptions Controls */}
        <div className="w-[364px] shrink-0 space-y-3.5 overflow-y-auto border-r border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-semibold text-[var(--ink-secondary)]">
              关键假设 ({assumptionList.length})
            </span>
            {snapshotsForModel.length > 0 && (
              <span className="text-[11px] text-[var(--ink-tertiary)]">
                已存快照 {snapshotsForModel.length}
              </span>
            )}
          </div>

          {runData?.narrative?.summary && (
            <div className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 text-[12.5px]">
              <div className="font-semibold text-[var(--ink-primary)]">
                {runData.narrative.title || activeScenarioLabel}
              </div>
              <p className="mt-1 leading-relaxed text-[var(--ink-secondary)]">
                {String(runData.narrative.summary)}
              </p>
            </div>
          )}

          {assumptionList.map((spec) => {
            const currentVal =
              overrides[spec.id] ?? runData?.assumptions[spec.id] ?? spec.default_value ?? 0;
            const min = spec.range_hint?.min ?? Math.min(0, currentVal * 0.5);
            const max = spec.range_hint?.max ?? (currentVal === 0 ? 100 : Math.max(currentVal * 2, 10));
            const step = spec.range_hint?.step ?? (max - min <= 2 ? 0.05 : max - min <= 20 ? 0.5 : 1);
            const badge = stanceBadgeMeta(spec.stance_kind);
            const isOverridden = Object.prototype.hasOwnProperty.call(overrides, spec.id);
            const sliderId = `slider-${modelId}-${spec.id}`;

            return (
              <div
                key={spec.id}
                className={`studio-squircle rounded-[12px] border p-3.5 transition-colors ${
                  isOverridden
                    ? 'border-[var(--accent)]/60 bg-[var(--bg-surface)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)]'
                }`}
                style={{ boxShadow: 'var(--shadow-card)' }}
              >
                <div className="flex items-start justify-between gap-2.5">
                  <div className="min-w-0">
                    <label
                      htmlFor={sliderId}
                      className="block text-[13px] font-semibold leading-snug text-[var(--ink-primary)]"
                    >
                      {spec.label}
                    </label>
                    <span className="mt-1 inline-flex items-center gap-1.5 text-[11px] text-[var(--ink-tertiary)]">
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{ backgroundColor: badge.dotColor }}
                      />
                      <span>{badge.label}</span>
                      {scaleSuffix(spec.scale, spec.currency, spec.unit) && (
                        <span>· {scaleSuffix(spec.scale, spec.currency, spec.unit)}</span>
                      )}
                    </span>
                  </div>

                  <NumberInputField
                    ariaLabel={`${spec.label} 数值`}
                    value={currentVal}
                    min={min}
                    max={max}
                    step={step}
                    onChange={(next) => setOverrides((prev) => ({ ...prev, [spec.id]: next }))}
                  />
                </div>

                <div className="mt-2">
                  <input
                    id={sliderId}
                    type="range"
                    className="studio-slider"
                    min={min}
                    max={max}
                    step={step}
                    value={currentVal}
                    aria-valuetext={formatValue(currentVal, {
                      unit: spec.unit,
                      currency: spec.currency,
                      scale: spec.scale,
                    })}
                    style={
                      {
                        '--attr-min': min,
                        '--attr-max': max,
                        '--control-value': currentVal,
                      } as React.CSSProperties
                    }
                    onInput={(e) => {
                      const el = e.currentTarget;
                      el.style.setProperty('--attr-min', String(min));
                      el.style.setProperty('--attr-max', String(max));
                      el.style.setProperty('--control-value', el.value);
                    }}
                    onChange={(e) => {
                      const next = Number(e.target.value);
                      setOverrides((prev) => ({ ...prev, [spec.id]: next }));
                    }}
                  />
                  <div className="tabular-nums flex justify-between text-[10.5px] text-[var(--ink-muted)]">
                    <span>{formatValue(min, { unit: spec.unit })}</span>
                    <span>{formatValue(max, { unit: spec.unit })}</span>
                  </div>
                </div>

                {spec.rationale && (
                  <p className="mt-2 text-[11.5px] leading-relaxed text-[var(--ink-secondary)]">
                    {spec.rationale}
                  </p>
                )}
                {spec.falsifier && (
                  <p className="mt-1 text-[11px] text-[var(--ink-tertiary)]">
                    <span className="font-medium text-[var(--assumption)]">风险与证伪：</span>
                    {spec.falsifier}
                  </p>
                )}
              </div>
            );
          })}
        </div>

        {/* Right: Clean KPI Sparkline Cards + Financial Charts + Summary Table */}
        <div className="flex-1 space-y-6 overflow-y-auto px-7 py-6">
          {heroEntry && (
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-12">
              {(() => {
                const [, heroOut] = heroEntry;
                const summary = readMetricSummary(heroOut);
                return (
                  <div className="md:col-span-5">
                    <SparklineCard
                      hero
                      label={heroOut.label}
                      periodTag={summary.periodLabel}
                      valueText={formatValue(summary.val, {
                        unit: heroOut.unit,
                        currency: heroOut.currency,
                        scale: heroOut.scale,
                        compact: heroOut.scale === 1,
                      })}
                      deltaText={summary.deltaText || activeScenarioLabel}
                      deltaPositive={summary.deltaPositive}
                      trendValues={summary.trend}
                    />
                  </div>
                );
              })()}

              <div className="grid grid-cols-2 gap-3.5 md:col-span-7">
                {supportEntries.map(([id, out]) => {
                  const summary = readMetricSummary(out);
                  return (
                    <SparklineCard
                      key={id}
                      label={out.label}
                      periodTag={summary.periodLabel}
                      valueText={formatValue(summary.val, {
                        unit: out.unit,
                        currency: out.currency,
                        scale: out.scale,
                        compact: out.scale === 1,
                      })}
                      deltaText={summary.deltaText}
                      deltaPositive={summary.deltaPositive}
                      trendValues={summary.trend}
                    />
                  );
                })}
              </div>
            </div>
          )}

          {/* Side-by-Side Scenario Comparison Matrix */}
          {compareMode && compareData && (
            <ChartCard
              title="多情景对比"
              subtitle="对比不同情景假设下的关键假设与核心产出差异"
              exportSlug={`${projectSlug}-${modelId}-compare`}
            >
              <div className="studio-table-region">
                <table className="studio-table">
                  <thead>
                    <tr>
                      <th>指标 / 假设</th>
                      {compareData.scenarios.map((sc, i) => (
                        <th key={i} data-numeric="true">
                          {sc.label}
                        </th>
                      ))}
                      <th data-numeric="true">较基准差额</th>
                    </tr>
                  </thead>
                  <tbody>
                    {compareData.assumption_differences.map((ad) => (
                      <tr key={`a-${ad.id}`}>
                        <th scope="row">
                          <span className="text-[var(--ink-secondary)]">{ad.label || ad.id}</span>
                        </th>
                        {ad.values.map((v, idx) => (
                          <td key={idx} data-numeric="true">
                            {formatValue(v, { unit: ad.unit, currency: ad.currency, scale: ad.scale })}
                          </td>
                        ))}
                        <td data-numeric="true" className="text-[var(--ink-tertiary)]">
                          {formatValue(ad.delta_from_first[ad.delta_from_first.length - 1], {
                            unit: ad.unit,
                            currency: ad.currency,
                            scale: ad.scale,
                            signed: true,
                          })}
                        </td>
                      </tr>
                    ))}
                    {visibleOutputs.map(([oid, out]) => {
                      const diff = compareData.output_differences[oid];
                      if (!diff) return null;
                      const targetP = firstForecastPeriod || focusPeriod;
                      type DiffVector = { values: Array<number | null>; delta_from_first: Array<number | null> };
                      const rowDiff: DiffVector | undefined = Array.isArray((diff as DiffVector).values)
                        ? (diff as DiffVector)
                        : targetP
                          ? (diff as Record<string, DiffVector>)[targetP]
                          : undefined;
                      if (!rowDiff) return null;
                      return (
                        <tr key={`o-${oid}`}>
                          <th scope="row">
                            <span className="font-semibold text-[var(--ink-primary)]">
                              {out.label} {targetP ? `(${targetP})` : ''}
                            </span>
                          </th>
                          {rowDiff.values.map((v, idx) => (
                            <td key={idx} data-numeric="true" className="font-semibold">
                              {formatValue(v, {
                                unit: out.unit,
                                currency: out.currency,
                                scale: out.scale,
                                compact: out.scale === 1,
                              })}
                            </td>
                          ))}
                          <td data-numeric="true" className="font-semibold text-[var(--accent)]">
                            {formatValue(rowDiff.delta_from_first[rowDiff.delta_from_first.length - 1], {
                              unit: out.unit,
                              currency: out.currency,
                              scale: out.scale,
                              compact: out.scale === 1,
                              signed: true,
                            })}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </ChartCard>
          )}

          {/* Primary Trajectory Chart */}
          {periods.length > 0 && primaryChartSeries.length > 0 && (
            <ChartCard
              title="核心财务预测"
              subtitle={`${activeScenarioLabel}${hasDirtyOverrides ? ' · 已调整参数' : ''}`}
              unitLabel={scaleSuffix(
                primaryChartOutputs[0]?.[1].scale,
                primaryChartOutputs[0]?.[1].currency,
                primaryChartOutputs[0]?.[1].unit,
              )}
              hasForecastSplit={Boolean(actualThrough)}
              badge={hasDirtyOverrides ? { label: '参数未保存', tone: 'pinned' } : undefined}
              exportSlug={`${projectSlug}-${modelId}-trajectory`}
            >
              <SeriesBarLineChart
                periods={periods}
                rows={primaryChartRows}
                xKey="period"
                series={primaryChartSeries}
                actualThrough={actualThrough}
                unit={primaryChartOutputs[0]?.[1].unit}
                currency={primaryChartOutputs[0]?.[1].currency}
                scale={primaryChartOutputs[0]?.[1].scale}
              />
            </ChartCard>
          )}

          {/* Waterfall Bridge */}
          {Object.entries(runData?.waterfall ?? {}).map(([nodeId, bridge]) => {
            const viewSpec = runData?.views.find(
              (v) => (v.chart_type || v.type) === 'waterfall' && v.node_id === nodeId,
            );
            const targetP = (viewSpec?.period_id as string | undefined) || firstForecastPeriod || focusPeriod;
            const periodBridge =
              bridge.periods.find((p) => p.period_id === targetP) ||
              bridge.periods[bridge.periods.length - 1];
            const nodeOut = runData?.outputs[nodeId];
            if (!periodBridge || periodBridge.start === null || periodBridge.end === null) return null;
            return (
              <ChartCard
                key={nodeId}
                title={String(viewSpec?.title || `${nodeOut?.label || nodeId} 构成拆解`)}
                subtitle={String(
                  viewSpec?.subtitle || (periodBridge.period_id ? `期间：${periodBridge.period_id}` : ''),
                )}
                unitLabel={scaleSuffix(nodeOut?.scale, nodeOut?.currency, nodeOut?.unit)}
                exportSlug={`${projectSlug}-${nodeId}-bridge`}
              >
                <WaterfallBridgeChart
                  start={periodBridge.start}
                  end={periodBridge.end}
                  steps={periodBridge.steps}
                  termLabels={termLabels}
                  endLabel={nodeOut?.label || '合计'}
                  isAdditiveFromZero={bridge.kind === 'sum'}
                  unit={nodeOut?.unit}
                  currency={nodeOut?.currency}
                  scale={nodeOut?.scale}
                />
              </ChartCard>
            );
          })}

          {/* 2D Sensitivity Matrix */}
          {runData?.sensitivity && (
            <ChartCard
              title={String(
                runData.views.find((v) => (v.chart_type || v.type) === 'sensitivity_heatmap')?.title ||
                  '敏感性分析',
              )}
              subtitle={`目标指标：${runData.outputs[runData.sensitivity.node_id]?.label || runData.sensitivity.node_id}${
                runData.sensitivity.period_id ? ` (${runData.sensitivity.period_id})` : ''
              }`}
              unitLabel={scaleSuffix(
                runData.outputs[runData.sensitivity.node_id]?.scale,
                runData.outputs[runData.sensitivity.node_id]?.currency,
                runData.outputs[runData.sensitivity.node_id]?.unit,
              )}
              exportSlug={`${projectSlug}-${modelId}-sensitivity`}
            >
              <SensitivityMatrixView
                sensitivity={runData.sensitivity}
                xLabel={
                  runData.assumption_specs[runData.sensitivity.x.assumption_id]?.label ||
                  runData.sensitivity.x.assumption_id
                }
                yLabel={
                  runData.assumption_specs[runData.sensitivity.y.assumption_id]?.label ||
                  runData.sensitivity.y.assumption_id
                }
                xUnit={runData.assumption_specs[runData.sensitivity.x.assumption_id]?.unit}
                yUnit={runData.assumption_specs[runData.sensitivity.y.assumption_id]?.unit}
                activeX={runData.assumptions[runData.sensitivity.x.assumption_id]}
                activeY={runData.assumptions[runData.sensitivity.y.assumption_id]}
                outputUnit={runData.outputs[runData.sensitivity.node_id]?.unit}
                outputCurrency={runData.outputs[runData.sensitivity.node_id]?.currency}
                outputScale={runData.outputs[runData.sensitivity.node_id]?.scale}
              />
            </ChartCard>
          )}

          {/* Clean Financial Summary Table (with optional formula toggle) */}
          <div
            className="studio-squircle rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5"
            style={{ boxShadow: 'var(--shadow-card)' }}
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-[14.5px] font-semibold text-[var(--ink-primary)]">
                预测明细表
              </h3>
              <Button
                variant="ghost"
                size="xs"
                icon={<Code2 className="h-3.5 w-3.5" />}
                onPress={() => setShowFormulas(!showFormulas)}
              >
                {showFormulas ? '隐藏公式' : '查看公式'}
              </Button>
            </div>

            <div className="studio-table-region">
              <table className="studio-table">
                <thead>
                  <tr>
                    <th>指标</th>
                    {showFormulas && <th>计算公式</th>}
                    {periods.length > 0 ? (
                      periods.map((p) => (
                        <th key={p} data-numeric="true">
                          {p}
                        </th>
                      ))
                    ) : (
                      <th data-numeric="true">测算值</th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {visibleOutputs.map(([id, out]) => (
                    <tr key={id}>
                      <th scope="row">
                        <div>{out.label}</div>
                        {scaleSuffix(out.scale, out.currency, out.unit) && (
                          <div className="text-[11px] font-normal text-[var(--ink-muted)]">
                            {scaleSuffix(out.scale, out.currency, out.unit)}
                          </div>
                        )}
                      </th>
                      {showFormulas && (
                        <td className="max-w-[340px] truncate font-mono text-[11.5px] text-[var(--ink-secondary)]">
                          {runData?.formulas[id]?.expression}
                        </td>
                      )}
                      {periods.length > 0 ? (
                        periods.map((p) => {
                          const cellVal =
                            typeof out.value === 'object' && out.value !== null
                              ? out.value[p]
                              : out.value;
                          return (
                            <td key={p} data-numeric="true">
                              {formatValue(cellVal, {
                                unit: out.unit,
                                currency: out.currency,
                                scale: out.scale,
                                compact: out.scale === 1,
                              })}
                            </td>
                          );
                        })
                      ) : (
                        <td data-numeric="true" className="font-semibold">
                          {formatValue(typeof out.value === 'number' ? out.value : null, {
                            unit: out.unit,
                            currency: out.currency,
                            scale: out.scale,
                            compact: out.scale === 1,
                          })}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      <StudioDialog
        open={pinOpen}
        onClose={() => setPinOpen(false)}
        title="保存结果快照"
        subtitle="保存当前假设与计算结果，便于在研究文稿中稳定引用"
      >
        <div className="space-y-4">
          <div>
            <label className="block text-[12.5px] font-medium text-[var(--ink-secondary)]">
              快照名称
            </label>
            <input
              type="text"
              value={snapshotId}
              onChange={(e) => setSnapshotId(e.target.value)}
              className="mt-1 w-full rounded-[7px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-[13px]"
            />
          </div>
          {snapshotId && (
            <div className="rounded-[7px] bg-[var(--bg-subtle)] p-3 font-mono text-[11.5px] text-[var(--ink-secondary)]">
              文稿内嵌引用代码：
              <div className="mt-1 select-all text-[var(--accent)]">
                {`::model-view{ref="snap:${modelId}/${snapshotId}#${heroEntry?.[0] || 'output'}"}`}
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onPress={() => setPinOpen(false)}>
              取消
            </Button>
            <Button variant="primary" onPress={handlePinSnapshot}>
              确认保存
            </Button>
          </div>
        </div>
      </StudioDialog>
    </div>
  );
}
