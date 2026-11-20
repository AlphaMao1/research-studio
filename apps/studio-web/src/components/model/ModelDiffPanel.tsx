import { useId } from 'react';
import {
  RiAddCircleLine,
  RiAlertLine,
  RiArrowRightLine,
  RiEditCircleLine,
  RiGitBranchLine,
  RiIndeterminateCircleLine,
  RiInformationLine,
} from '@remixicon/react';
import { cx } from '@/utils/cx';
import type { ModelDiffResult, ModelSectionDiff } from '../../api/types';
import { formatValue } from '../../lib/format';

interface ModelDiffPanelProps {
  diff: ModelDiffResult;
  changeSummary?: string;
  compact?: boolean;
  labelMap?: Record<string, string>;
}

const SECTION_LABELS: Array<{ key: keyof Pick<ModelDiffResult['structure'], 'assumptions' | 'nodes' | 'inputs' | 'views' | 'checks'>; label: string }> = [
  { key: 'assumptions', label: '关键假设' },
  { key: 'nodes', label: '因果节点与定性骨架' },
  { key: 'inputs', label: '底表输入绑定' },
  { key: 'views', label: '图表视图' },
  { key: 'checks', label: '一致性校验' },
];

const FIELD_LABELS: Record<string, string> = {
  label: '名称',
  default_value: '默认值',
  expression: '通用公式',
  actuals: '实绩期公式',
  forecast: '预测期公式',
  period_expressions: '分期公式',
  mechanism: '因果机制',
  rationale: '逻辑依据',
  falsifier: '证伪条件',
  open_question: '待量化问题',
  belief_refs: '关联判断',
  source_refs: '证据来源',
  stance_kind: '假设性质',
  range_hint: '合理区间',
  depends_on: '上游依赖',
  affects: '影响目标',
  kind: '节点形态',
  unit: '单位',
  currency: '币种',
  scale: '量级',
};

const DIAG_CODE_LABELS: Record<string, string> = {
  cycle_detected: '公式存在循环依赖',
  unknown_identifier: '公式引用了未定义变量',
  unit_mismatch: '单位量纲不一致',
  currency_mismatch: '币种不一致',
  expression_missing: '缺少计算公式',
  invalid_expression: '公式语法有误',
  qualitative_node_referenced: '数值公式直接引用了定性骨架节点',
  qualitative_graph_cycle: '定性传导关系存在闭环',
  unknown_graph_ref: '图谱连线指向不存在的节点',
  unknown_assumption: '情景引用了模型中已移除的假设',
  unknown_period_expression: '分期公式包含不在日历内的期间',
  actual_through_required: '使用实绩分支需先在日历中声明实绩截止期',
};

const BELIEF_ALERT_LABELS: Record<string, string> = {
  belief_superseded: '所绑定的判断已有更新版本，建议核对是否需同步调整假设',
  belief_contested: '所绑定的判断已出现反证争议，建议复核假设前提',
  belief_missing: '所绑定的判断已不存在',
  belief_corrupted: '所绑定的判断文件存在格式异常',
  belief_unverified: '所绑定的判断尚待查证',
};

const DELTA_STATUS_LABEL: Record<string, { label: string; tone: string }> = {
  added: { label: '新增指标', tone: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300' },
  removed: { label: '已移除', tone: 'bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300' },
  changed: { label: '结果变动', tone: 'bg-accent-100 text-accent-700 dark:bg-accent-950/70 dark:text-accent-300' },
  unchanged: { label: '结果一致', tone: 'bg-background-secondary-default text-text-tertiary' },
  unit_changed: { label: '量纲变化', tone: 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300' },
  kind_changed: { label: '形态变更', tone: 'bg-violet-100 text-violet-700 dark:bg-violet-950/70 dark:text-violet-300' },
};

function humanizeFormula(text: string, labels: Record<string, string>): string {
  const localized = text
    .replace(/\bactuals:\s*/g, '实绩期：')
    .replace(/\bforecast:\s*/g, '预测期：');
  return localized.replace(/\b[A-Za-z_][A-Za-z0-9_]*\b/g, (tok) => {
    const mapped = labels[tok];
    if (!mapped) return tok;
    const clean = mapped.split(/[（(]/)[0]?.trim() || mapped;
    return `「${clean.length > 14 ? `${clean.slice(0, 13)}…` : clean}」`;
  });
}

function renderFieldVal(field: string, val: unknown, labels: Record<string, string>): string {
  if (val === null || val === undefined) return '（无）';
  if (field === 'range_hint' && typeof val === 'object' && !Array.isArray(val)) {
    const r = val as { min?: unknown; max?: unknown; step?: unknown };
    const stepStr = r.step !== undefined ? `（步长 ${r.step}）` : '';
    return `${r.min ?? '—'} ~ ${r.max ?? '—'}${stepStr}`;
  }
  if (field === 'period_expressions' && typeof val === 'object' && !Array.isArray(val)) {
    return Object.entries(val as Record<string, unknown>)
      .map(([p, expr]) => `${p}：${humanizeFormula(String(expr ?? ''), labels)}`)
      .join('；');
  }
  if (field === 'expression' || field === 'actuals' || field === 'forecast') {
    return humanizeFormula(String(val), labels);
  }
  if (typeof val === 'string') return val || '（空）';
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (Array.isArray(val)) {
    return val.length
      ? val
          .map((v) => {
            if (typeof v === 'string' && labels[v]) return labels[v];
            return renderFieldVal('', v, labels);
          })
          .join('、')
      : '（空）';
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

export function ModelDiffPanel({
  diff,
  changeSummary,
  compact = false,
  labelMap = {},
}: ModelDiffPanelProps) {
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

  const scenarioWarnings = diff.affected_scenarios.filter(
    (s) =>
      s.removed_assumptions.length > 0 ||
      s.already_dangling_assumptions.length > 0 ||
      s.changed_unit_or_scale_assumptions.length > 0 ||
      Boolean(s.error),
  );

  const highAlerts = diff.candidate_belief_alerts.filter((a) => a.severity === 'high');

  return (
    <div className="space-y-3.5">
      {/* Scope & Summary Notice */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-background-secondary-default/80 px-3 py-2 text-caption-1-regular text-text-secondary">
        <div className="flex flex-wrap items-center gap-2">
          <RiGitBranchLine className="size-3.5 text-accent-600 dark:text-accent-400" />
          <span>
            {diff.is_new_model
              ? '全新模型结构预览（尚未落盘）'
              : '沙盘同数据对比（旧结构与候选结构使用同一份底表数据测算）'}
          </span>
        </div>
        <span className="rounded-full bg-background-inner-default px-2 py-0.5 text-[10.5px] font-medium text-text-tertiary">
          基准情景：{diff.scenario_id === 'base' ? '基准情景' : diff.scenario_id}
        </span>
      </div>

      {changeSummary && (
        <p className="rounded-xl border border-accent-200/70 bg-accent-50/40 px-3 py-2 text-caption-1-regular leading-relaxed text-text-primary dark:border-accent-800/50 dark:bg-accent-950/30">
          {changeSummary}
        </p>
      )}

      {diff.related_table_items.length > 0 && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-caption-1-regular text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/35 dark:text-amber-200">
          <RiInformationLine className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <div>
            本探索回合还包含 {diff.related_table_items.length} 项待审数据表更新（
            {diff.related_table_items.map((t) => t.title || t.table_id).join('、')}
            ）。当前预览仅反映模型结构变更在既有底表上的同数据差异，尚未叠加上述表变更。
          </div>
        </div>
      )}

      {/* 1. Structural Diff */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h4 className="text-caption-1-semibold text-text-primary">结构变更明细</h4>
          <span className="text-[11px] text-text-tertiary">
            新增连线 {diff.structure.graph_delta.added_edges.length} · 移除连线{' '}
            {diff.structure.graph_delta.removed_edges.length}
          </span>
        </div>

        <div className="space-y-2">
          {SECTION_LABELS.map(({ key, label }) => {
            const sec = diff.structure[key];
            if (!sectionHasChanges(sec)) return null;
            return (
              <div
                key={key}
                className="rounded-xl border border-border-card-default/80 bg-background-primary-default p-3"
              >
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-caption-1-semibold text-text-primary">{label}</span>
                  <div className="flex items-center gap-2 text-[11px]">
                    {sec.added.length > 0 && (
                      <span className="text-emerald-600 dark:text-emerald-400">
                        +{sec.added.length} 新增
                      </span>
                    )}
                    {sec.modified.length > 0 && (
                      <span className="text-accent-600 dark:text-accent-400">
                        ~{sec.modified.length} 调整
                      </span>
                    )}
                    {sec.removed.length > 0 && (
                      <span className="text-rose-600 dark:text-rose-400">
                        -{sec.removed.length} 移除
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
                      <RiAddCircleLine className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <div className="min-w-0 flex-1">
                        <span className="font-medium text-text-primary">{entry.label}</span>
                        {entry.kind === 'qualitative' && (
                          <span className="ms-1.5 rounded-full bg-violet-100 px-1.5 py-0 text-[10px] text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                            定性骨架
                          </span>
                        )}
                        {entry.summary && (
                          <div className="mt-0.5 break-all text-[11px] text-text-secondary">
                            {humanizeFormula(entry.summary, mergedLabels)}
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
                      className="rounded-lg bg-background-secondary-default/60 px-2.5 py-1.5"
                    >
                      <div className="flex items-center gap-1.5">
                        <RiEditCircleLine className="size-3.5 shrink-0 text-accent-600 dark:text-accent-400" />
                        <span className="font-medium text-text-primary">{entry.label}</span>
                      </div>
                      <div className="mt-1 space-y-1 ps-5 text-[11px]">
                        {entry.changed_fields.map((field) => {
                          const fd = entry.field_diffs[field];
                          return (
                            <div key={field} className="text-text-secondary">
                              <span className="font-medium text-text-tertiary">
                                {FIELD_LABELS[field] || field}：
                              </span>
                              <span className="break-all text-rose-600/90 line-through dark:text-rose-400">
                                {renderFieldVal(field, fd?.before, mergedLabels)}
                              </span>
                              <RiArrowRightLine className="mx-1 inline size-3 text-text-tertiary" />
                              <span className="break-all font-medium text-emerald-700 dark:text-emerald-300">
                                {renderFieldVal(field, fd?.after, mergedLabels)}
                              </span>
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
            同数据核心输出对比
          </h4>
          <div
            tabIndex={0}
            role="region"
            aria-labelledby={tableCaptionId}
            className="studio-table-region rounded-xl border border-border-card-default/80 bg-background-primary-default p-2 focus-visible:ring-2 focus-visible:ring-border-focus-ring focus-visible:outline-none"
          >
            <table className="studio-table">
              <thead>
                <tr>
                  <th className="sticky left-0 z-10 bg-background-primary-default">指标</th>
                  <th>状态</th>
                  {displayPeriods.length > 0 ? (
                    displayPeriods.map((p) => (
                      <th key={p} data-numeric="true">
                        {p}（变动）
                      </th>
                    ))
                  ) : (
                    <>
                      <th data-numeric="true">变更前</th>
                      <th data-numeric="true">变更后</th>
                      <th data-numeric="true">差额</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {outputEntries.map(([oid, out]) => {
                  const st = DELTA_STATUS_LABEL[out.status] || {
                    label: out.status,
                    tone: 'bg-background-secondary-default text-text-secondary',
                  };
                  const fmt = (val: number | null | undefined, signed = false) =>
                    formatValue(val ?? null, {
                      unit: out.unit,
                      currency: out.currency,
                      scale: out.scale,
                      compact: out.scale === 1,
                      signed,
                    });

                  return (
                    <tr key={oid}>
                      <th scope="row" className="sticky left-0 bg-background-primary-default">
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
                            if (out.after_kind === 'scalar' || out.before_kind === 'scalar') {
                              return (
                                <td key={p} data-numeric="true" className="text-text-tertiary">
                                  {p === displayPeriods[displayPeriods.length - 1] ? (
                                    <div>
                                      <div className="font-medium text-text-primary">{fmt(out.after)}</div>
                                      {out.delta !== null && out.delta !== undefined && (
                                        <div
                                          className={cx(
                                            'text-[10.5px]',
                                            out.delta > 0
                                              ? 'text-emerald-600 dark:text-emerald-400'
                                              : out.delta < 0
                                                ? 'text-rose-600 dark:text-rose-400'
                                                : 'text-text-tertiary',
                                          )}
                                        >
                                          {fmt(out.delta, true)}
                                          {out.delta_pct !== null && out.delta_pct !== undefined
                                            ? ` (${out.delta_pct >= 0 ? '+' : ''}${(out.delta_pct * 100).toFixed(1)}%)`
                                            : ''}
                                        </div>
                                      )}
                                    </div>
                                  ) : (
                                    '—'
                                  )}
                                </td>
                              );
                            }
                            return (
                              <td key={p} data-numeric="true" className="text-text-tertiary">
                                {out.after_kind === 'qualitative' ? '定性骨架' : '—'}
                              </td>
                            );
                          }
                          return (
                            <td key={p} data-numeric="true">
                              <div className="font-medium text-text-primary">{fmt(cell.after)}</div>
                              {cell.delta !== null && cell.delta !== undefined ? (
                                <div
                                  className={cx(
                                    'text-[10.5px]',
                                    cell.delta > 0
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : cell.delta < 0
                                        ? 'text-rose-600 dark:text-rose-400'
                                        : 'text-text-tertiary',
                                  )}
                                >
                                  {fmt(cell.delta, true)}
                                  {cell.delta_pct !== null && cell.delta_pct !== undefined
                                    ? ` (${cell.delta_pct >= 0 ? '+' : ''}${(cell.delta_pct * 100).toFixed(1)}%)`
                                    : ''}
                                </div>
                              ) : cell.before !== null && cell.after === null ? (
                                <div className="text-[10.5px] text-rose-500">移除</div>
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
                            {out.after_kind === 'qualitative' ? '定性骨架' : fmt(out.after)}
                          </td>
                          <td
                            data-numeric="true"
                            className={cx(
                              'font-medium',
                              (out.delta ?? 0) > 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : (out.delta ?? 0) < 0
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-text-tertiary',
                            )}
                          >
                            {out.delta !== null && out.delta !== undefined ? fmt(out.delta, true) : '—'}
                          </td>
                        </>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 3. Affected Scenarios */}
      {scenarioWarnings.length > 0 && (
        <div className="rounded-xl border border-amber-200/80 bg-amber-50/60 p-3 text-caption-1-regular text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/35 dark:text-amber-200">
          <div className="mb-1 flex items-center gap-1.5 font-semibold">
            <RiAlertLine className="size-4 text-amber-600 dark:text-amber-400" />
            <span>对已有情景的影响提示</span>
          </div>
          <ul className="space-y-1 ps-5 list-disc text-[11.5px]">
            {scenarioWarnings.map((s) => (
              <li key={s.scenario_id}>
                <strong className="font-semibold">{s.title || s.scenario_id}</strong>：
                {s.removed_assumptions.length > 0 &&
                  `将移除假设覆盖 ${s.removed_assumptions.join('、')}；`}
                {s.changed_unit_or_scale_assumptions.length > 0 &&
                  `单位或量级发生变动 ${s.changed_unit_or_scale_assumptions.map((c) => c.id).join('、')}；`}
                {s.already_dangling_assumptions.length > 0 &&
                  `原已失效假设 ${s.already_dangling_assumptions.join('、')}；`}
                {s.error && `情景读取异常`}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 4. Candidate Diagnostics / Belief Alerts */}
      {(diff.candidate_diagnostics.length > 0 || highAlerts.length > 0) && (
        <div className="rounded-xl border border-rose-200/80 bg-rose-50/50 p-3 text-[11.5px] text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
          <div className="mb-1 font-semibold">候选结构校验提示</div>
          <ul className="space-y-0.5 ps-4 list-disc">
            {diff.candidate_diagnostics.slice(0, 6).map((d, idx) => (
              <li key={idx}>
                {d.node_id ? `节点「${d.node_id}」` : ''}
                {d.period_id ? `(${d.period_id}) ` : ''}
                {DIAG_CODE_LABELS[d.code] || '结构存在待完善项'}
                {d.detail ? `：${String(d.detail)}` : ''}
              </li>
            ))}
            {highAlerts.map((a, idx) => (
              <li key={`ba-${idx}`}>
                {BELIEF_ALERT_LABELS[a.code] || '关联认知判断发生变动'}
                {a.latest_belief_title ? `（最新版：${a.latest_belief_title}）` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
