import { memo } from 'react';
import { RiCodeSSlashLine } from '@remixicon/react';
import type {
  BeliefItem,
  ElasticityItem,
  ModelCompareResult,
  ModelRunResult,
} from '../../../api/types';
import { formatValue, scaleSuffix } from '../../../lib/format';
import { useI18n } from '../../../lib/i18n';
import {
  readMetricSummary,
  summarizeFormulaSpec,
  type DerivedModelView,
  type HeroSpectrumStop,
} from '../../../lib/modelView';
import {
  ChartCard,
  SensitivityMatrixView,
  SeriesBarLineChart,
  SparklineCard,
  WaterfallBridgeChart,
} from '../../charts';
import { CausalMechanismGraph } from '../CausalMechanismGraph';
import { ElasticityTornadoCard } from '../ElasticityTornadoCard';
import {
  CoreToOptionBridgeCard,
  isOptionPricingModel,
  OptionPricingDecisionStage,
} from './OptionPricingDecisionStage';
import { Button } from '../../ui';

export interface ModelLabRightStageProps {
  projectSlug: string;
  modelId: string;
  coreModelId?: string | null;
  optionModelId?: string | null;
  runData: ModelRunResult | null;
  overrides?: Record<string, number>;
  derived: DerivedModelView;
  heroSpectrum: HeroSpectrumStop[] | undefined;
  activeScenarioLabel: string;
  hasDirtyOverrides: boolean;
  beliefsById: Map<string, BeliefItem>;
  selectedGraphNodeId: string | null;
  elasticityLoading: boolean;
  elasticityTargetId: string;
  elasticityPeriodId: string;
  compareMode: boolean;
  compareData: ModelCompareResult | null;
  showFormulas: boolean;
  onSelectModel?: (modelId: string) => void;
  onOverrideChange?: (assumptionId: string, next: number) => void;
  onSelectGraphNode: (nodeId: string | null) => void;
  onToggleFormulas: () => void;
  onChangeElasticityTarget: (nodeId: string, periodId: string) => void;
  onVerifyFragileAssumption: (item: ElasticityItem) => void;
  onEditQualitativeNode: (nodeId: string) => void;
  onEditAssumption: (assumptionId: string) => void;
  onPinToFocus?: (uri: string, label: string, quote?: string) => void;
  onAnnotateTarget?: (uri: string, label: string, quote?: string) => void;
  onNavigateRsUri?: (uri: string) => void;
}

export const ModelLabRightStage = memo(function ModelLabRightStage({
  projectSlug,
  modelId,
  coreModelId,
  optionModelId,
  runData,
  overrides = {},
  derived,
  heroSpectrum,
  activeScenarioLabel,
  hasDirtyOverrides,
  beliefsById,
  selectedGraphNodeId,
  elasticityLoading,
  elasticityTargetId,
  elasticityPeriodId,
  compareMode,
  compareData,
  showFormulas,
  onSelectModel,
  onOverrideChange,
  onSelectGraphNode,
  onToggleFormulas,
  onChangeElasticityTarget,
  onVerifyFragileAssumption,
  onEditQualitativeNode,
  onEditAssumption,
  onPinToFocus,
  onAnnotateTarget,
  onNavigateRsUri,
}: ModelLabRightStageProps) {
  const { locale, tr } = useI18n();
  const {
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
    fragileAssumptionIds,
    termLabels,
  } = derived;
  const targetPeriod = firstForecastPeriod || focusPeriod;
  const optionPricingActive = isOptionPricingModel(runData);

  return (
    <div className="studio-scroll @container min-w-0 flex-1 space-y-5 overflow-y-auto pe-1 pb-6">
      {optionPricingActive && runData && onOverrideChange ? (
        <OptionPricingDecisionStage
          projectSlug={projectSlug}
          runData={runData}
          overrides={overrides}
          beliefsById={beliefsById}
          coreModelId={coreModelId}
          onOverrideChange={onOverrideChange}
          onSelectModel={onSelectModel}
          onNavigateRsUri={onNavigateRsUri}
        />
      ) : heroEntry ? (
        <div className="grid grid-cols-1 gap-3.5 @[820px]:grid-cols-12">
          {(() => {
            const [, heroOut] = heroEntry;
            const summary = readMetricSummary(heroOut, periods, targetPeriod, locale);
            const baseStop = heroSpectrum?.[0];
            const baseCaseStop =
              heroSpectrum?.find((s) => s.id === 'base' || /base|基准/i.test(s.label)) ?? baseStop;
            let heroDeltaText = summary.deltaText || activeScenarioLabel;
            let heroDeltaPos = summary.deltaPositive;
            if (
              !summary.deltaText &&
              typeof summary.val === 'number' &&
              baseCaseStop &&
              Math.abs(summary.val - baseCaseStop.value) > 1e-6 &&
              baseCaseStop.value !== 0
            ) {
              const pct =
                ((summary.val - baseCaseStop.value) / Math.abs(baseCaseStop.value)) * 100;
              heroDeltaPos = pct >= 0;
              heroDeltaText = `${tr('较基准 ', 'vs Base ')}${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
            }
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
                  currentValue={summary.val}
                  scenarioSpectrum={heroSpectrum}
                  deltaText={heroDeltaText}
                  deltaPositive={heroDeltaPos}
                  trendValues={summary.trend}
                />
              </div>
            );
          })()}

          <div className="grid grid-cols-1 gap-3.5 @[480px]:grid-cols-2 @[820px]:col-span-7">
            {supportEntries.map(([id, out]) => {
              const summary = readMetricSummary(out, periods, targetPeriod, locale);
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
      ) : null}

      {!optionPricingActive && optionModelId && onSelectModel && (
        <CoreToOptionBridgeCard
          qualitativeNodes={qualitativeNodes}
          optionModelId={optionModelId}
          onSelectModel={onSelectModel}
        />
      )}

      {runData?.graph && (
        <CausalMechanismGraph
          projectSlug={projectSlug}
          modelId={modelId}
          runData={runData}
          beliefsById={beliefsById}
          fragileAssumptionIds={fragileAssumptionIds}
          selectedNodeId={selectedGraphNodeId}
          onSelectNode={onSelectGraphNode}
          onPinToFocus={onPinToFocus}
          onAnnotateTarget={onAnnotateTarget}
          onNavigateRsUri={onNavigateRsUri}
          onEditQualitativeNode={onEditQualitativeNode}
          onEditAssumption={onEditAssumption}
        />
      )}

      {runData && (
        <ElasticityTornadoCard
          elasticity={runData.elasticity ?? null}
          loading={elasticityLoading}
          outputs={runData.outputs}
          assumptionSpecs={runData.assumption_specs}
          periods={periods}
          selectedTargetId={elasticityTargetId}
          selectedPeriodId={elasticityPeriodId}
          onChangeTarget={onChangeElasticityTarget}
          onVerifyAssumption={onVerifyFragileAssumption}
          onSelectAssumption={onSelectGraphNode}
        />
      )}

      {compareMode && compareData && (
        <ChartCard
          title={tr('多情景对比', 'Scenario Comparison')}
          subtitle={tr(
            '对比不同情景假设下的关键假设与核心产出差异',
            'Side-by-side assumption and output deltas across scenarios',
          )}
          exportSlug={`${projectSlug}-${modelId}-compare`}
        >
          <div className="studio-table-region">
            <table className="studio-table">
              <thead>
                <tr>
                  <th>{tr('指标 / 假设', 'Metric / Driver')}</th>
                  {compareData.scenarios.map((sc, i) => (
                    <th key={i} data-numeric="true">
                      {sc.label}
                    </th>
                  ))}
                  <th data-numeric="true">{tr('较基准差额', 'Δ vs Base')}</th>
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
                  type DiffVector = {
                    values: Array<number | null>;
                    delta_from_first: Array<number | null>;
                  };
                  const rowDiff: DiffVector | undefined = Array.isArray((diff as DiffVector).values)
                    ? (diff as DiffVector)
                    : targetPeriod
                      ? (diff as Record<string, DiffVector>)[targetPeriod]
                      : undefined;
                  if (!rowDiff) return null;
                  return (
                    <tr key={`o-${oid}`}>
                      <th scope="row">
                        <span className="font-semibold text-text-primary">
                          {out.label} {targetPeriod ? `(${targetPeriod})` : ''}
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
                      <td
                        data-numeric="true"
                        className="font-semibold text-accent-600 dark:text-accent-400"
                      >
                        {formatValue(
                          rowDiff.delta_from_first[rowDiff.delta_from_first.length - 1],
                          {
                            unit: out.unit,
                            currency: out.currency,
                            scale: out.scale,
                            compact: out.scale === 1,
                            signed: true,
                          },
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </ChartCard>
      )}

      {periods.length > 0 && primaryChartSeries.length > 0 && (
        <ChartCard
          title={tr('核心财务预测', 'Core Financial Trajectory')}
          subtitle={`${activeScenarioLabel}${hasDirtyOverrides ? tr(' · 已调整参数', ' · Modified') : ''}`}
          unitLabel={scaleSuffix(
            primaryChartOutputs[0]?.[1].scale,
            primaryChartOutputs[0]?.[1].currency,
            primaryChartOutputs[0]?.[1].unit,
          )}
          hasForecastSplit={Boolean(actualThrough)}
          badge={
            hasDirtyOverrides
              ? { label: tr('参数未保存', 'Unsaved Overrides'), tone: 'pinned' }
              : undefined
          }
          exportSlug={`${projectSlug}-${modelId}-trajectory`}
        >
          <SeriesBarLineChart
            periods={periods}
            rows={primaryChartRows}
            xKey="period"
            series={primaryChartSeries}
            actualThrough={actualThrough ?? undefined}
            unit={primaryChartOutputs[0]?.[1].unit}
            currency={primaryChartOutputs[0]?.[1].currency}
            scale={primaryChartOutputs[0]?.[1].scale}
          />
        </ChartCard>
      )}

      {Object.entries(runData?.waterfall ?? {}).map(([nodeId, bridge]) => {
        const viewSpec = runData?.views.find(
          (v) => (v.chart_type || v.type) === 'waterfall' && v.node_id === nodeId,
        );
        const targetP = (viewSpec?.period_id as string | undefined) || targetPeriod;
        const periodBridge =
          bridge.periods.find((p) => p.period_id === targetP && p.start !== null) ||
          [...bridge.periods].reverse().find((p) => p.start !== null && p.end !== null);
        const nodeOut = runData?.outputs[nodeId];
        if (!periodBridge || periodBridge.start === null || periodBridge.end === null) return null;
        return (
          <ChartCard
            key={nodeId}
            title={String(
              viewSpec?.title || `${nodeOut?.label || nodeId} ${tr('构成拆解', 'Bridge')}`,
            )}
            subtitle={String(
              viewSpec?.subtitle ||
                (periodBridge.period_id ? `${tr('期间：', 'Period: ')}${periodBridge.period_id}` : ''),
            )}
            unitLabel={scaleSuffix(nodeOut?.scale, nodeOut?.currency, nodeOut?.unit)}
            exportSlug={`${projectSlug}-${nodeId}-bridge`}
          >
            <WaterfallBridgeChart
              start={periodBridge.start}
              end={periodBridge.end}
              steps={periodBridge.steps}
              termLabels={termLabels}
              endLabel={nodeOut?.label || tr('合计', 'Total')}
              isAdditiveFromZero={(periodBridge.kind ?? bridge.kind) === 'sum'}
              unit={nodeOut?.unit}
              currency={nodeOut?.currency}
              scale={nodeOut?.scale}
            />
          </ChartCard>
        );
      })}

      {runData?.sensitivity && (
        <ChartCard
          title={String(
            runData.views.find((v) => (v.chart_type || v.type) === 'sensitivity_heatmap')?.title ||
              tr('敏感性分析', '2D Sensitivity Matrix'),
          )}
          subtitle={`${tr('目标指标：', 'Target: ')}${
            runData.outputs[runData.sensitivity.node_id]?.label || runData.sensitivity.node_id
          }${runData.sensitivity.period_id ? ` (${runData.sensitivity.period_id})` : ''}`}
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

      <section className="studio-card overflow-hidden">
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-3.5">
          <h3 className="text-headline-semibold text-text-primary">
            {tr('预测明细表', 'Projection Schedule')}
          </h3>
          <Button
            variant="secondary"
            size="xs"
            icon={<RiCodeSSlashLine className="size-3.5" />}
            onPress={onToggleFormulas}
          >
            {showFormulas ? tr('隐藏公式', 'Hide Formulas') : tr('查看公式', 'Show Formulas')}
          </Button>
        </div>

        <div className="p-4">
          <div className="studio-table-region">
            <table className="studio-table">
              <thead>
                <tr>
                  <th>{tr('指标', 'Line Item')}</th>
                  {showFormulas && <th>{tr('计算公式', 'Formula')}</th>}
                  {periods.length > 0 ? (
                    periods.map((p) => (
                      <th key={p} data-numeric="true">
                        {p}
                      </th>
                    ))
                  ) : (
                    <th data-numeric="true">{tr('测算值', 'Value')}</th>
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
                        {summarizeFormulaSpec(runData?.formulas[id], locale)}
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
  );
});
