import { useId, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import type { ColumnDefinition, TableMetadata } from '../../api/types';
import { formatValue, measureBadgeLabel, scaleSuffix } from '../../lib/format';

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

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
  maxHeight = 440,
  compact = false,
}: DataTableViewProps) {
  const captionId = useId();
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'ascending' | 'descending'>('ascending');
  const [announcement, setAnnouncement] = useState('');

  const colDefs = useMemo(() => {
    const map: Record<string, ColumnDefinition> = {};
    for (const def of metadata?.columns ?? []) {
      map[def.col_id] = def;
    }
    return map;
  }, [metadata]);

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
  }, [rows, sortCol, sortDir, colDefs]);

  const handleSort = (col: string) => {
    const nextDir: 'ascending' | 'descending' =
      sortCol === col ? (sortDir === 'ascending' ? 'descending' : 'ascending') : 'ascending';
    setSortCol(col);
    setSortDir(nextDir);
    const label = colDefs[col]?.label || col;
    setAnnouncement(`已按 ${label} ${nextDir === 'ascending' ? '升序' : '降序'}排列，共 ${rows.length} 行`);
  };

  const rowDimMap = metadata?.row_dimensions ?? {};
  const rowMeasureCol = rowDimMap.measure_kind;
  const rowCurrencyCol = rowDimMap.currency;
  const rowUnitCol = rowDimMap.unit;

  const displayTitle = title || metadata?.title || metadata?.table_id || '数据表';

  return (
    <div className="space-y-2">
      {!compact && (
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="flex items-baseline gap-2.5">
            <h4 id={captionId} className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
              {displayTitle}
            </h4>
            {metadata?.subtitle && (
              <span className="text-[12px] text-[var(--ink-tertiary)]">{metadata.subtitle}</span>
            )}
          </div>
          <div className="flex items-center gap-2 text-[11.5px] text-[var(--ink-tertiary)]">
            {metadata?.coverage?.from && metadata?.coverage?.through && (
              <span className="tabular-nums">
                区间 {metadata.coverage.from} — {metadata.coverage.through}
              </span>
            )}
            {metadata?.data_version && (
              <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10.5px]">
                v:{metadata.data_version.slice(0, 8)}
              </span>
            )}
          </div>
        </div>
      )}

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
              {columns.map((col) => {
                const def = colDefs[col];
                const numeric = isNumericCol(col);
                const sorted = sortCol === col ? sortDir : undefined;
                const unitHint = def ? scaleSuffix(def.scale, def.currency, def.unit) : '';
                return (
                  <th
                    key={col}
                    scope="col"
                    data-numeric={numeric ? 'true' : undefined}
                    aria-sort={sorted}
                  >
                    <button type="button" onClick={() => handleSort(col)}>
                      <span>
                        {def?.label || col}
                        {unitHint && (
                          <span className="ml-1 font-normal text-[11px] text-[var(--ink-muted)]">
                            ({unitHint})
                          </span>
                        )}
                      </span>
                      {sorted === 'ascending' && <ArrowUp className="h-3 w-3 shrink-0" aria-hidden="true" />}
                      {sorted === 'descending' && <ArrowDown className="h-3 w-3 shrink-0" aria-hidden="true" />}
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
                  {columns.map((col, cIdx) => {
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
                          <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--ink-secondary)]">
                            <span
                              className="h-1.5 w-1.5 rounded-full"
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

                    const formatted = numeric
                      ? formatValue(val, {
                          unit: cellUnit,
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
                              !columns.includes(rowMeasureCol) &&
                              typeof row[rowMeasureCol] === 'string' && (
                                <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10.5px] font-normal text-[var(--ink-tertiary)]">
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

      {metadata?.source_note && (
        <p className="text-[11.5px] text-[var(--ink-tertiary)]">来源与口径：{metadata.source_note}</p>
      )}
    </div>
  );
}
