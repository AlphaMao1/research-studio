import type { SensitivityResult } from '../../api/types';
import { formatValue } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import { cx } from '@/utils/cx';

interface SensitivityMatrixViewProps {
  sensitivity: SensitivityResult;
  xLabel: string;
  yLabel: string;
  xUnit?: string | null;
  yUnit?: string | null;
  activeX?: number | null;
  activeY?: number | null;
  outputUnit?: string | null;
  outputCurrency?: string | null;
  outputScale?: number;
}

export function SensitivityMatrixView({
  sensitivity,
  xLabel,
  yLabel,
  xUnit,
  yUnit,
  activeX,
  activeY,
  outputUnit,
  outputCurrency,
  outputScale = 1,
}: SensitivityMatrixViewProps) {
  const { tr } = useI18n();
  const flat = sensitivity.matrix.flat().filter((v): v is number => typeof v === 'number');
  const min = flat.length ? Math.min(...flat) : 0;
  const max = flat.length ? Math.max(...flat) : 1;
  const span = Math.max(1e-9, max - min);

  const cellStyle = (val: number | null) => {
    if (val === null) return { backgroundColor: 'var(--bg-subtle)' };
    if (min < 0 && max > 0) {
      if (val < 0) {
        const ratio = Math.min(1, Math.abs(val / min));
        return {
          backgroundColor: `color-mix(in oklab, var(--negative) ${Math.round(8 + ratio * 22)}%, var(--bg-surface))`,
        };
      }
      const ratio = Math.min(1, val / max);
      return {
        backgroundColor: `color-mix(in oklab, var(--accent) ${Math.round(6 + ratio * 24)}%, var(--bg-surface))`,
      };
    }
    const ratio = (val - min) / span;
    return {
      backgroundColor: `color-mix(in oklab, var(--accent) ${Math.round(5 + ratio * 24)}%, var(--bg-surface))`,
    };
  };

  return (
    <div className="overflow-x-auto">
      <div className="mb-2.5 flex items-center justify-between text-caption-1-regular text-text-tertiary">
        <span>{tr(`行：${yLabel}`, `Row: ${yLabel}`)}</span>
        <span>{tr(`列：${xLabel}`, `Col: ${xLabel}`)}</span>
      </div>
      <table className="w-full border-separate border-spacing-1 text-[12.5px]">
        <thead>
          <tr>
            <th className="w-[108px] whitespace-nowrap rounded-lg bg-background-secondary-default px-3 py-2 text-left text-caption-1-medium text-text-tertiary">
              {tr('行 \\ 列', 'Row \\ Col')}
            </th>
            {sensitivity.x.values.map((xv) => (
              <th
                key={xv}
                className="tabular-nums rounded-lg bg-background-secondary-default px-3 py-2 text-right text-caption-1-semibold text-text-secondary"
              >
                {formatValue(xv, { unit: xUnit })}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sensitivity.y.values.map((yv, rIdx) => (
            <tr key={yv}>
              <th
                scope="row"
                className="tabular-nums rounded-lg bg-background-secondary-default px-3 py-2 text-left text-caption-1-semibold text-text-secondary"
              >
                {formatValue(yv, { unit: yUnit })}
              </th>
              {sensitivity.x.values.map((xv, cIdx) => {
                const val = sensitivity.matrix[rIdx]?.[cIdx] ?? null;
                const isCurrent =
                  activeX !== null &&
                  activeX !== undefined &&
                  activeY !== null &&
                  activeY !== undefined &&
                  Math.abs(xv - activeX) < 1e-6 &&
                  Math.abs(yv - activeY) < 1e-6;
                return (
                  <td
                    key={xv}
                    style={cellStyle(val)}
                    className={cx(
                      'tabular-nums rounded-lg px-3 py-2 text-right transition-all duration-150',
                      isCurrent
                        ? 'font-semibold text-text-primary ring-2 ring-accent-500 shadow-xs'
                        : 'font-medium text-text-primary',
                    )}
                  >
                    {formatValue(val, {
                      unit: outputUnit,
                      currency: outputCurrency,
                      scale: outputScale,
                      compact: outputScale === 1,
                    })}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
