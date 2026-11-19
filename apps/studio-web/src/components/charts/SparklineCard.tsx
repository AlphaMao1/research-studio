import { useId, useMemo } from 'react';
import {
  RiArrowDownCircleFill,
  RiArrowUpCircleFill,
  RiIndeterminateCircleFill,
} from '@remixicon/react';
import { scaleLinear } from 'd3-scale';
import { area as d3Area, curveMonotoneX, line as d3Line } from 'd3-shape';
import { cx } from '@/utils/cx';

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
 * BoardUI FooterStatCard recipe with clean vertical separation:
 * 1. Top row: full-width single-line label + period badge (never collides with sparkline)
 * 2. Middle row: crisp ink-black numeral + compact right-aligned trend sparkline
 * 3. Bottom row: floating white inner footer band + non-wrapping lime/rose delta pill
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
  const w = hero ? 96 : 72;
  const h = hero ? 32 : 26;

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
  }, [trendValues, w, h]);

  const strokeColor =
    deltaPositive === false ? '#f43f5e' : hero ? '#2563eb' : '#10b981';

  const { caption, pill } = useMemo(() => {
    if (!deltaText) return { caption: periodTag || '测算结果', pill: null };
    const m = /^(.+?)\s+([+-]?\d+(?:\.\d+)?(?:%|pct|x)?)$/.exec(deltaText.trim());
    if (m) return { caption: m[1], pill: m[2] };
    return { caption: deltaText, pill: null };
  }, [deltaText, periodTag]);

  const DeltaIcon =
    deltaPositive === undefined
      ? RiIndeterminateCircleFill
      : deltaPositive
        ? RiArrowUpCircleFill
        : RiArrowDownCircleFill;

  return (
    <section className="flex h-full min-w-0 flex-col justify-between rounded-2xl bg-background-secondary-default p-2">
      <div className="px-2.5 pt-2 pb-3">
        {/* Row 1: Full-width title + period badge */}
        <div className="flex min-w-0 items-center justify-between gap-2">
          <p className="truncate text-body-2-medium text-text-secondary" title={label}>
            {label}
          </p>
          {periodTag && (
            <span className="shrink-0 whitespace-nowrap rounded-full bg-background-inner-default px-2 py-0.5 text-caption-2-medium text-text-tertiary shadow-2xs">
              {periodTag}
            </span>
          )}
        </div>

        {/* Row 2: Numeral + right-aligned sparkline */}
        <div className="mt-2 flex items-end justify-between gap-2.5">
          <p
            className={cx(
              'min-w-0 truncate whitespace-nowrap text-text-primary tabular-nums tracking-tight',
              hero ? 'text-[28px] leading-8 font-semibold' : 'text-[22px] leading-7 font-semibold',
            )}
          >
            {valueText}
          </p>

          {paths && (
            <svg width={w} height={h} className="mb-0.5 shrink-0 overflow-visible" aria-hidden>
              <defs>
                <linearGradient id={`${gradId}-fill`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={strokeColor} stopOpacity={0.24} />
                  <stop offset="100%" stopColor={strokeColor} stopOpacity={0.0} />
                </linearGradient>
              </defs>
              <path d={paths.area} fill={`url(#${gradId}-fill)`} />
              <path
                d={paths.line}
                fill="none"
                stroke={strokeColor}
                strokeWidth={2}
                strokeLinecap="round"
              />
            </svg>
          )}
        </div>
      </div>

      {/* Row 3: Floating White Inner Footer Band */}
      <div className="mt-auto flex w-full items-center justify-between gap-2 rounded-xl bg-background-inner-default py-1.5 ps-2.5 pe-1.5 shadow-card">
        <span className="min-w-0 truncate text-caption-1-regular text-text-secondary">
          {caption}
        </span>
        {pill ? (
          <span
            className={cx(
              'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full py-0.5 ps-1 pe-2 tabular-nums text-caption-1-semibold',
              deltaPositive === false
                ? 'bg-status-rose-background text-status-rose-text'
                : 'bg-status-lime-background text-status-lime-text',
            )}
          >
            <DeltaIcon className="size-3.5 shrink-0" aria-hidden />
            <span>{pill}</span>
          </span>
        ) : (
          <span className="shrink-0 whitespace-nowrap rounded-full bg-background-secondary-default px-2 py-0.5 text-caption-2-medium text-text-tertiary">
            当前值
          </span>
        )}
      </div>
    </section>
  );
}
