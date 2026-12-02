import { memo } from 'react';
import { RiAlertLine, RiCrosshair2Line, RiRadarLine, RiShieldCheckLine } from '@remixicon/react';
import { cx } from '@/utils/cx';
import type {
  AssumptionSpec,
  ElasticityItem,
  ElasticityResult,
  ModelOutput,
} from '../../api/types';
import { formatValue, scaleSuffix } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import { Button } from '../ui';

interface ElasticityTornadoCardProps {
  elasticity: ElasticityResult | null;
  loading: boolean;
  outputs: Record<string, ModelOutput>;
  assumptionSpecs: Record<string, AssumptionSpec>;
  periods: string[];
  selectedTargetId: string;
  selectedPeriodId: string;
  onChangeTarget: (nodeId: string, periodId: string) => void;
  onVerifyAssumption: (item: ElasticityItem) => void;
  onSelectAssumption: (assumptionId: string) => void;
}

const EVIDENCE_META: Record<
  ElasticityItem['evidence_tier'],
  { labelZh: string; labelEn: string; className: string }
> = {
  contested: {
    labelZh: '存在争议',
    labelEn: 'Contested',
    className: 'bg-rose-100 text-rose-700 dark:bg-rose-950/80 dark:text-rose-300',
  },
  weak: {
    labelZh: '证据较弱',
    labelEn: 'Weak Evidence',
    className: 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300',
  },
  partial: {
    labelZh: '部分支撑',
    labelEn: 'Partial',
    className: 'bg-background-secondary-default text-text-secondary',
  },
  strong: {
    labelZh: '事实锚定',
    labelEn: 'Fact-Bound',
    className: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300',
  },
};

export const ElasticityTornadoCard = memo(function ElasticityTornadoCard({
  elasticity,
  loading,
  outputs,
  assumptionSpecs,
  periods,
  selectedTargetId,
  selectedPeriodId,
  onChangeTarget,
  onVerifyAssumption,
  onSelectAssumption,
}: ElasticityTornadoCardProps) {
  const { tr } = useI18n();
  const quantTargets = Object.entries(outputs).filter(
    ([, out]) => out.kind !== 'qualitative' && out.chart_role !== 'hidden',
  );
  if (!quantTargets.length) return null;

  const activeTargetId = selectedTargetId || elasticity?.target_node_id || quantTargets[0][0];
  const activeTargetOut = outputs[activeTargetId];
  const isSeriesTarget = activeTargetOut?.kind === 'series' && periods.length > 0;
  const activePeriod = isSeriesTarget ? selectedPeriodId || elasticity?.period_id || periods[periods.length - 1] : '';

  const items = elasticity?.items ?? [];
  const isPriorityFragile = (item: ElasticityItem) =>
    item.fragile && ((item.impact_rank ?? 99) <= 3 || item.evidence_tier === 'contested');
  const fragileCount = items.filter(isPriorityFragile).length;
  const maxAbsDelta = items.reduce((acc, item) => {
    const low = item.delta_low !== null ? Math.abs(item.delta_low) : 0;
    const high = item.delta_high !== null ? Math.abs(item.delta_high) : 0;
    return Math.max(acc, low, high);
  }, 0);

  const unitLabel = scaleSuffix(elasticity?.scale, elasticity?.currency, elasticity?.unit);

  return (
    <section className="studio-card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-hairline)] px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <RiRadarLine className="size-4 text-accent-600 dark:text-accent-400" />
          <h3 className="text-headline-semibold text-text-primary">
            {tr('单因素区间影响', 'Single-Factor Range Impact')}
          </h3>
          {fragileCount > 0 ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-caption-2-semibold text-rose-700 ring-1 ring-rose-200/80 dark:bg-rose-950/70 dark:text-rose-200 dark:ring-rose-800/70">
              <RiAlertLine className="size-3" />
              {tr(`${fragileCount} 项优先核验假设`, `${fragileCount} fragile high-impact`)}
            </span>
          ) : (
            elasticity && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100/80 px-2.5 py-0.5 text-caption-2-medium text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300">
                <RiShieldCheckLine className="size-3" />
                {tr('当前高影响项证据较稳健', 'Top drivers well-supported')}
              </span>
            )
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="tornado-target-metric" className="sr-only">
            {tr('选择影响测算目标指标', 'Select target output metric')}
          </label>
          <select
            id="tornado-target-metric"
            name="elasticity_target"
            value={activeTargetId}
            onChange={(e) => {
              const nextId = e.target.value;
              const nextOut = outputs[nextId];
              onChangeTarget(
                nextId,
                nextOut?.kind === 'series' ? activePeriod || periods[periods.length - 1] || '' : '',
              );
            }}
            className="studio-select max-w-[260px]"
          >
            {quantTargets.map(([id, out]) => (
              <option key={id} value={id}>
                {tr('目标：', 'Target: ')}
                {out.label}
              </option>
            ))}
          </select>

          {isSeriesTarget && (
            <>
              <label htmlFor="tornado-target-period" className="sr-only">
                {tr('选择影响测算期间', 'Select target period')}
              </label>
              <select
                id="tornado-target-period"
                name="elasticity_period"
                value={activePeriod}
                onChange={(e) => onChangeTarget(activeTargetId, e.target.value)}
                className="studio-select"
              >
                {periods.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </>
          )}
        </div>
      </div>

      <div className="p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-caption-1-regular text-text-tertiary">
          <span>
            {tr('固定其余假设不变，逐一在各自区间上下沿测算对', 'Holding other drivers constant, sweeping each assumption range against')}
            <strong className="mx-1 font-semibold text-text-primary">
              {activeTargetOut?.label || activeTargetId}
              {elasticity?.period_id ? ` (${elasticity.period_id})` : ''}
            </strong>
            {tr('的双向波动', '')}
          </span>
          {elasticity?.base_output !== null && elasticity?.base_output !== undefined && (
            <span className="tabular-nums text-caption-1-medium text-text-secondary">
              {tr('当前基准：', 'Baseline: ')}
              <strong className="ms-1 text-text-primary">
                {formatValue(elasticity.base_output, {
                  unit: elasticity.unit,
                  currency: elasticity.currency,
                  scale: elasticity.scale,
                  compact: elasticity.scale === 1,
                })}
              </strong>
              {unitLabel ? ` ${unitLabel}` : ''}
            </span>
          )}
        </div>

        {loading && !elasticity ? (
          <div className="py-6 text-center text-caption-1-regular text-text-tertiary">
            {tr('正在测算单因素区间影响…', 'Scanning single-factor range impacts…')}
          </div>
        ) : items.length === 0 ? (
          <div className="py-5 text-center text-caption-1-regular text-text-tertiary">
            {tr('暂无可扫描的数值假设。', 'No numeric assumptions available to scan.')}
          </div>
        ) : (
          <div className="space-y-2.5">
            {items.map((item) => {
              const spec = assumptionSpecs[item.assumption_id];
              const ev = EVIDENCE_META[item.evidence_tier];
              const priorityFragile = isPriorityFragile(item);
              const negDelta = Math.min(item.delta_low ?? 0, item.delta_high ?? 0, 0);
              const posDelta = Math.max(item.delta_low ?? 0, item.delta_high ?? 0, 0);
              const leftPct = maxAbsDelta > 0 ? Math.min(100, (Math.abs(negDelta) / maxAbsDelta) * 100) : 0;
              const rightPct = maxAbsDelta > 0 ? Math.min(100, (posDelta / maxAbsDelta) * 100) : 0;

              return (
                <div
                  key={item.assumption_id}
                  className={cx(
                    'rounded-xl border px-3 py-2.5 transition-colors',
                    priorityFragile
                      ? 'border-rose-200/80 bg-rose-50/35 dark:border-rose-900/60 dark:bg-rose-950/20'
                      : 'border-[var(--border-card)] bg-background-secondary-default/35',
                  )}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                      {item.impact_rank !== null && (
                        <span className="tabular-nums inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-background-inner-default text-[10.5px] font-semibold text-text-secondary shadow-2xs">
                          {item.impact_rank}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => onSelectAssumption(item.assumption_id)}
                        className="cursor-pointer text-left text-body-2-semibold text-text-primary hover:text-accent-600 dark:hover:text-accent-400"
                      >
                        {item.label}
                      </button>
                      <span className={cx('rounded-full px-2 py-0.5 text-[11px] font-medium', ev.className)}>
                        {tr(ev.labelZh, ev.labelEn)}
                      </span>
                      {priorityFragile && (
                        <span className="rounded-full bg-rose-600 px-2 py-0.5 text-[11px] font-semibold text-white dark:bg-rose-400 dark:text-rose-950">
                          {tr('脆弱高影响', 'Fragile High-Impact')}
                        </span>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-2 pt-0.5">
                      <span className="tabular-nums text-[11.5px] text-text-secondary">
                        {item.swing_abs !== null ? (
                          <>
                            {tr('波动幅度 ', 'Swing ')}
                            <strong className="text-text-primary">
                              {formatValue(item.swing_abs, {
                                unit: elasticity?.unit,
                                currency: elasticity?.currency,
                                scale: elasticity?.scale,
                                compact: elasticity?.scale === 1,
                              })}
                            </strong>
                            {item.swing_pct !== null && (
                              <span className="ms-1 text-text-tertiary">
                                ({(item.swing_pct * 100).toFixed(1)}%)
                              </span>
                            )}
                          </>
                        ) : (
                          tr('不可比', 'N/A')
                        )}
                      </span>
                      {priorityFragile && (
                        <Button
                          variant="secondary"
                          size="xs"
                          icon={<RiCrosshair2Line className="size-3" />}
                          onPress={() => onVerifyAssumption(item)}
                        >
                          {tr('围绕此项核验', 'Verify Driver')}
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Diverging Tornado Bar */}
                  <div className="mt-2 grid grid-cols-[110px_1fr_110px] items-center gap-2.5">
                    <div className="tabular-nums text-right text-[11px] text-rose-600 dark:text-rose-400">
                      {negDelta < 0
                        ? formatValue(negDelta, {
                            unit: elasticity?.unit,
                            currency: elasticity?.currency,
                            scale: elasticity?.scale,
                            compact: elasticity?.scale === 1,
                            signed: true,
                          })
                        : '—'}
                    </div>

                    <div className="relative flex h-2.5 items-center rounded-full bg-background-secondary-default">
                      <div className="flex h-full w-1/2 justify-end overflow-hidden rounded-s-full">
                        <div
                          className="h-full rounded-s-full bg-rose-400/85 dark:bg-rose-500/80"
                          style={{ width: `${leftPct}%` }}
                        />
                      </div>
                      <div className="h-4 w-px shrink-0 bg-neutral-400/80 dark:bg-neutral-500" />
                      <div className="flex h-full w-1/2 justify-start overflow-hidden rounded-e-full">
                        <div
                          className="h-full rounded-e-full bg-emerald-500/85 dark:bg-emerald-400/80"
                          style={{ width: `${rightPct}%` }}
                        />
                      </div>
                    </div>

                    <div className="tabular-nums text-left text-[11px] text-emerald-700 dark:text-emerald-400">
                      {posDelta > 0
                        ? formatValue(posDelta, {
                            unit: elasticity?.unit,
                            currency: elasticity?.currency,
                            scale: elasticity?.scale,
                            compact: elasticity?.scale === 1,
                            signed: true,
                          })
                        : '—'}
                    </div>
                  </div>

                  <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-text-tertiary">
                    <span className="tabular-nums">
                      {tr('测试区间：', 'Tested range: ')}
                      {formatValue(item.low_input, { unit: spec?.unit })} →{' '}
                      {formatValue(item.high_input, { unit: spec?.unit })}
                      {item.bounds_source === 'range_hint'
                        ? tr('（预设合理区间）', ' (preset range)')
                        : item.bounds_source === 'fallback_pct'
                          ? tr('（基准 ±10% 区间）', ' (baseline ±10%)')
                          : tr('（零基步长区间）', ' (step range)')}
                    </span>
                    {item.status === 'partial' && (
                      <span className="text-amber-700 dark:text-amber-400">
                        {tr('仅单侧可算', 'One-sided only')}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
});
