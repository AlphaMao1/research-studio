import { useId, useMemo, useState } from 'react';
import { RiArrowDownSLine, RiArrowUpSLine, RiListSettingsLine } from '@remixicon/react';
import type { ColumnDefinition, TableMetadata } from '../../api/types';
import { formatValue, measureBadgeLabel, scaleSuffix } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import { Button } from './Button';

const BUILTIN_COL_LABELS: Record<string, [string, string]> = {
  period_end: ['报告期', 'Period End'],
  period_start: ['期初', 'Period Start'],
  fiscal_period: ['会计期间', 'Fiscal Period'],
  fiscal_year: ['会计年度', 'Fiscal Year'],
  metric_id: ['财务科目', 'Metric'],
  measure_kind: ['统计口径', 'Measure'],
  value: ['数值', 'Value'],
  currency: ['币种', 'Currency'],
  provider: ['来源', 'Provider'],
  public_at: ['披露日', 'Filed'],
  session_date: ['交易日', 'Date'],
  open: ['开盘价', 'Open'],
  high: ['最高价', 'High'],
  low: ['最低价', 'Low'],
  close: ['收盘价', 'Close'],
  volume: ['成交量', 'Volume'],
  amount: ['成交额', 'Turnover'],
  reason: ['缺失原因', 'Reason'],
};

const BUILTIN_METRIC_LABELS: Record<string, [string, string]> = {
  revenue: ['营业总收入', 'Revenue'],
  operating_income: ['营业利润', 'Operating Income'],
  net_profit: ['归母净利润', 'Net Income'],
  operating_cashflow: ['经营活动现金流净额', 'Operating Cash Flow'],
  rd_expense: ['研发费用', 'R&D Expense'],
  total_assets: ['总资产', 'Total Assets'],
  total_liabilities: ['总负债', 'Total Liabilities'],
  total_equity: ['归母净资产', 'Shareholders Equity'],
  monetary_funds: ['货币资金', 'Cash & Bank'],
  cash_and_equivalents: ['现金及等价物', 'Cash & Equivalents'],
  gross_margin: ['销售毛利率', 'Gross Margin'],
  net_margin: ['销售净利率', 'Net Margin'],
};

const AUDIT_TECHNICAL_COLS = new Set([
  'accepted_at',
  'captured_at',
  'first_seen_at',
  'fiscal_slot',
  'issuer_id',
  'release_id',
  'scope',
  'source_tag',
  'unit',
  'scale',
  'vendor_symbol',
  'instrument_id',
  'derived',
  'input_release_ids',
]);

interface DataTableViewProps {
  title?: string;
  columns: string[];
  rows: Array<Record<string, string | number | boolean | null>>;
  metadata?: TableMetadata;
  maxHeight?: number;
  compact?: boolean;
}

export function DataTableView({
  title,
  columns,
  rows,
  metadata,
  maxHeight = 460,
  compact = false,
}: DataTableViewProps) {
  const { locale, tr } = useI18n();
  const collator = useMemo(
    () => new Intl.Collator(locale === 'en' ? 'en-US' : 'zh-CN', { numeric: true, sensitivity: 'base' }),
    [locale],
  );
  const captionId = useId();
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'ascending' | 'descending'>('ascending');
  const [showAllCols, setShowAllCols] = useState(false);
  const [announcement, setAnnouncement] = useState('');

  const colDefs = useMemo(() => {
    const map: Record<string, ColumnDefinition> = {};
    for (const def of metadata?.columns ?? []) {
      map[def.col_id] = def;
    }
    return map;
  }, [metadata]);

  const hasAuditCols = useMemo(
    () => columns.length > 8 && columns.some((c) => AUDIT_TECHNICAL_COLS.has(c)),
    [columns],
  );

  const visibleColumns = useMemo(() => {
    if (!hasAuditCols || showAllCols) return columns;
    const preferredOrder = [
      'period_end',
      'fiscal_period',
      'session_date',
      'metric_id',
      'measure_kind',
      'value',
      'open',
      'high',
      'low',
      'close',
      'volume',
      'currency',
      'public_at',
      'provider',
    ];
    const filtered = columns.filter((c) => !AUDIT_TECHNICAL_COLS.has(c));
    return filtered.sort((a, b) => {
      const ia = preferredOrder.indexOf(a);
      const ib = preferredOrder.indexOf(b);
      if (ia === -1 && ib === -1) return 0;
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    });
  }, [columns, hasAuditCols, showAllCols]);

  const resolveColLabel = (col: string) => {
    const defLabel = colDefs[col]?.label;
    if (defLabel && defLabel !== col) return defLabel;
    const hit = BUILTIN_COL_LABELS[col];
    return hit ? tr(hit[0], hit[1]) : defLabel || col;
  };

  const isNumericCol = (col: string) => {
    const def = colDefs[col];
    if (def?.dtype && ['number', 'float', 'int', 'integer', 'decimal'].includes(def.dtype)) {
      return true;
    }
    const sample = rows.find((r) => r[col] !== null && r[col] !== undefined && r[col] !== '')?.[col];
    return typeof sample === 'number';
  };

  const sortedRows = useMemo(() => {
    if (!sortCol) return rows;
    const numeric = isNumericCol(sortCol);
    const factor = sortDir === 'ascending' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const av = a[sortCol];
      const bv = b[sortCol];
      if (av === null || av === undefined || av === '') return 1;
      if (bv === null || bv === undefined || bv === '') return -1;
      if (numeric) {
        return factor * (Number(av) - Number(bv));
      }
      return factor * collator.compare(String(av), String(bv));
    });
  }, [rows, sortCol, sortDir, colDefs, collator]);

  const handleSort = (col: string) => {
    const nextDir: 'ascending' | 'descending' =
      sortCol === col ? (sortDir === 'ascending' ? 'descending' : 'ascending') : 'ascending';
    setSortCol(col);
    setSortDir(nextDir);
    const label = resolveColLabel(col);
    setAnnouncement(
      tr(
        `已按 ${label} ${nextDir === 'ascending' ? '升序' : '降序'}排列，共 ${rows.length} 行`,
        `Sorted by ${label} (${nextDir}), ${rows.length} rows`,
      ),
    );
  };

  const rowDimMap = metadata?.row_dimensions ?? {};
  const rowMeasureCol = rowDimMap.measure_kind;
  const rowCurrencyCol = rowDimMap.currency;
  const rowUnitCol = rowDimMap.unit;

  const displayTitle = title || metadata?.title || metadata?.table_id || tr('数据表', 'Data Table');

  const tableElement = (
    <>
      <div className="sr-only-status" role="status">
        {announcement}
      </div>

      <div
        tabIndex={0}
        role="region"
        aria-labelledby={!compact ? captionId : undefined}
        aria-label={compact ? displayTitle : undefined}
        className="studio-table-region"
        style={{ maxBlockSize: maxHeight }}
      >
        <table className="studio-table">
          <caption className="sr-only">{displayTitle}</caption>
          <thead>
            <tr>
              {visibleColumns.map((col) => {
                const def = colDefs[col];
                const numeric = isNumericCol(col);
                const sorted = sortCol === col ? sortDir : undefined;
                const colLabel = resolveColLabel(col);
                const unitHint =
                  def &&
                  def.unit !== 'number' &&
                  !colLabel.includes('(') &&
                  !colLabel.includes('（')
                    ? scaleSuffix(def.scale, def.currency, def.unit)
                    : '';
                return (
                  <th
                    key={col}
                    scope="col"
                    data-numeric={numeric ? 'true' : undefined}
                    aria-sort={sorted}
                  >
                    <button type="button" onClick={() => handleSort(col)}>
                      <span>
                        {colLabel}
                        {unitHint && (
                          <span className="ml-1 font-normal text-[11px] text-text-tertiary">
                            ({unitHint})
                          </span>
                        )}
                      </span>
                      {sorted === 'ascending' && <RiArrowUpSLine className="size-3.5 shrink-0" aria-hidden="true" />}
                      {sorted === 'descending' && <RiArrowDownSLine className="size-3.5 shrink-0" aria-hidden="true" />}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {sortedRows.map((row, rIdx) => {
              const stableKey = String(row.id ?? row.row_id ?? row.period_end ?? row.session_date ?? rIdx);
              return (
                <tr key={`${stableKey}-${rIdx}`}>
                  {visibleColumns.map((col, cIdx) => {
                    const def = colDefs[col];
                    const val = row[col];
                    const numeric = isNumericCol(col);
                    const cellCurrency =
                      (rowCurrencyCol && typeof row[rowCurrencyCol] === 'string'
                        ? (row[rowCurrencyCol] as string)
                        : null) ?? def?.currency;
                    const cellUnit =
                      (rowUnitCol && typeof row[rowUnitCol] === 'string'
                        ? (row[rowUnitCol] as string)
                        : null) ?? def?.unit;

                    if (col === 'measure_kind' && typeof val === 'string') {
                      return (
                        <td key={col}>
                          <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-background-secondary-default px-2 py-0.5 text-caption-2-medium text-text-secondary">
                            <span
                              className="size-1.5 rounded-full"
                              style={{
                                backgroundColor:
                                  val === 'run_rate' || val === 'commitment'
                                    ? 'var(--assumption)'
                                    : 'var(--accent)',
                              }}
                            />
                            {measureBadgeLabel(val)}
                          </span>
                        </td>
                      );
                    }

                    if (col === 'metric_id' && typeof val === 'string') {
                      const hit = BUILTIN_METRIC_LABELS[val];
                      return (
                        <td key={col} className="font-medium text-text-primary">
                          {hit ? tr(hit[0], hit[1]) : val}
                        </td>
                      );
                    }

                    const formatted = numeric
                      ? formatValue(val, {
                          unit: cellUnit === 'number' ? null : cellUnit,
                          currency: cellCurrency,
                          scale: def?.scale,
                          compact: !def?.scale,
                        })
                      : val === null || val === undefined || val === ''
                        ? '—'
                        : String(val);

                    if (cIdx === 0 && !numeric) {
                      return (
                        <th key={col} scope="row">
                          <div className="flex items-center gap-2">
                            <span>{formatted}</span>
                            {rowMeasureCol &&
                              rowMeasureCol !== col &&
                              !visibleColumns.includes(rowMeasureCol) &&
                              typeof row[rowMeasureCol] === 'string' && (
                                <span className="whitespace-nowrap rounded-full bg-background-secondary-default px-2 py-0.5 text-caption-2-medium text-text-tertiary">
                                  {measureBadgeLabel(row[rowMeasureCol] as string)}
                                </span>
                              )}
                          </div>
                        </th>
                      );
                    }

                    return (
                      <td key={col} data-numeric={numeric ? 'true' : undefined}>
                        {formatted}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );

  if (compact) {
    return tableElement;
  }

  return (
    <section className="studio-card overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-3.5">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h4 id={captionId} className="text-headline-semibold text-text-primary">
              {displayTitle}
            </h4>
            {metadata?.coverage?.from && metadata?.coverage?.through && (
              <span className="tabular-nums whitespace-nowrap rounded-md border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2.5 py-0.5 text-caption-2-medium text-text-tertiary">
                {metadata.coverage.from} {tr('至', 'to')} {metadata.coverage.through}
              </span>
            )}
          </div>
          {metadata?.subtitle && (
            <p className="text-caption-1-regular text-text-secondary">{metadata.subtitle}</p>
          )}
        </div>

        {hasAuditCols && (
          <Button
            variant="secondary"
            size="xs"
            icon={<RiListSettingsLine className="size-3.5" />}
            onPress={() => setShowAllCols(!showAllCols)}
          >
            {showAllCols ? tr('精简字段', 'Compact') : tr('完整字段', 'All Columns')}
          </Button>
        )}
      </div>

      <div className="p-4">
        {tableElement}
        {metadata?.source_note && (
          <p className="mt-3 border-t border-[var(--border-hairline)] px-1 pt-2.5 text-caption-2-regular text-text-tertiary">
            {tr('来源与口径：', 'Source & Basis: ')}
            {metadata.source_note}
          </p>
        )}
      </div>
    </section>
  );
}
