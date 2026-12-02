import { useId, useMemo } from 'react';
import {
  RiArrowDownCircleFill,
  RiArrowUpCircleFill,
  RiIndeterminateCircleFill,
} from '@remixicon/react';
import { scaleLinear } from 'd3-scale';
import { area as d3Area, curveMonotoneX, line as d3Line } from 'd3-shape';
import { cx } from '@/utils/cx';
import { useI18n } from '../../lib/i18n';

export interface ScenarioSpectrumStop {
  id: string;
  label: string;
  value: number;
  formatted: string;
}

interface SparklineCardProps {
  label: string;
  valueText: string;
  periodTag?: string | null;
  deltaText?: string | null;
  deltaPositive?: boolean;
  trendValues?: number[];
  hero?: boolean;
  currentValue?: number | null;
  scenarioSpectrum?: ScenarioSpectrumStop[];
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
  currentValue,
  scenarioSpectrum,
}: SparklineCardProps) {
  const { tr } = useI18n();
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
      lastX: x(trendValues.length - 1),
      lastY: y(trendValues[trendValues.length - 1]!),
    };
  }, [trendValues, w, h]);

  const strokeColor =
    deltaPositive === false ? 'var(--negative)' : hero ? 'var(--chart-series-1)' : 'var(--positive)';

  const spectrumInfo = useMemo(() => {
    if (!hero || !scenarioSpectrum || scenarioSpectrum.length < 2) return null;
    const sorted = [...scenarioSpectrum].sort((a, b) => a.value - b.value);
    const lo = sorted[0]!.value;
    const hi = sorted[sorted.length - 1]!.value;
    if (hi <= lo) return null;
    const pct = (val: number) => Math.max(2, Math.min(98, ((val - lo) / (hi - lo)) * 100));
    const livePos = typeof currentValue === 'number' ? pct(currentValue) : null;
    return { stops: sorted, pct, livePos };
  }, [hero, scenarioSpectrum, currentValue]);

  const { caption, pill } = useMemo(() => {
    if (!deltaText) return { caption: periodTag || tr('测算结果', 'Output'), pill: null };
    const m = /^(.+?)\s+([+-]?\d+(?:\.\d+)?(?:%|pct|x)?)$/.exec(deltaText.trim());
    if (m) return { caption: m[1], pill: m[2] };
    return { caption: deltaText, pill: null };
  }, [deltaText, periodTag, tr]);

  const DeltaIcon =
    deltaPositive === undefined
      ? RiIndeterminateCircleFill
      : deltaPositive
        ? RiArrowUpCircleFill
        : RiArrowDownCircleFill;

  return (
    <section
      className={cx(
        '@container flex h-full min-w-0 flex-col justify-between p-4',
        hero ? 'studio-card-hero' : 'studio-card',
      )}
    >
      <div>
        {/* Row 1: Full-width title + period badge */}
        <div className="flex min-w-0 items-start justify-between gap-2">
          <p
            className={cx(
              'min-w-0 text-[12.5px] font-medium leading-snug text-text-secondary',
              hero ? 'line-clamp-2' : 'truncate',
            )}
            title={label}
          >
            {label}
          </p>
          {periodTag && (
            <span className="shrink-0 whitespace-nowrap rounded-md border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2 py-0.5 font-mono text-[10.5px] font-medium text-text-tertiary">
              {periodTag}
            </span>
          )}
        </div>

        {/* Row 2: Numeral + right-aligned sparkline */}
        <div className="mt-2.5 flex flex-wrap items-end justify-between gap-x-2.5 gap-y-1.5">
          <p
            title={valueText}
            className={cx(
              'whitespace-nowrap font-mono font-semibold text-text-primary tabular-nums tracking-tight',
              hero
                ? 'text-[clamp(1.5rem,11cqi,2.05rem)] leading-[1.12]'
                : 'text-[clamp(1.125rem,8cqi,1.375rem)] leading-[1.2]',
            )}
          >
            {valueText}
          </p>

          {paths && (
            <svg width={w} height={h} className="ms-auto mb-0.5 shrink-0 overflow-visible" aria-hidden>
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
              <circle
                cx={paths.lastX}
                cy={paths.lastY}
                r={2.75}
                fill="var(--bg-surface)"
                stroke={strokeColor}
                strokeWidth={1.75}
              />
            </svg>
          )}
        </div>

        {/* Live Bear–Base–Bull Valuation Spectrum Bar on Hero Card */}
        {spectrumInfo && (
          <div className="mt-3.5 space-y-1.5">
            <div className="relative h-2 w-full rounded-full bg-[var(--bg-well)] ring-1 ring-[var(--border-hairline)]">
              <div
                className="absolute inset-y-0 rounded-full opacity-75"
                style={{
                  left: `${spectrumInfo.pct(spectrumInfo.stops[0]!.value)}%`,
                  right: `${100 - spectrumInfo.pct(spectrumInfo.stops[spectrumInfo.stops.length - 1]!.value)}%`,
                  background:
                    'linear-gradient(90deg, var(--negative) 0%, var(--chart-series-1) 55%, var(--positive) 100%)',
                }}
              />
              {spectrumInfo.stops.map((st) => (
                <span
                  key={st.id}
                  title={`${st.label}: ${st.formatted}`}
                  className="absolute top-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[var(--bg-surface)] bg-text-secondary/70"
                  style={{ left: `${spectrumInfo.pct(st.value)}%` }}
                />
              ))}
              {spectrumInfo.livePos !== null && (
                <span
                  aria-hidden="true"
                  className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--bg-surface)] bg-accent-600 shadow-sm dark:bg-accent-400"
                  style={{ left: `${spectrumInfo.livePos}%` }}
                />
              )}
            </div>
            <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-text-tertiary tabular-nums">
              <span className="truncate">
                {spectrumInfo.stops[0]!.label} <strong className="text-text-secondary">{spectrumInfo.stops[0]!.formatted}</strong>
              </span>
              <span className="truncate text-right">
                {spectrumInfo.stops[spectrumInfo.stops.length - 1]!.label}{' '}
                <strong className="text-text-secondary">{spectrumInfo.stops[spectrumInfo.stops.length - 1]!.formatted}</strong>
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Row 3: Recessed Footer Strip */}
      <div className="studio-well mt-3.5 flex w-full items-center justify-between gap-2 py-1.5 ps-2.5 pe-1.5">
        <span className="min-w-0 truncate text-caption-2-medium text-text-secondary">
          {caption}
        </span>
        {pill ? (
          <span
            className={cx(
              'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full py-0.5 ps-1 pe-2 tabular-nums text-caption-2-semibold',
              deltaPositive === false
                ? 'bg-status-rose-background text-status-rose-text'
                : 'bg-status-lime-background text-status-lime-text',
            )}
          >
            <DeltaIcon className="size-3.5 shrink-0" aria-hidden />
            <span>{pill}</span>
          </span>
        ) : (
          <span className="shrink-0 whitespace-nowrap rounded-md bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-text-tertiary">
            {tr('当前值', 'Current')}
          </span>
        )}
      </div>
    </section>
  );
}
