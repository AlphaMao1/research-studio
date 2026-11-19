import { useId, useMemo } from 'react';
import { scaleLinear } from 'd3-scale';
import { area as d3Area, curveMonotoneX, line as d3Line } from 'd3-shape';

interface SparklineCardProps {
  label: string;
  valueText: string;
  periodTag?: string | null;
  deltaText?: string | null;
  deltaPositive?: boolean;
  trendValues?: number[];
  hero?: boolean;
}

/**
 * Compact SingleValue + Sparkline metric card inspired by Dynatrace Strato SingleValue/Sparkline.
 * Cleanly replaces raw formula strings with readable YoY / period trajectory context.
 */
export function SparklineCard({
  label,
  valueText,
  periodTag,
  deltaText,
  deltaPositive,
  trendValues = [],
  hero = false,
}: SparklineCardProps) {
  const gradId = useId().replace(/:/g, '');
  const w = 88;
  const h = 28;

  const paths = useMemo(() => {
    if (trendValues.length < 2) return null;
    const minV = Math.min(...trendValues);
    const maxV = Math.max(...trendValues);
    const x = scaleLinear()
      .domain([0, trendValues.length - 1])
      .range([2, w - 2]);
    const y = scaleLinear()
      .domain([minV === maxV ? minV - 1 : minV, maxV === minV ? maxV + 1 : maxV])
      .range([h - 3, 3]);

    const lineGen = d3Line<number>()
      .x((_, i) => x(i))
      .y((d) => y(d))
      .curve(curveMonotoneX);

    const areaGen = d3Area<number>()
      .x((_, i) => x(i))
      .y0(h)
      .y1((d) => y(d))
      .curve(curveMonotoneX);

    return {
      line: lineGen(trendValues) ?? '',
      area: areaGen(trendValues) ?? '',
    };
  }, [trendValues]);

  const strokeColor = hero ? 'var(--accent)' : 'var(--chart-series-1)';

  return (
    <div
      className={`studio-squircle flex flex-col justify-between rounded-[12px] border p-4 ${
        hero
          ? 'border-[var(--accent)]/28 bg-[var(--accent-soft)]'
          : 'border-[var(--border-hairline)] bg-[var(--bg-surface)]'
      }`}
      style={hero ? undefined : { boxShadow: 'var(--shadow-card)' }}
    >
      <div className="flex items-center justify-between gap-2">
        <span
          className={`truncate text-[12.5px] font-medium ${
            hero ? 'text-[var(--accent)]' : 'text-[var(--ink-secondary)]'
          }`}
        >
          {label}
        </span>
        {periodTag && (
          <span className="shrink-0 rounded-[4px] bg-[var(--bg-canvas)]/80 px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--ink-tertiary)]">
            {periodTag}
          </span>
        )}
      </div>

      <div className="mt-2.5 flex items-end justify-between gap-3">
        <div>
          <div
            className={`tabular-nums font-bold leading-none tracking-[-0.025em] ${
              hero
                ? 'text-[30px] text-[var(--accent)]'
                : 'text-[22px] text-[var(--ink-primary)]'
            }`}
          >
            {valueText}
          </div>
          {deltaText && (
            <div
              className={`tabular-nums mt-1.5 text-[11.5px] font-medium ${
                deltaPositive === undefined
                  ? 'text-[var(--ink-tertiary)]'
                  : deltaPositive
                    ? 'text-[var(--positive)]'
                    : 'text-[var(--negative)]'
              }`}
            >
              {deltaText}
            </div>
          )}
        </div>

        {paths && (
          <svg width={w} height={h} className="shrink-0 overflow-visible" aria-hidden="true">
            <defs>
              <linearGradient id={`${gradId}-fill`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={strokeColor} stopOpacity={0.22} />
                <stop offset="100%" stopColor={strokeColor} stopOpacity={0.0} />
              </linearGradient>
            </defs>
            <path d={paths.area} fill={`url(#${gradId}-fill)`} />
            <path d={paths.line} fill="none" stroke={strokeColor} strokeWidth={1.8} />
          </svg>
        )}
      </div>
    </div>
  );
}
