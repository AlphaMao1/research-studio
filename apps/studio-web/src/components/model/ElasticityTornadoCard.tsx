import { RiAlertLine, RiCrosshair2Line, RiRadarLine, RiShieldCheckLine } from '@remixicon/react';
import { cx } from '@/utils/cx';
import type {
  AssumptionSpec,
  ElasticityItem,
  ElasticityResult,
  ModelOutput,
} from '../../api/types';
import { formatValue, scaleSuffix } from '../../lib/format';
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
  { label: string; className: string }
> = {
  contested: {
    label: '存在争议',
    className: 'bg-rose-100 text-rose-700 dark:bg-rose-950/80 dark:text-rose-300',
  },
  weak: {
    label: '证据较弱',
    className: 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300',
  },
  partial: {
    label: '部分支撑',
    className: 'bg-background-secondary-default text-text-secondary',
  },
  strong: {
    label: '事实锚定',
    className: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300',
  },
};

export function ElasticityTornadoCard({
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
    <section className="rounded-3xl bg-background-secondary-default p-2">
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 pt-2 pb-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <RiRadarLine className="size-4 text-accent-600 dark:text-accent-400" />
          <h3 className="text-headline-semibold text-text-primary">单因素区间影响</h3>
          {fragileCount > 0 ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2.5 py-0.5 text-caption-2-semibold text-red-700 ring-1 ring-red-200/80 dark:bg-red-950/70 dark:text-red-200 dark:ring-red-800/70">
              <RiAlertLine className="size-3" />
              {fragileCount} 项优先核验假设
            </span>
          ) : (
            elasticity && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100/80 px-2.5 py-0.5 text-caption-2-medium text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300">
                <RiShieldCheckLine className="size-3" />
                当前高影响项证据较稳健
              </span>
            )
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="选择影响测算目标指标"
            value={activeTargetId}
            onChange={(e) => {
              const nextId = e.target.value;
              const nextOut = outputs[nextId];
              onChangeTarget(
                nextId,
                nextOut?.kind === 'series' ? activePeriod || periods[periods.length - 1] || '' : '',
              );
            }}
            className="h-7 rounded-xl border border-border-button-default bg-background-inner-default px-2.5 text-caption-1-medium text-text-primary shadow-2xs"
          >
            {quantTargets.map(([id, out]) => (
              <option key={id} value={id}>
                目标：{out.label}
              </option>
            ))}
          </select>

          {isSeriesTarget && (
            <select
              aria-label="选择影响测算期间"
              value={activePeriod}
              onChange={(e) => onChangeTarget(activeTargetId, e.target.value)}
              className="h-7 rounded-xl border border-border-button-default bg-background-inner-default px-2.5 text-caption-1-medium text-text-primary shadow-2xs"
            >
              {periods.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      <div className="rounded-2xl bg-background-inner-default p-4 shadow-card">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-caption-1-regular text-text-tertiary">
          <span>
            固定其余假设不变，逐一在各自区间上下沿测算对
            <strong className="mx-1 font-semibold text-text-primary">
              {activeTargetOut?.label || activeTargetId}
              {elasticity?.period_id ? ` (${elasticity.period_id})` : ''}
            </strong>
            的双向波动
          </span>
          {elasticity?.base_output !== null && elasticity?.base_output !== undefined && (
            <span className="tabular-nums text-caption-1-medium text-text-secondary">
              当前基准：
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
            正在测算单因素区间影响…
          </div>
        ) : items.length === 0 ? (
          <div className="py-5 text-center text-caption-1-regular text-text-tertiary">
            暂无可扫描的数值假设。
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
                      ? 'border-red-200/80 bg-red-50/35 dark:border-red-900/60 dark:bg-red-950/20'
                      : 'border-border-card-default/70 bg-background-secondary-default/35',
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      {item.impact_rank !== null && (
                        <span className="tabular-nums inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-background-inner-default text-[10.5px] font-semibold text-text-secondary shadow-2xs">
                          {item.impact_rank}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => onSelectAssumption(item.assumption_id)}
                        className="cursor-pointer truncate text-left text-body-2-semibold text-text-primary hover:text-accent-600 dark:hover:text-accent-400"
                      >
                        {item.label}
                      </button>
                      <span className={cx('rounded-full px-2 py-0.5 text-[11px] font-medium', ev.className)}>
                        {ev.label}
                      </span>
                      {priorityFragile && (
                        <span className="rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-semibold text-white dark:bg-red-500">
                          脆弱高影响
                        </span>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <span className="tabular-nums text-[11.5px] text-text-secondary">
                        {item.swing_abs !== null ? (
                          <>
                            波动幅度{' '}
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
                          '不可比'
                        )}
                      </span>
                      {priorityFragile && (
                        <Button
                          variant="secondary"
                          size="xs"
                          icon={<RiCrosshair2Line className="size-3" />}
                          onPress={() => onVerifyAssumption(item)}
                        >
                          围绕此项核验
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

                    <div className="tabular-nums text-left text-[11px] text-emerald-600 dark:text-emerald-400">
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
                      测试区间：
                      {formatValue(item.low_input, { unit: spec?.unit })} →{' '}
                      {formatValue(item.high_input, { unit: spec?.unit })}
                      {item.bounds_source === 'range_hint'
                        ? '（预设合理区间）'
                        : item.bounds_source === 'fallback_pct'
                          ? '（基准 ±10% 区间）'
                          : '（零基步长区间）'}
                    </span>
                    {item.status === 'partial' && (
                      <span className="text-amber-600 dark:text-amber-400">仅单侧可算</span>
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
}
