import { useId } from 'react';
import {
  RiAddCircleLine,
  RiAlertLine,
  RiEditCircleLine,
  RiGitBranchLine,
  RiIndeterminateCircleLine,
  RiInformationLine,
} from '@remixicon/react';
import { cx } from '@/utils/cx';
import type { ModelDiffResult, ModelSectionDiff, OutputDeltaEntry } from '../../api/types';
import { formatValue } from '../../lib/format';
import { trLocale, useI18n, type Locale } from '../../lib/i18n';

interface ModelDiffPanelProps {
  diff: ModelDiffResult;
  changeSummary?: string;
  compact?: boolean;
  labelMap?: Record<string, string>;
  scenarioOptions?: Array<{ id: string; label: string }>;
  onSelectScenario?: (scenarioId: string) => void;
}

const SECTION_LABELS: Array<{ key: keyof Pick<ModelDiffResult['structure'], 'assumptions' | 'nodes' | 'inputs' | 'views' | 'checks'>; labelZh: string; labelEn: string }> = [
  { key: 'assumptions', labelZh: '关键假设', labelEn: 'Key Assumptions' },
  { key: 'nodes', labelZh: '因果节点与定性骨架', labelEn: 'Causal Nodes & Qualitative Skeleton' },
  { key: 'inputs', labelZh: '底表输入绑定', labelEn: 'Base Table Bindings' },
  { key: 'views', labelZh: '图表视图', labelEn: 'Chart Views' },
  { key: 'checks', labelZh: '一致性校验', labelEn: 'Consistency Checks' },
];

const FIELD_LABELS: Record<string, [string, string]> = {
  label: ['名称', 'Label'],
  default_value: ['默认值', 'Default'],
  expression: ['通用公式', 'Expression'],
  actuals: ['实绩期公式', 'Actuals Formula'],
  forecast: ['预测期公式', 'Forecast Formula'],
  period_expressions: ['分期公式', 'Period Overrides'],
  mechanism: ['因果机制', 'Mechanism'],
  rationale: ['逻辑依据', 'Rationale'],
  falsifier: ['证伪条件', 'Falsifier'],
  open_question: ['待量化问题', 'Open Question'],
  belief_refs: ['关联判断', 'Linked Beliefs'],
  source_refs: ['证据来源', 'Sources'],
  stance_kind: ['假设性质', 'Stance'],
  range_hint: ['合理区间', 'Range Hint'],
  depends_on: ['上游依赖', 'Depends On'],
  affects: ['影响目标', 'Affects'],
  kind: ['节点形态', 'Node Kind'],
  unit: ['单位', 'Unit'],
  currency: ['币种', 'Currency'],
  scale: ['量级', 'Scale'],
};

const DIAG_CODE_LABELS: Record<string, [string, string]> = {
  cycle_detected: ['公式存在循环依赖', 'Circular dependency detected'],
  unknown_identifier: ['公式引用了未定义变量', 'Unknown identifier in formula'],
  unit_mismatch: ['单位量纲不一致', 'Unit mismatch'],
  currency_mismatch: ['币种不一致', 'Currency mismatch'],
  expression_missing: ['缺少计算公式', 'Missing formula expression'],
  invalid_expression: ['公式语法有误', 'Invalid formula syntax'],
  qualitative_node_referenced: ['数值公式直接引用了定性骨架节点', 'Numeric formula references qualitative node'],
  qualitative_graph_cycle: ['定性传导关系存在闭环', 'Cycle in qualitative causal graph'],
  unknown_graph_ref: ['图谱连线指向不存在的节点', 'Graph edge references missing node'],
  unknown_assumption: ['情景引用了模型中已移除的假设', 'Scenario references removed assumption'],
  unknown_period_expression: ['分期公式包含不在日历内的期间', 'Period override outside calendar'],
  actual_through_required: ['使用实绩分支需先在日历中声明实绩截止期', 'Calendar actual_through required for actuals branch'],
};

const BELIEF_ALERT_LABELS: Record<string, [string, string]> = {
  belief_superseded: ['所绑定的判断已有更新版本，建议核对是否需同步调整假设', 'Linked belief was superseded — check if assumption needs updating'],
  belief_contested: ['所绑定的判断已出现反证争议，建议复核假设前提', 'Linked belief is contested — re-verify assumption premise'],
  belief_missing: ['所绑定的判断已不存在', 'Linked belief no longer exists'],
  belief_corrupted: ['所绑定的判断文件存在格式异常', 'Linked belief file is corrupted'],
  belief_unverified: ['所绑定的判断尚待查证', 'Linked belief is still unverified'],
};

const DELTA_STATUS_LABEL: Record<string, { labelZh: string; labelEn: string; tone: string }> = {
  added: { labelZh: '新增指标', labelEn: 'Added', tone: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300' },
  removed: { labelZh: '已移除', labelEn: 'Removed', tone: 'bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300' },
  changed: { labelZh: '结果变动', labelEn: 'Changed', tone: 'bg-accent-100 text-accent-700 dark:bg-accent-950/70 dark:text-accent-300' },
  unchanged: { labelZh: '结果一致', labelEn: 'Unchanged', tone: 'bg-[var(--bg-well)] text-text-tertiary' },
  unit_changed: { labelZh: '量纲变化', labelEn: 'Unit Changed', tone: 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300' },
  kind_changed: { labelZh: '形态变更', labelEn: 'Kind Changed', tone: 'bg-violet-100 text-violet-700 dark:bg-violet-950/70 dark:text-violet-300' },
};

function humanizeFormula(text: string, labels: Record<string, string>, locale: Locale): string {
  const localized = text
    .replace(/\bactuals:\s*/g, trLocale('实绩期：', 'Actuals: ', locale))
    .replace(/\bforecast:\s*/g, trLocale('预测期：', 'Forecast: ', locale));
  return localized.replace(/\b[A-Za-z_][A-Za-z0-9_]*\b/g, (tok) => {
    const mapped = labels[tok];
    if (!mapped) return tok;
    const clean = mapped.split(/[（(]/)[0]?.trim() || mapped;
    const short = clean.length > 18 ? `${clean.slice(0, 17)}…` : clean;
    return locale === 'en' ? `[${short}]` : `「${short}」`;
  });
}

function renderFieldVal(field: string, val: unknown, labels: Record<string, string>, locale: Locale): string {
  if (val === null || val === undefined) return trLocale('（无）', '(none)', locale);
  if (field === 'range_hint' && typeof val === 'object' && !Array.isArray(val)) {
    const r = val as { min?: unknown; max?: unknown; step?: unknown };
    const stepStr = r.step !== undefined ? trLocale(`（步长 ${r.step}）`, ` (step ${r.step})`, locale) : '';
    return `${r.min ?? '—'} ~ ${r.max ?? '—'}${stepStr}`;
  }
  if (field === 'period_expressions' && typeof val === 'object' && !Array.isArray(val)) {
    return Object.entries(val as Record<string, unknown>)
      .map(([p, expr]) => `${p}: ${humanizeFormula(String(expr ?? ''), labels, locale)}`)
      .join('; ');
  }
  if (field === 'expression' || field === 'actuals' || field === 'forecast') {
    return humanizeFormula(String(val), labels, locale);
  }
  if (typeof val === 'string') return val || trLocale('（空）', '(empty)', locale);
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (Array.isArray(val)) {
    return val.length
      ? val
          .map((v) => {
            if (typeof v === 'string' && labels[v]) return labels[v];
            return renderFieldVal('', v, labels, locale);
          })
          .join(locale === 'en' ? ', ' : '、')
      : trLocale('（空）', '(empty)', locale);
  }
  return JSON.stringify(val);
}

function sectionHasChanges(section: ModelSectionDiff): boolean {
  return (
    section.added.length > 0 ||
    section.removed.length > 0 ||
    section.modified.length > 0 ||
    section.order_changed
  );
}

type DeltaUnitInfo = Pick<OutputDeltaEntry, 'unit' | 'currency' | 'scale'>;

function isPercentUnit(unit: string | null | undefined): boolean {
  return unit === '%' || unit === 'percent' || unit === 'ratio' || unit === 'fraction';
}

/**
 * Neutral-ink delta text. Percentage and ratio outputs are expressed in
 * percentage points (pp) so a change in a margin never reads as "+2.0% (+5.1%)".
 */
function formatDelta(
  delta: number,
  deltaPct: number | null | undefined,
  info: DeltaUnitInfo,
  locale: Locale,
): string {
  if (isPercentUnit(info.unit)) {
    const pp = info.unit === 'ratio' || info.unit === 'fraction' ? delta * 100 : delta;
    const sign = pp > 0 ? '+' : pp < 0 ? '-' : '';
    const abs = new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'zh-CN', {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }).format(Math.abs(pp));
    return `${sign}${abs}pp`;
  }
  const abs = formatValue(delta, {
    unit: info.unit,
    currency: info.currency,
    scale: info.scale,
    compact: info.scale === 1,
    signed: true,
    locale,
  });
  if (deltaPct === null || deltaPct === undefined) return abs;
  return `${abs} (${deltaPct >= 0 ? '+' : ''}${(deltaPct * 100).toFixed(1)}%)`;
}

function DeltaLine({
  delta,
  deltaPct,
  info,
  locale,
  className,
}: {
  delta: number;
  deltaPct: number | null | undefined;
  info: DeltaUnitInfo;
  locale: Locale;
  className?: string;
}) {
  const glyph = delta > 0 ? '▲' : delta < 0 ? '▼' : '·';
  return (
    <span className={cx('tabular-nums inline-flex items-baseline gap-1 text-text-secondary', className)}>
      <span aria-hidden="true" className="text-[8.5px] text-text-tertiary">
        {glyph}
      </span>
      <span>{formatDelta(delta, deltaPct, info, locale)}</span>
    </span>
  );
}

export function ModelDiffPanel({
  diff,
  changeSummary,
  compact = false,
  labelMap = {},
  scenarioOptions,
  onSelectScenario,
}: ModelDiffPanelProps) {
  const { locale, tr } = useI18n();
  const tableCaptionId = useId();
  const outputEntries = Object.entries(diff.output_deltas ?? {});

  // Merge external labels with all names present inside the diff itself
  const mergedLabels: Record<string, string> = { ...labelMap };
  for (const secKey of ['assumptions', 'nodes', 'inputs'] as const) {
    const sec = diff.structure[secKey];
    for (const item of [...sec.added, ...sec.removed, ...sec.modified]) {
      if (item.label) mergedLabels[item.id] = item.label;
    }
  }
  for (const [oid, out] of outputEntries) {
    if (out.label) mergedLabels[oid] = out.label;
  }

  // Gather union of period columns across series outputs
  const periodColumns = Array.from(
    new Set(
      outputEntries.flatMap(([, entry]) => (entry.periods ? Object.keys(entry.periods) : [])),
    ),
  );
  // Show up to latest 4 periods in compact mode, or all periods in full modal
  const displayPeriods = compact && periodColumns.length > 4 ? periodColumns.slice(-4) : periodColumns;

  // Scalar outputs (e.g. implied share price) get their own full-width summary rows
  // instead of hiding under the last period column of a series table.
  const isScalarEntry = (out: OutputDeltaEntry) =>
    !out.periods && (out.after_kind === 'scalar' || out.before_kind === 'scalar');
  const tableEntries =
    displayPeriods.length > 0 ? outputEntries.filter(([, out]) => !isScalarEntry(out)) : outputEntries;
  const scalarEntries = displayPeriods.length > 0 ? outputEntries.filter(([, out]) => isScalarEntry(out)) : [];

  const labelOf = (id: string) => mergedLabels[id] || id;
  const scenarioLabel =
    scenarioOptions?.find((opt) => opt.id === diff.scenario_id)?.label ??
    (diff.scenario_id === 'base' ? tr('基准情景', 'Base') : labelOf(diff.scenario_id));

  const statusMeta = (status: string) =>
    DELTA_STATUS_LABEL[status]
      ? {
          label: tr(DELTA_STATUS_LABEL[status].labelZh, DELTA_STATUS_LABEL[status].labelEn),
          tone: DELTA_STATUS_LABEL[status].tone,
        }
      : { label: status, tone: 'bg-[var(--bg-well)] text-text-secondary' };

  const fmtFor =
    (out: OutputDeltaEntry) =>
    (val: number | null | undefined) =>
      formatValue(val ?? null, {
        unit: out.unit,
        currency: out.currency,
        scale: out.scale,
        compact: out.scale === 1,
      });

  const scenarioWarnings = diff.affected_scenarios.filter(
    (s) =>
      s.removed_assumptions.length > 0 ||
      s.already_dangling_assumptions.length > 0 ||
      s.changed_unit_or_scale_assumptions.length > 0 ||
      Boolean(s.error),
  );

  const highAlerts = (() => {
    const seen = new Set<string>();
    return diff.candidate_belief_alerts.filter((a) => {
      if (a.severity !== 'high') return false;
      const key = `${a.code}:${a.belief_id ?? ''}:${a.latest_belief_title ?? ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  })();

  return (
    <div className="space-y-3.5">
      {/* Scope & Summary Notice */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-well)] px-3 py-2 text-caption-1-regular text-text-secondary">
        <div className="flex flex-wrap items-center gap-2">
          <RiGitBranchLine className="size-3.5 text-accent-600 dark:text-accent-400" />
          <span>
            {diff.is_new_model
              ? tr('全新模型结构预览（尚未落盘）', 'New model preview (not yet written to disk)')
              : tr(
                  '沙盘同数据对比（旧结构与候选结构使用同一份底表数据测算）',
                  'Same-data sandbox diff (baseline & candidate solved on identical table snapshot)',
                )}
          </span>
        </div>
        {scenarioOptions && scenarioOptions.length > 1 && onSelectScenario ? (
          <div
            role="group"
            aria-label={tr('对比情景', 'Comparison scenario')}
            className="flex flex-wrap items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5"
          >
            {scenarioOptions.map((opt) => {
              const active = diff.scenario_id === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onSelectScenario(opt.id)}
                  className={cx(
                    'cursor-pointer rounded-md px-2.5 py-0.5 text-[11px] font-semibold transition-colors',
                    active
                      ? 'bg-[var(--accent)] text-[var(--accent-contrast)]'
                      : 'text-text-secondary hover:bg-[var(--bg-hover)] hover:text-text-primary',
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        ) : (
          <span className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-0.5 text-[11px] font-medium text-text-secondary">
            {tr('情景：', 'Scenario: ')}
            {scenarioLabel}
          </span>
        )}
      </div>

      {changeSummary && (
        <p className="rounded-xl border border-accent-200/70 bg-accent-50/40 px-3 py-2 text-caption-1-regular leading-relaxed text-text-primary dark:border-accent-800/50 dark:bg-accent-950/30">
          {changeSummary}
        </p>
      )}

      {diff.related_table_items.length > 0 && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-caption-1-regular text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/35 dark:text-amber-200">
          <RiInformationLine className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-400" />
          <div>
            {tr(
              `本探索回合还包含 ${diff.related_table_items.length} 项待审数据表更新（${diff.related_table_items.map((t) => t.title || t.table_id).join('、')}）。当前预览仅反映模型结构变更在既有底表上的同数据差异，尚未叠加上述表变更。`,
              `This round also includes ${diff.related_table_items.length} pending table update(s) (${diff.related_table_items.map((t) => t.title || t.table_id).join(', ')}). This preview isolates structural deltas on the current table snapshot.`,
            )}
          </div>
        </div>
      )}

      {/* 1. Structural Diff */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h4 className="text-caption-1-semibold text-text-primary">
            {tr('结构变更明细', 'Structural Changes')}
          </h4>
          <span className="text-[11px] text-text-tertiary">
            {tr('新增连线', 'Edges +')} {diff.structure.graph_delta.added_edges.length} ·{' '}
            {tr('移除连线', 'Edges -')} {diff.structure.graph_delta.removed_edges.length}
          </span>
        </div>

        <div className="space-y-2">
          {SECTION_LABELS.map(({ key, labelZh, labelEn }) => {
            const sec = diff.structure[key];
            if (!sectionHasChanges(sec)) return null;
            return (
              <div
                key={key}
                className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] p-3"
              >
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-caption-1-semibold text-text-primary">
                    {tr(labelZh, labelEn)}
                  </span>
                  <div className="flex items-center gap-2 text-[11px]">
                    {sec.added.length > 0 && (
                      <span className="text-emerald-700 dark:text-emerald-400">
                        +{sec.added.length} {tr('新增', 'added')}
                      </span>
                    )}
                    {sec.modified.length > 0 && (
                      <span className="text-accent-600 dark:text-accent-400">
                        ~{sec.modified.length} {tr('调整', 'modified')}
                      </span>
                    )}
                    {sec.removed.length > 0 && (
                      <span className="text-rose-600 dark:text-rose-400">
                        -{sec.removed.length} {tr('移除', 'removed')}
                      </span>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5 text-[12px]">
                  {sec.added.map((entry) => (
                    <div
                      key={`add-${entry.id}`}
                      className="flex items-start gap-1.5 rounded-lg bg-emerald-50/70 px-2.5 py-1.5 dark:bg-emerald-950/30"
                    >
                      <RiAddCircleLine className="mt-0.5 size-3.5 shrink-0 text-emerald-700 dark:text-emerald-400" />
                      <div className="min-w-0 flex-1">
                        <span className="font-medium text-text-primary">{entry.label}</span>
                        {entry.kind === 'qualitative' && (
                          <span className="ms-1.5 rounded-full bg-violet-100 px-1.5 py-0 text-[10px] text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                            {tr('定性骨架', 'Qualitative')}
                          </span>
                        )}
                        {entry.summary && (
                          <div className="mt-0.5 break-words text-[11px] text-text-secondary">
                            {humanizeFormula(entry.summary, mergedLabels, locale)}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}

                  {sec.removed.map((entry) => (
                    <div
                      key={`rem-${entry.id}`}
                      className="flex items-start gap-1.5 rounded-lg bg-rose-50/70 px-2.5 py-1.5 dark:bg-rose-950/30"
                    >
                      <RiIndeterminateCircleLine className="mt-0.5 size-3.5 shrink-0 text-rose-600 dark:text-rose-400" />
                      <span className="font-medium text-text-secondary line-through">
                        {entry.label}
                      </span>
                    </div>
                  ))}

                  {sec.modified.map((entry) => (
                    <div
                      key={`mod-${entry.id}`}
                      className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2.5 py-1.5"
                    >
                      <div className="flex items-center gap-1.5">
                        <RiEditCircleLine className="size-3.5 shrink-0 text-accent-600 dark:text-accent-400" />
                        <span className="font-medium text-text-primary">{entry.label}</span>
                      </div>
                      <div className="mt-1.5 space-y-1.5 ps-5 text-[11px]">
                        {entry.changed_fields.map((field) => {
                          const fd = entry.field_diffs[field];
                          const fPair = FIELD_LABELS[field];
                          return (
                            <div key={field} className="space-y-1">
                              <div className="font-mono text-[10px] font-semibold tracking-wider uppercase text-text-tertiary">
                                {fPair ? tr(fPair[0], fPair[1]) : field}
                              </div>
                              <div className="grid gap-1">
                                <div className="flex items-start gap-1.5 rounded-md border border-rose-200/70 bg-rose-50/60 px-2 py-1 font-mono text-[11px] text-rose-800 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300">
                                  <span className="select-none font-bold">−</span>
                                  <span className="break-words">{renderFieldVal(field, fd?.before, mergedLabels, locale)}</span>
                                </div>
                                <div className="flex items-start gap-1.5 rounded-md border border-emerald-200/70 bg-emerald-50/60 px-2 py-1 font-mono text-[11px] font-medium text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
                                  <span className="select-none font-bold">+</span>
                                  <span className="break-words">{renderFieldVal(field, fd?.after, mergedLabels, locale)}</span>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 2. Same-Data Output Deltas Table (Responsive Accessible Region) */}
      {outputEntries.length > 0 && (
        <div className="space-y-1.5">
          <h4 id={tableCaptionId} className="text-caption-1-semibold text-text-primary">
            {tr('同数据核心输出对比', 'Same-Data Output Comparison')}
          </h4>

          {scalarEntries.length > 0 && (
            <ul
              aria-label={tr('估值与单值产出', 'Valuation & single-value outputs')}
              className="grid gap-1.5"
            >
              {scalarEntries.map(([oid, out]) => {
                const st = statusMeta(out.status);
                const fmt = fmtFor(out);
                const changed =
                  out.before !== null && out.before !== undefined && out.delta !== null && out.delta !== undefined && out.delta !== 0;
                return (
                  <li
                    key={oid}
                    className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] px-3.5 py-2.5"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="truncate text-body-2-semibold text-text-primary" title={out.label}>
                        {out.label}
                      </span>
                      <span className={cx('inline-flex shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium', st.tone)}>
                        {st.label}
                      </span>
                    </div>
                    <div className="tabular-nums flex flex-wrap items-baseline justify-end gap-x-2 gap-y-0.5 text-right">
                      {changed && (
                        <span className="text-caption-1-regular text-text-tertiary">
                          {fmt(out.before)}
                          <span aria-hidden="true" className="px-1">
                            →
                          </span>
                          <span className="sr-only-status">{tr('变为', 'to')}</span>
                        </span>
                      )}
                      <span className="text-body-semibold text-text-primary">
                        {out.after_kind === 'qualitative' ? tr('定性骨架', 'Qualitative') : fmt(out.after)}
                      </span>
                      {out.delta !== null && out.delta !== undefined && (
                        <DeltaLine
                          delta={out.delta}
                          deltaPct={out.delta_pct}
                          info={out}
                          locale={locale}
                          className="text-caption-1-medium"
                        />
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {tableEntries.length > 0 && (
            <div
              tabIndex={0}
              role="region"
              aria-labelledby={tableCaptionId}
              className="studio-table-region"
            >
              <table className="studio-table">
                <thead>
                  <tr>
                    <th className="sticky left-0 z-10 bg-[var(--bg-well)]">{tr('指标', 'Metric')}</th>
                    <th>{tr('状态', 'Status')}</th>
                    {displayPeriods.length > 0 ? (
                      displayPeriods.map((p) => (
                        <th key={p} data-numeric="true">
                          {p}
                        </th>
                      ))
                    ) : (
                      <>
                        <th data-numeric="true">{tr('变更前', 'Before')}</th>
                        <th data-numeric="true">{tr('变更后', 'After')}</th>
                        <th data-numeric="true">{tr('变动', 'Change')}</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {tableEntries.map(([oid, out]) => {
                    const st = statusMeta(out.status);
                    const fmt = fmtFor(out);

                    return (
                      <tr key={oid}>
                        <th scope="row">
                          <span className="font-medium text-text-primary">{out.label}</span>
                        </th>
                        <td className="whitespace-nowrap">
                          <span
                            className={cx(
                              'inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium',
                              st.tone,
                            )}
                          >
                            {st.label}
                          </span>
                        </td>
                        {displayPeriods.length > 0 ? (
                          displayPeriods.map((p) => {
                            const cell = out.periods?.[p];
                            if (!cell) {
                              return (
                                <td key={p} data-numeric="true" className="text-text-tertiary">
                                  {out.after_kind === 'qualitative' ? tr('定性骨架', 'Qualitative') : '—'}
                                </td>
                              );
                            }
                            const cellChanged =
                              cell.before !== null &&
                              cell.before !== undefined &&
                              cell.delta !== null &&
                              cell.delta !== undefined &&
                              cell.delta !== 0;
                            return (
                              <td key={p} data-numeric="true" className="align-top">
                                {cellChanged && (
                                  <div className="text-[10.5px] leading-tight text-text-tertiary">
                                    {fmt(cell.before)}
                                    <span aria-hidden="true"> →</span>
                                    <span className="sr-only-status">{tr('变为', 'to')}</span>
                                  </div>
                                )}
                                <div className="font-medium text-text-primary">{fmt(cell.after)}</div>
                                {cell.delta !== null && cell.delta !== undefined ? (
                                  <DeltaLine
                                    delta={cell.delta}
                                    deltaPct={cell.delta_pct}
                                    info={out}
                                    locale={locale}
                                    className="text-[10.5px]"
                                  />
                                ) : cell.before !== null && cell.after === null ? (
                                  <div className="text-[10.5px] text-rose-600 dark:text-rose-400">
                                    {tr('移除', 'Removed')}
                                  </div>
                                ) : null}
                              </td>
                            );
                          })
                        ) : (
                          <>
                            <td data-numeric="true" className="text-text-secondary">
                              {fmt(out.before)}
                            </td>
                            <td data-numeric="true" className="font-medium text-text-primary">
                              {out.after_kind === 'qualitative' ? tr('定性骨架', 'Qualitative') : fmt(out.after)}
                            </td>
                            <td data-numeric="true" className="font-medium">
                              {out.delta !== null && out.delta !== undefined ? (
                                <DeltaLine delta={out.delta} deltaPct={out.delta_pct} info={out} locale={locale} />
                              ) : (
                                <span className="text-text-tertiary">—</span>
                              )}
                            </td>
                          </>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 3. Affected Scenarios */}
      {scenarioWarnings.length > 0 && (
        <div className="rounded-xl border border-amber-200/80 bg-amber-50/60 p-3 text-caption-1-regular text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/35 dark:text-amber-200">
          <div className="mb-1 flex items-center gap-1.5 font-semibold">
            <RiAlertLine className="size-4 text-amber-700 dark:text-amber-400" />
            <span>{tr('对已有情景的影响提示', 'Affected Scenarios')}</span>
          </div>
          <ul className="space-y-1 ps-5 list-disc text-[11.5px]">
            {scenarioWarnings.map((s) => (
              <li key={s.scenario_id}>
                <strong className="font-semibold">{s.title || labelOf(s.scenario_id)}</strong>:{' '}
                {s.removed_assumptions.length > 0 &&
                  tr(
                    `将移除假设覆盖 ${s.removed_assumptions.map(labelOf).join('、')}；`,
                    `removes overrides ${s.removed_assumptions.map(labelOf).join(', ')}; `,
                  )}
                {s.changed_unit_or_scale_assumptions.length > 0 &&
                  tr(
                    `单位或量级发生变动 ${s.changed_unit_or_scale_assumptions.map((c) => labelOf(c.id)).join('、')}；`,
                    `unit/scale changed ${s.changed_unit_or_scale_assumptions.map((c) => labelOf(c.id)).join(', ')}; `,
                  )}
                {s.already_dangling_assumptions.length > 0 &&
                  tr(
                    `原已失效假设 ${s.already_dangling_assumptions.map(labelOf).join('、')}；`,
                    `pre-existing dangling ${s.already_dangling_assumptions.map(labelOf).join(', ')}; `,
                  )}
                {s.error && tr('情景读取异常', 'Scenario load error')}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 4. Candidate Diagnostics / Belief Alerts */}
      {(diff.candidate_diagnostics.length > 0 || highAlerts.length > 0) && (
        <div className="rounded-xl border border-rose-200/80 bg-rose-50/50 p-3 text-[11.5px] text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
          <div className="mb-1 font-semibold">
            {tr('候选结构校验提示', 'Candidate Validation Warnings')}
          </div>
          <ul className="space-y-0.5 ps-4 list-disc">
            {diff.candidate_diagnostics.slice(0, 6).map((d, idx) => {
              const pair = DIAG_CODE_LABELS[d.code];
              return (
                <li key={idx}>
                  {d.node_id ? tr(`节点「${labelOf(d.node_id)}」`, `Node "${labelOf(d.node_id)}" `) : ''}
                  {d.period_id ? `(${d.period_id}) ` : ''}
                  {pair ? tr(pair[0], pair[1]) : tr('结构存在待完善项', 'Structural issue detected')}
                  {d.detail ? `: ${String(d.detail)}` : ''}
                </li>
              );
            })}
            {highAlerts.map((a, idx) => {
              const pair = BELIEF_ALERT_LABELS[a.code];
              return (
                <li key={`ba-${idx}`}>
                  {pair ? tr(pair[0], pair[1]) : tr('关联认知判断发生变动', 'Linked belief changed')}
                  {a.latest_belief_title
                    ? tr(`（最新版：${a.latest_belief_title}）`, ` (Latest: ${a.latest_belief_title})`)
                    : ''}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
