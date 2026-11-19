import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, GitCompareArrows, Pin, RotateCcw, SlidersHorizontal, Sparkles } from 'lucide-react';
import { studioApi } from '../api/client';
import type { ModelCompareResult, ModelOutput, ModelRunResult, ProjectShow } from '../api/types';
import { formatValue, scaleSuffix, stanceBadgeMeta } from '../lib/format';
import { ChartCard } from '../components/charts/ChartCard';
import { SensitivityMatrixView } from '../components/charts/SensitivityMatrixView';
import { SeriesBarLineChart, type SeriesItem } from '../components/charts/SeriesBarLineChart';
import { WaterfallBridgeChart } from '../components/charts/WaterfallBridgeChart';
import { StudioDialog } from '../components/ui/StudioDialog';

interface AssumptionLabSurfaceProps {
  projectSlug: string;
  projectData: ProjectShow;
  syncTick: number;
  onProjectMutated: () => void;
}

export function AssumptionLabSurface({
  projectSlug,
  projectData,
  syncTick,
  onProjectMutated,
}: AssumptionLabSurfaceProps) {
  const modelAssets = projectData.assets.models ?? [];
  const models = useMemo(() => modelAssets.filter((a) => a.kind === 'model'), [modelAssets]);

  const [modelId, setModelId] = useState('');
  const [scenarioId, setScenarioId] = useState('base');
  const [overrides, setOverrides] = useState<Record<string, number>>({});
  const [runData, setRunData] = useState<ModelRunResult | null>(null);
  const [compareMode, setCompareMode] = useState(false);
  const [compareData, setCompareData] = useState<ModelCompareResult | null>(null);
  const [pinOpen, setPinOpen] = useState(false);
  const [snapshotId, setSnapshotId] = useState('');
  const [pinSaved, setPinSaved] = useState(false);
  const [savingScenario, setSavingScenario] = useState(false);
  const [scenarioSaved, setScenarioSaved] = useState(false);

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

  const snapshotsForModel = useMemo(
    () =>
      modelAssets
        .filter((a) => a.kind === 'snapshot' && a.aid.startsWith(`models/${modelId}/snapshots/`))
        .map((a) => a.aid.split('/').pop()!.replace(/\.json$/, '')),
    [modelAssets, modelId],
  );

  // Execute deterministic model run (guarded by sequence ID to prevent slider race)
  useEffect(() => {
    if (!modelId) return;
    const seq = ++reqSeqRef.current;

    const timer = window.setTimeout(async () => {
      try {
        // First pass or re-run with waterfall + sensitivity hints from model views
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
      scenariosForModel.slice(0, 4);
    if (Object.keys(overrides).length > 0) {
      cases.splice(1, 0, {
        scenario_id: scenarioId,
        overrides,
        label: `${scenarioId} (当前试探)`,
      });
    }
    studioApi
      .compareModel(projectSlug, modelId, cases.slice(0, 4))
      .then((res) => setCompareData(res))
      .catch(() => {});
  }, [compareMode, projectSlug, modelId, scenariosForModel, scenarioId, overrides, syncTick]);

  const handlePersistOverridesToScenario = async () => {
    if (!modelId || !runData || !Object.keys(overrides).length) return;
    setSavingScenario(true);
    try {
      const aid = `models/${modelId}/scenarios/${scenarioId}.json`;
      let existing: Record<string, unknown> = {};
      let etag: string | null = null;
      try {
        const prev = await studioApi.getAsset<Record<string, unknown>>(projectSlug, aid);
        existing = prev.content;
        etag = prev.etag;
      } catch {}
      const merged = {
        ...existing,
        scenario_id: scenarioId,
        title: existing.title || scenarioId,
        overrides: { ...(runData.scenario_overrides ?? {}), ...overrides },
      };
      await studioApi.putAsset(projectSlug, aid, merged, etag);
      setOverrides({});
      setScenarioSaved(true);
      window.setTimeout(() => setScenarioSaved(false), 1600);
      onProjectMutated();
    } finally {
      setSavingScenario(false);
    }
  };

  const handlePinSnapshot = async () => {
    const clean = snapshotId.trim();
    if (!clean || !modelId) return;
    await studioApi.pinSnapshot(projectSlug, modelId, {
      snapshot_id: clean,
      scenario_id: scenarioId,
      overrides,
    });
    setPinSaved(true);
    window.setTimeout(() => {
      setPinSaved(false);
      setPinOpen(false);
      setSnapshotId('');
    }, 900);
    onProjectMutated();
  };

  if (!models.length) {
    return (
      <div className="flex h-full items-center justify-center p-10">
        <div className="max-w-md text-center">
          <SlidersHorizontal className="mx-auto h-7 w-7 text-[var(--ink-muted)]" />
          <h3 className="mt-3 text-[15px] font-semibold text-[var(--ink-primary)]">
            本项目尚未挂载经营推演模型
          </h3>
          <p className="mt-1.5 text-[13px] text-[var(--ink-secondary)]">
            研究项目无需强制建模即可独立在「研究主稿与图谱」沉淀文稿、对比表与图表；当需要推演行业空间、竞争博弈或经营驱动桥时，可在{' '}
            <code className="font-mono text-[12px]">models/&lt;model_id&gt;/model.json</code> 创建声明式模型。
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

  const readFocusNumber = (out: ModelOutput): { val: number | null; periodLabel: string | null } => {
    if (typeof out.value === 'number' || out.value === null) {
      return { val: out.value, periodLabel: null };
    }
    const p = firstForecastPeriod || focusPeriod;
    return { val: p ? (out.value[p] ?? null) : null, periodLabel: p };
  };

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

  //Term label lookup for Waterfall
  const termLabels = useMemo(() => {
    const map: Record<string, string> = {};
    for (const [id, out] of outputEntries) map[id] = out.label;
    for (const a of assumptionList) map[a.id] = a.label;
    return map;
  }, [outputEntries, assumptionList]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Top Scenario & Model Control Bar (Ghost toolbar pattern) */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6 py-3">
        <div className="flex flex-wrap items-center gap-3">
          {models.length > 1 && (
            <select
              value={modelId}
              onChange={(e) => {
                setModelId(e.target.value);
                setScenarioId('base');
                setOverrides({});
              }}
              aria-label="选择推演模型"
              className="rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[12.5px] font-medium"
            >
              {models.map((m) => {
                const id = m.aid.split('/')[1];
                return (
                  <option key={id} value={id}>
                    模型 · {id}
                  </option>
                );
              })}
            </select>
          )}

          <div role="group" aria-label="商业情景切换" className="inline-flex items-center gap-1">
            {scenariosForModel.map((sid) => {
              const active = scenarioId === sid && !compareMode;
              return (
                <button
                  key={sid}
                  type="button"
                  onClick={() => {
                    setCompareMode(false);
                    setScenarioId(sid);
                    setOverrides({});
                  }}
                  className={`rounded-[6px] px-3 py-1 text-[12.5px] font-medium transition-colors ${
                    active
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {sid === 'base' ? '基准情景 (base)' : sid}
                </button>
              );
            })}
          </div>

          {scenariosForModel.length >= 2 && (
            <button
              type="button"
              onClick={() => setCompareMode(!compareMode)}
              className={`inline-flex items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-[12.5px] font-medium transition-colors ${
                compareMode
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]'
              }`}
            >
              <GitCompareArrows className="h-3.5 w-3.5" />
              <span>多情景并列对比</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          {hasDirtyOverrides && (
            <>
              <button
                type="button"
                onClick={() => setOverrides({})}
                className="inline-flex items-center gap-1 rounded-[6px] px-2.5 py-1 text-[12px] text-[var(--ink-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>重置试探 ({Object.keys(overrides).length})</span>
              </button>
              <button
                type="button"
                disabled={savingScenario}
                onClick={handlePersistOverridesToScenario}
                className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2.5 py-1 text-[12px] font-medium text-[var(--accent)]"
              >
                {scenarioSaved ? <Check className="h-3.5 w-3.5" /> : null}
                <span>{scenarioSaved ? '已写入情景' : `写入 ${scenarioId}`}</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => {
              setSnapshotId(`snap_${scenarioId}_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`);
              setPinOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-[6px] bg-[var(--accent)] px-3 py-1 text-[12px] font-medium text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)]"
          >
            <Pin className="h-3.5 w-3.5" />
            <span>固化快照</span>
          </button>
        </div>
      </div>

      {/* Main Split Stage: Left Exogenous Assumptions Deck | Right Visual Derivation Canvas */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left: Exogenous Assumptions & Priors Controls */}
        <div className="w-[360px] shrink-0 space-y-3.5 overflow-y-auto border-r border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-semibold text-[var(--ink-secondary)]">
              外生假设与博弈条件 ({assumptionList.length})
            </span>
            {snapshotsForModel.length > 0 && (
              <span className="font-mono text-[11px] text-[var(--ink-tertiary)]">
                已固化 {snapshotsForModel.length} 份快照
              </span>
            )}
          </div>

          {runData?.narrative?.summary && (
            <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 text-[12.5px]">
              <div className="font-semibold text-[var(--ink-primary)]">
                {runData.narrative.title || `情景说明 · ${scenarioId}`}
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
                className={`rounded-[10px] border p-3.5 transition-colors ${
                  isOverridden
                    ? 'border-[var(--accent)]/60 bg-[var(--bg-surface)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)]'
                }`}
                style={{ boxShadow: 'var(--shadow-card)' }}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <label
                      htmlFor={sliderId}
                      className="block text-[13px] font-semibold text-[var(--ink-primary)]"
                    >
                      {spec.label}
                    </label>
                    <span className="mt-0.5 inline-flex items-center gap-1.5 text-[11px] text-[var(--ink-tertiary)]">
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

                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      step={step}
                      value={currentVal}
                      aria-label={`${spec.label} 数值输入`}
                      onChange={(e) => {
                        const next = Number(e.target.value);
                        if (!Number.isNaN(next)) {
                          setOverrides((prev) => ({ ...prev, [spec.id]: next }));
                        }
                      }}
                      className="tabular-nums w-[82px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-1 text-right text-[13px] font-semibold text-[var(--ink-primary)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>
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
                    <span className="font-medium text-[var(--assumption)]">证伪观察：</span>
                    {spec.falsifier}
                  </p>
                )}
              </div>
            );
          })}
        </div>

        {/* Right: Derivation Output Hierarchy, Visual Charts & Formula Audit */}
        <div className="flex-1 space-y-6 overflow-y-auto px-7 py-6">
          {/* Signal-to-Noise Metric Hierarchy: 1 Hero Accent Metric + Supporting Cards */}
          {heroEntry && (
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-12">
              {(() => {
                const [heroId, heroOut] = heroEntry;
                const { val, periodLabel } = readFocusNumber(heroOut);
                return (
                  <div
                    key={heroId}
                    className="rounded-[10px] border border-[var(--accent)]/25 bg-[var(--accent-soft)] p-4 md:col-span-5"
                  >
                    <div className="flex items-center justify-between text-[12.5px] font-medium text-[var(--accent)]">
                      <span className="inline-flex items-center gap-1.5">
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>{heroOut.label}</span>
                      </span>
                      {periodLabel && <span className="font-mono text-[11.5px]">{periodLabel}</span>}
                    </div>
                    <div className="tabular-nums mt-2 text-[32px] font-bold leading-none tracking-[-0.025em] text-[var(--accent)]">
                      {formatValue(val, {
                        unit: heroOut.unit,
                        currency: heroOut.currency,
                        scale: heroOut.scale,
                        compact: heroOut.scale === 1,
                      })}
                    </div>
                    <div className="mt-2 font-mono text-[11px] text-[var(--ink-secondary)]">
                      = {runData?.formulas[heroId]?.expression}
                    </div>
                  </div>
                );
              })()}

              <div className="grid grid-cols-2 gap-3.5 md:col-span-7">
                {supportEntries.map(([id, out]) => {
                  const { val, periodLabel } = readFocusNumber(out);
                  return (
                    <div
                      key={id}
                      className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4"
                      style={{ boxShadow: 'var(--shadow-card)' }}
                    >
                      <div className="flex items-center justify-between text-[12px] font-medium text-[var(--ink-secondary)]">
                        <span className="truncate">{out.label}</span>
                        {periodLabel && (
                          <span className="font-mono text-[11px] text-[var(--ink-muted)]">{periodLabel}</span>
                        )}
                      </div>
                      <div className="tabular-nums mt-1.5 text-[24px] font-bold leading-tight tracking-[-0.02em] text-[var(--ink-primary)]">
                        {formatValue(val, {
                          unit: out.unit,
                          currency: out.currency,
                          scale: out.scale,
                          compact: out.scale === 1,
                        })}
                      </div>
                      <div className="mt-1 truncate font-mono text-[10.5px] text-[var(--ink-muted)]">
                        {runData?.formulas[id]?.expression}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Side-by-Side Scenario Comparison Matrix when toggled */}
          {compareMode && compareData && (
            <ChartCard
              title="多商业情景并列对照"
              subtitle="同一组清洁底表输入下，不同外生假设组合的传导结果与差额"
              badge={{ label: `${compareData.scenarios.length} 组情景`, tone: 'live' }}
            >
              <div className="overflow-x-auto">
                <table className="studio-table">
                  <thead>
                    <tr>
                      <th>假设 / 核心输出</th>
                      {compareData.scenarios.map((s, idx) => (
                        <th key={`${s.scenario_id}-${idx}`} data-numeric="true">
                          {s.label}
                        </th>
                      ))}
                      <th data-numeric="true">末组较基准差额</th>
                    </tr>
                  </thead>
                  <tbody>
                    {compareData.assumption_differences.map((ad) => (
                      <tr key={`a-${ad.id}`}>
                        <th scope="row">
                          <span className="text-[var(--ink-secondary)]">[假设] {ad.label || ad.id}</span>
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
                    {outputEntries.map(([oid, out]) => {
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

          {/* Primary Trajectory Chart (when time-series calendar exists) */}
          {periods.length > 0 && primaryChartSeries.length > 0 && (
            <ChartCard
              title="核心经营指标实绩与多期推演轨迹"
              subtitle={`当前情景：${scenarioId}${hasDirtyOverrides ? '（含实时试探参数）' : ''}`}
              unitLabel={scaleSuffix(
                primaryChartOutputs[0]?.[1].scale,
                primaryChartOutputs[0]?.[1].currency,
                primaryChartOutputs[0]?.[1].unit,
              )}
              hasForecastSplit={Boolean(actualThrough)}
              badge={{ label: hasDirtyOverrides ? '实时调参预览' : `情景 · ${scenarioId}`, tone: 'live' }}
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

          {/* Waterfall Driver Decomposition Bridge */}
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
                title={String(viewSpec?.title || `${nodeOut?.label || nodeId} 经营驱动拆解桥`)}
                subtitle={String(
                  viewSpec?.subtitle || (periodBridge.period_id ? `拆解期间：${periodBridge.period_id}` : '结构传导拆解'),
                )}
                unitLabel={scaleSuffix(nodeOut?.scale, nodeOut?.currency, nodeOut?.unit)}
                exportSlug={`${projectSlug}-${nodeId}-bridge`}
              >
                <WaterfallBridgeChart
                  start={periodBridge.start}
                  end={periodBridge.end}
                  steps={periodBridge.steps}
                  termLabels={termLabels}
                  endLabel={nodeOut?.label || '合计结果'}
                  isAdditiveFromZero={bridge.kind === 'sum'}
                  unit={nodeOut?.unit}
                  currency={nodeOut?.currency}
                  scale={nodeOut?.scale}
                />
              </ChartCard>
            );
          })}

          {/* 2D Sensitivity / Game-Theory Matrix */}
          {runData?.sensitivity && (
            <ChartCard
              title={
                String(
                  runData.views.find((v) => (v.chart_type || v.type) === 'sensitivity_heatmap')?.title ||
                    '双变量弹性与博弈敏感性矩阵',
                )
              }
              subtitle={`目标输出：${runData.outputs[runData.sensitivity.node_id]?.label || runData.sensitivity.node_id}${
                runData.sensitivity.period_id ? ` (${runData.sensitivity.period_id})` : ''
              } · 高亮框为当前参数落点`}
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

          {/* Full Transparent Formula & Output Ledger */}
          <div
            className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5"
            style={{ boxShadow: 'var(--shadow-card)' }}
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-[14px] font-semibold text-[var(--ink-primary)]">
                确定性推导公式与输出全表（人可逐行复算）
              </h3>
              <span className="font-mono text-[11px] text-[var(--ink-muted)]">
                run:{runData?.run_id.slice(0, 8)}
              </span>
            </div>

            <div className="studio-table-region">
              <table className="studio-table">
                <thead>
                  <tr>
                    <th>节点指标</th>
                    <th>声明式计算公式</th>
                    {periods.length > 0 ? (
                      periods.map((p) => (
                        <th key={p} data-numeric="true">
                          {p}
                        </th>
                      ))
                    ) : (
                      <th data-numeric="true">计算结果</th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {outputEntries.map(([id, out]) => (
                    <tr key={id}>
                      <th scope="row">
                        <div>{out.label}</div>
                        <div className="font-mono text-[10.5px] font-normal text-[var(--ink-muted)]">
                          {id} {scaleSuffix(out.scale, out.currency, out.unit) ? `(${scaleSuffix(out.scale, out.currency, out.unit)})` : ''}
                        </div>
                      </th>
                      <td className="font-mono text-[12px] text-[var(--ink-secondary)]">
                        {runData?.formulas[id]?.expression}
                      </td>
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

            {(runData?.diagnostics.length ?? 0) > 0 && (
              <div className="mt-3 rounded-[8px] bg-[var(--assumption-soft)] p-3 text-[12px] text-[var(--ink-primary)]">
                <div className="font-semibold text-[var(--assumption)]">
                  模型诊断提示 ({runData!.diagnostics.length})
                </div>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[var(--ink-secondary)]">
                  {runData!.diagnostics.map((d, idx) => (
                    <li key={idx} className="font-mono text-[11.5px]">
                      {d.code}
                      {d.node_id ? ` · node=${d.node_id}` : ''}
                      {d.period_id ? ` · period=${d.period_id}` : ''}
                      {d.detail ? ` (${d.detail})` : ''}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      </div>

      <StudioDialog
        open={pinOpen}
        onClose={() => setPinOpen(false)}
        title="固化不可变计算快照 (Pin Snapshot)"
        subtitle="将当前情景参数、底表数据版本哈希与输出切片永久固化到 models/snapshots/，供研究正文稳定引用，后续调参不会篡改历史结论"
      >
        <div className="space-y-4">
          <div>
            <label className="block text-[12.5px] font-medium text-[var(--ink-secondary)]">
              快照标识 (Snapshot ID)
            </label>
            <input
              type="text"
              value={snapshotId}
              onChange={(e) => setSnapshotId(e.target.value)}
              className="mt-1 w-full rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-[13px]"
            />
          </div>
          {snapshotId && (
            <div className="rounded-[6px] bg-[var(--bg-subtle)] p-3 font-mono text-[11.5px] text-[var(--ink-secondary)]">
              正文引用语法：
              <div className="mt-1 select-all text-[var(--accent)]">
                {`::model-view{ref="snap:${modelId}/${snapshotId}#${heroEntry?.[0] || 'output'}"}`}
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setPinOpen(false)}
              className="rounded-[6px] px-3 py-1.5 text-[13px] text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)]"
            >
              取消
            </button>
            <button
              type="button"
              onClick={handlePinSnapshot}
              className="inline-flex items-center gap-1.5 rounded-[6px] bg-[var(--accent)] px-4 py-1.5 text-[13px] font-medium text-[var(--accent-contrast)]"
            >
              {pinSaved ? <Check className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
              <span>{pinSaved ? '快照已固化' : '确认固化'}</span>
            </button>
          </div>
        </div>
      </StudioDialog>
    </div>
  );
}
