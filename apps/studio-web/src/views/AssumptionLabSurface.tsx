import { useEffect, useMemo, useRef, useState } from 'react';
import { Button as AriaButton } from 'react-aria-components';
import {
  RiChatQuoteLine,
  RiCodeSSlashLine,
  RiCrosshair2Line,
  RiEqualizer2Line,
  RiGitBranchLine,
  RiInformationLine,
  RiPushpinLine,
  RiRestartLine,
} from '@remixicon/react';
import { Slider } from '@/components/base/slider/slider';
import { Tooltip, TooltipTrigger } from '@/components/base/tooltip/tooltip';
import { cx } from '@/utils/cx';
import { studioApi } from '../api/client';
import type { ModelCompareResult, ModelOutput, ModelRunResult, ProjectShow } from '../api/types';
import { formatValue, scaleSuffix, stanceBadgeMeta } from '../lib/format';
import { buildRsUri } from '../lib/rsLinks';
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
  externalModelId?: string | null;
  highlightedAssumptionId?: string | null;
  onPinToFocus?: (uri: string, label: string, quote?: string) => void;
  onAnnotateTarget?: (uri: string, label: string, quote?: string) => void;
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
  externalModelId,
  highlightedAssumptionId,
  onPinToFocus,
  onAnnotateTarget,
  onProjectMutated,
}: AssumptionLabSurfaceProps) {
  const { notify } = useStudioToast();
  const modelAssets = projectData.assets.models ?? [];
  const models = useMemo(() => modelAssets.filter((a) => a.kind === 'model'), [modelAssets]);

  const [modelId, setModelId] = useState('');
  const [scenarioId, setScenarioId] = useState('base');
  const [overrides, setOverrides] = useState<Record<string, number>>({});
  const [expandedNotes, setExpandedNotes] = useState<Record<string, boolean>>({});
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
    if (externalModelId && ids.includes(externalModelId)) {
      setModelId(externalModelId);
      return;
    }
    if (!modelId || !ids.includes(modelId)) {
      setModelId(ids[0] || '');
      setScenarioId('base');
      setOverrides({});
    }
  }, [models, modelId, externalModelId]);

  const scenariosForModel = useMemo(() => {
    const found = modelAssets
      .filter((a) => a.kind === 'scenario' && a.aid.startsWith(`models/${modelId}/scenarios/`))
      .map((a) => a.aid.split('/').pop()!.replace(/\.json$/, ''));
    return Array.from(new Set(['base', ...found]));
  }, [modelAssets, modelId]);

  const scenarioTitles = useMemo(() => {
    const map: Record<string, string> = { base: '基准情景' };
    for (const a of modelAssets) {
      if (a.kind === 'scenario' && a.aid.startsWith(`models/${modelId}/scenarios/`)) {
        const sid = a.aid.split('/').pop()!.replace(/\.json$/, '');
        map[sid] = shortScenarioLabel(sid, a.title ?? undefined);
      }
    }
    return map;
  }, [modelAssets, modelId]);

  const snapshotsForModel = useMemo(
    () =>
      modelAssets
        .filter((a) => a.kind === 'snapshot' && a.aid.startsWith(`models/${modelId}/snapshots/`))
        .map((a) => a.aid.split('/').pop()!.replace(/\.json$/, '')),
    [modelAssets, modelId],
  );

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
        <div className="max-w-md rounded-3xl bg-background-secondary-default p-2">
          <div className="rounded-2xl bg-background-inner-default p-7 text-center shadow-card">
            <RiEqualizer2Line className="mx-auto size-7 text-foreground-icon-tertiary" />
            <h3 className="mt-3 text-headline-semibold text-text-primary">
              暂无推演模型
            </h3>
            <p className="mt-1.5 text-body-2-regular leading-relaxed text-text-secondary">
              定性研究可直接在「研究」页记录文稿与对比表；需要测算经营驱动、市场空间或价格弹性时，再按需创建模型。
            </p>
          </div>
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
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 px-7 pt-1 pb-3">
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
              className="h-8 rounded-xl border border-border-button-default bg-background-primary-default px-3 text-caption-1-medium text-text-primary shadow-2xs"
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
              className="h-8 rounded-xl border border-border-button-default bg-background-primary-default px-3 text-caption-1-medium text-text-primary shadow-2xs"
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
              variant={compareMode ? 'tertiary' : 'secondary'}
              size="sm"
              icon={<RiGitBranchLine className="size-3.5" />}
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
                icon={<RiRestartLine className="size-3.5" />}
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
            icon={<RiPushpinLine className="size-3.5" />}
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
      <div className="flex min-h-0 flex-1 gap-6 overflow-hidden px-7 pb-6">
        {/* Left: BoardUI Soft Assumption Panel with Official Sliders & Progressive Disclosure */}
        <div className="w-[364px] shrink-0 overflow-y-auto rounded-3xl bg-background-secondary-default p-2.5">
          <div className="flex items-center justify-between px-2.5 pt-1.5 pb-2.5">
            <span className="text-caption-1-semibold text-text-secondary">
              关键假设 ({assumptionList.length})
            </span>
            {snapshotsForModel.length > 0 && (
              <span className="rounded-full bg-background-inner-default px-2 py-0.5 text-caption-2-medium text-text-tertiary shadow-2xs">
                已存快照 {snapshotsForModel.length}
              </span>
            )}
          </div>

          <div className="space-y-2.5">
            {runData?.narrative?.summary && (
              <div className="rounded-2xl bg-background-inner-default px-4 py-3 shadow-card">
                <div className="text-body-2-semibold text-text-primary">
                  {runData.narrative.title || activeScenarioLabel}
                </div>
                <p className="mt-1 text-caption-1-regular leading-relaxed text-text-secondary">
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
              const hasNote = Boolean(spec.rationale || spec.falsifier);
              const noteExpanded = Boolean(expandedNotes[spec.id]);
              const unitHint = scaleSuffix(spec.scale, spec.currency, spec.unit);

              const isHighlighted = highlightedAssumptionId === spec.id;
              const assumptionUri = buildRsUri(projectSlug, 'model', modelId, {
                fragment: `assumption=${spec.id}`,
              });

              return (
                <div
                  key={spec.id}
                  className={cx(
                    'rounded-2xl bg-background-inner-default p-3.5 shadow-card transition-all duration-150',
                    isHighlighted
                      ? 'ring-2 ring-accent-500/70'
                      : isOverridden && 'ring-1 ring-accent-500/50',
                  )}
                >
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-body-2-semibold text-text-primary">
                          {spec.label}
                        </span>
                        {hasNote && (
                          <TooltipTrigger delay={120}>
                            <AriaButton
                              aria-label={`查看 ${spec.label} 依据与风险说明`}
                              onPress={() =>
                                setExpandedNotes((prev) => ({
                                  ...prev,
                                  [spec.id]: !prev[spec.id],
                                }))
                              }
                              className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground-icon-tertiary transition-colors hover:bg-background-secondary-default hover:text-accent-600 focus-visible:ring-2 focus-visible:ring-border-focus-ring focus-visible:outline-none"
                            >
                              <RiInformationLine className="size-3.5" />
                            </AriaButton>
                            <Tooltip size="sm" className="max-w-[260px]">
                              <div className="space-y-1 leading-relaxed">
                                {spec.rationale && <div>{spec.rationale}</div>}
                                {spec.falsifier && (
                                  <div className="text-text-secondary">
                                    跟踪风险：{spec.falsifier}
                                  </div>
                                )}
                              </div>
                            </Tooltip>
                          </TooltipTrigger>
                        )}
                      </div>

                      <div className="mt-0.5 flex items-center gap-1.5 text-caption-2-regular text-text-tertiary">
                        <span
                          className="size-1.5 rounded-full"
                          style={{ backgroundColor: badge.dotColor }}
                        />
                        <span>{badge.label}</span>
                        {unitHint && <span>· {unitHint}</span>}
                        {onPinToFocus && (
                          <button
                            type="button"
                            onClick={() =>
                              onPinToFocus(assumptionUri, spec.label, spec.rationale || undefined)
                            }
                            title="将此假设加入协同焦点"
                            className="ms-1 inline-flex cursor-pointer items-center text-text-tertiary transition-colors hover:text-accent-600 dark:hover:text-accent-400"
                          >
                            <RiCrosshair2Line className="size-3.5" />
                          </button>
                        )}
                        {onAnnotateTarget && (
                          <button
                            type="button"
                            onClick={() =>
                              onAnnotateTarget(assumptionUri, spec.label, spec.rationale || undefined)
                            }
                            title="针对此假设写页边批注"
                            className="inline-flex cursor-pointer items-center text-text-tertiary transition-colors hover:text-text-primary"
                          >
                            <RiChatQuoteLine className="size-3.5" />
                          </button>
                        )}
                      </div>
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

                  {/* Official BoardUI Precision Slider */}
                  <div className="mt-1.5">
                    <Slider
                      showTooltip={false}
                      thumbLabel={spec.label}
                      minValue={min}
                      maxValue={max}
                      step={step}
                      value={currentVal}
                      onChange={(val) => setOverrides((prev) => ({ ...prev, [spec.id]: val }))}
                    />
                    <div className="tabular-nums -mt-1 flex justify-between text-[10.5px] text-text-tertiary">
                      <span>{formatValue(min, { unit: spec.unit })}</span>
                      <span>{formatValue(max, { unit: spec.unit })}</span>
                    </div>
                  </div>

                  {hasNote && noteExpanded && (
                    <div className="mt-2.5 space-y-1 rounded-xl bg-background-secondary-default/75 px-3 py-2 text-caption-1-regular leading-relaxed text-text-secondary">
                      {spec.rationale && <p>{spec.rationale}</p>}
                      {spec.falsifier && (
                        <p className="text-caption-2-regular text-text-tertiary">
                          <span className="font-semibold text-indigo-600 dark:text-indigo-400">
                            风险与证伪：
                          </span>
                          {spec.falsifier}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: KPI Sparkline Cards + Financial Charts + Summary Table */}
        <div className="@container min-w-0 flex-1 space-y-5 overflow-y-auto pe-1 pb-6">
          {heroEntry && (
            <div className="grid grid-cols-1 gap-3.5 @[820px]:grid-cols-12">
              {(() => {
                const [, heroOut] = heroEntry;
                const summary = readMetricSummary(heroOut);
                return (
                  <div className="@[820px]:col-span-5">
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

              <div className="grid grid-cols-1 gap-3.5 @[480px]:grid-cols-2 @[820px]:col-span-7">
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
                          <span className="text-text-secondary">{ad.label || ad.id}</span>
                        </th>
                        {ad.values.map((v, idx) => (
                          <td key={idx} data-numeric="true">
                            {formatValue(v, { unit: ad.unit, currency: ad.currency, scale: ad.scale })}
                          </td>
                        ))}
                        <td data-numeric="true" className="text-text-tertiary">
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
                            <span className="font-semibold text-text-primary">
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
                          <td data-numeric="true" className="font-semibold text-accent-600 dark:text-accent-400">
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

          {/* Clean Financial Summary Table */}
          <section className="rounded-3xl bg-background-secondary-default p-2">
            <div className="flex items-center justify-between px-3.5 pt-2.5 pb-3">
              <h3 className="text-headline-semibold text-text-primary">
                预测明细表
              </h3>
              <Button
                variant="secondary"
                size="xs"
                icon={<RiCodeSSlashLine className="size-3.5" />}
                onPress={() => setShowFormulas(!showFormulas)}
              >
                {showFormulas ? '隐藏公式' : '查看公式'}
              </Button>
            </div>

            <div className="rounded-2xl bg-background-inner-default p-3 shadow-card">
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
                            <div className="text-[11px] font-normal text-text-tertiary">
                              {scaleSuffix(out.scale, out.currency, out.unit)}
                            </div>
                          )}
                        </th>
                        {showFormulas && (
                          <td className="max-w-[340px] truncate font-mono text-[11.5px] text-text-secondary">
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
          </section>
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
            <label className="block text-caption-1-medium text-text-secondary">
              快照名称
            </label>
            <input
              type="text"
              value={snapshotId}
              onChange={(e) => setSnapshotId(e.target.value)}
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 font-mono text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none"
            />
          </div>
          {snapshotId && (
            <div className="rounded-xl bg-background-secondary-default p-3 font-mono text-[11.5px] text-text-secondary">
              文稿内嵌引用代码：
              <div className="mt-1 select-all text-accent-600 dark:text-accent-400">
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
