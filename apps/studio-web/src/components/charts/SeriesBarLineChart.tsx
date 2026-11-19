import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { scaleBand, scaleLinear } from 'd3-scale';
import { curveMonotoneX, line as d3Line } from 'd3-shape';
import { formatValue } from '../../lib/format';

export interface SeriesItem {
  key: string;
  label: string;
  kind?: 'bar' | 'line';
  unit?: string | null;
  currency?: string | null;
  scale?: number;
  colorVar?: string;
}

interface SeriesBarLineChartProps {
  periods: string[];
  rows: Array<Record<string, string | number | null>>;
  xKey: string;
  series: SeriesItem[];
  stacked?: boolean;
  actualThrough?: string;
  unit?: string | null;
  currency?: string | null;
  scale?: number;
  referenceLines?: Array<{ value: number; label: string }>;
  height?: number;
}

const SERIES_PALETTE = [
  { base: '#2563eb', top: '#3b82f6', soft: 'rgb(37 99 235 / 0.17)' },
  { base: '#10b981', top: '#34d399', soft: 'rgb(16 185 129 / 0.17)' },
  { base: '#8b5cf6', top: '#a78bfa', soft: 'rgb(139 92 246 / 0.17)' },
  { base: '#06b6d4', top: '#22d3ee', soft: 'rgb(6 182 212 / 0.17)' },
];

export function SeriesBarLineChart({
  periods,
  rows,
  xKey,
  series,
  stacked = false,
  actualThrough,
  unit,
  currency,
  scale = 1,
  referenceLines = [],
  height = 286,
}: SeriesBarLineChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(680);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const gradPrefix = useId().replace(/:/g, '');

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const obs = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect.width;
      if (next && next > 120) setWidth(Math.floor(next));
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const orderedRows = useMemo(() => {
    if (!periods.length) return rows;
    const byPeriod = new Map(rows.map((r) => [String(r[xKey] ?? ''), r]));
    return periods.map((p) => byPeriod.get(p) ?? { [xKey]: p });
  }, [periods, rows, xKey]);

  const xLabels = useMemo(() => orderedRows.map((r) => String(r[xKey] ?? '')), [orderedRows, xKey]);
  const actualIndex = useMemo(() => {
    if (!actualThrough) return -1;
    return xLabels.indexOf(actualThrough);
  }, [xLabels, actualThrough]);

  const barSeries = series.filter((s) => (s.kind ?? 'bar') === 'bar');
  const lineSeries = series.filter((s) => s.kind === 'line');

  const margin = { top: 26, right: lineSeries.length > 0 ? 52 : 16, bottom: 34, left: 56 };
  const innerW = Math.max(120, width - margin.left - margin.right);
  const innerH = Math.max(100, height - margin.top - margin.bottom);

  const xScale = useMemo(
    () => scaleBand<string>().domain(xLabels).range([0, innerW]).paddingInner(0.30).paddingOuter(0.14),
    [xLabels, innerW],
  );

  const primaryItems = barSeries.length > 0 ? barSeries : lineSeries;

  const [yMin, yMax] = useMemo(() => {
    let minVal = 0;
    let maxVal = 0;
    for (const r of orderedRows) {
      if (stacked && barSeries.length > 1) {
        let posSum = 0;
        let negSum = 0;
        for (const s of barSeries) {
          const v = Number(r[s.key]);
          if (!Number.isNaN(v)) {
            if (v >= 0) posSum += v;
            else negSum += v;
          }
        }
        if (posSum > maxVal) maxVal = posSum;
        if (negSum < minVal) minVal = negSum;
      } else {
        for (const s of primaryItems) {
          const v = Number(r[s.key]);
          if (!Number.isNaN(v)) {
            if (v < minVal) minVal = v;
            if (v > maxVal) maxVal = v;
          }
        }
      }
    }
    for (const ref of referenceLines) {
      if (ref.value > maxVal) maxVal = ref.value;
      if (ref.value < minVal) minVal = ref.value;
    }
    if (maxVal === minVal) maxVal = minVal + 10;
    return [minVal < 0 ? minVal * 1.12 : 0, maxVal * 1.16];
  }, [orderedRows, primaryItems, referenceLines, stacked, barSeries]);

  const yScale = useMemo(
    () => scaleLinear().domain([yMin, yMax]).nice(4).range([innerH, 0]),
    [yMin, yMax, innerH],
  );

  const secondaryScale = useMemo(() => {
    if (!barSeries.length || !lineSeries.length) return yScale;
    let lo = 0;
    let hi = 0;
    for (const r of orderedRows) {
      for (const s of lineSeries) {
        const v = Number(r[s.key]);
        if (!Number.isNaN(v)) {
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      }
    }
    if (hi === lo) hi = lo + 10;
    return scaleLinear()
      .domain([lo < 0 ? lo * 1.15 : 0, hi * 1.18])
      .nice(4)
      .range([innerH, 0]);
  }, [barSeries.length, lineSeries, orderedRows, innerH, yScale]);

  const yTicks = yScale.ticks(4);
  const zeroY = yScale(0);
  const showDirectBarLabels = orderedRows.length <= 9 && barSeries.length <= 2;

  return (
    <div
      ref={containerRef}
      onMouseMove={(e) => {
        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect) return;
        setPointer({
          x: Math.min(rect.width - 216, Math.max(12, e.clientX - rect.left + 16)),
          y: Math.max(4, e.clientY - rect.top - 42),
        });
      }}
      onMouseLeave={() => {
        setHoverIdx(null);
        setPointer(null);
      }}
      className="relative w-full select-none"
    >
      {series.length > 1 && (
        <div className="mb-3 flex flex-wrap items-center gap-4 text-caption-1-medium text-text-secondary">
          {series.map((s, idx) => {
            const pal = SERIES_PALETTE[idx % SERIES_PALETTE.length];
            const isLine = s.kind === 'line';
            return (
              <span key={s.key} className="inline-flex items-center gap-1.5">
                {isLine ? (
                  <span className="inline-block h-0.5 w-3.5 rounded-full" style={{ backgroundColor: pal.base }} />
                ) : (
                  <span className="inline-block size-2.5 rounded-[3px]" style={{ backgroundColor: pal.base }} />
                )}
                <span>{s.label}</span>
              </span>
            );
          })}
        </div>
      )}

      <svg width={width} height={height} className="block overflow-visible">
        <defs>
          {SERIES_PALETTE.map((pal, idx) => (
            <linearGradient key={idx} id={`${gradPrefix}-bar-${idx}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={pal.top} />
              <stop offset="100%" stopColor={pal.base} />
            </linearGradient>
          ))}
        </defs>

        <g transform={`translate(${margin.left},${margin.top})`}>
          {/* Ultra-clean faint horizontal grid */}
          {yTicks.map((tick) => (
            <g key={tick} transform={`translate(0,${yScale(tick)})`}>
              <line
                x1={0}
                x2={innerW}
                stroke={tick === 0 ? 'var(--border-strong)' : 'var(--chart-grid)'}
                strokeWidth={1}
              />
              <text
                x={-10}
                dy="0.32em"
                textAnchor="end"
                className="tabular-nums fill-[var(--ink-tertiary)] text-[11px]"
              >
                {formatValue(tick, { unit, currency, scale, compact: scale === 1 })}
              </text>
            </g>
          ))}

          {/* Subtle Forecast Boundary Line */}
          {actualIndex >= 0 && actualIndex < xLabels.length - 1 && (
            <g
              transform={`translate(${
                ((xScale(xLabels[actualIndex]) ?? 0) +
                  xScale.bandwidth() +
                  (xScale(xLabels[actualIndex + 1]) ?? 0)) /
                2
              }, 0)`}
            >
              <line
                y1={-8}
                y2={innerH}
                stroke="var(--border-strong)"
                strokeWidth={1}
                strokeDasharray="4 4"
              />
              <text
                x={8}
                y={2}
                className="fill-[var(--ink-tertiary)] text-[10.5px] font-medium"
              >
                预测 →
              </text>
            </g>
          )}

          {/* Soft Track Pills + Animated Bars */}
          {orderedRows.map((row, pIdx) => {
            const period = xLabels[pIdx];
            const bandX = xScale(period) ?? 0;
            const bw = xScale.bandwidth();
            const isForecast = actualIndex >= 0 ? pIdx > actualIndex : period.endsWith('E');
            const isStackedBars = stacked && barSeries.length > 1;
            const stackedBw = Math.min(bw, 52);
            const stackedX = bandX + (bw - stackedBw) / 2;
            const subBw =
              !isStackedBars && barSeries.length > 0
                ? Math.max(8, (bw - (barSeries.length - 1) * 4) / barSeries.length)
                : bw;
            let posAccumulator = 0;
            let negAccumulator = 0;

            return (
              <g
                key={period}
                onMouseEnter={() => setHoverIdx(pIdx)}
                onMouseLeave={() => setHoverIdx(null)}
              >
                {/* BoardUI-style soft rounded background track */}
                <rect
                  x={isStackedBars ? stackedX - 4 : bandX - 5}
                  y={0}
                  width={isStackedBars ? stackedBw + 8 : bw + 10}
                  height={innerH}
                  rx={10}
                  fill={
                    hoverIdx === pIdx
                      ? 'var(--bg-hover)'
                      : barSeries.length === 1 || isStackedBars
                        ? 'var(--chart-track-bg)'
                        : 'transparent'
                  }
                  opacity={hoverIdx === pIdx ? 0.95 : 0.65}
                  style={{ transition: 'fill 150ms ease, opacity 150ms ease' }}
                />

                {barSeries.map((s, bIdx) => {
                  const seriesIndex = series.findIndex((item) => item.key === s.key);
                  const pal = SERIES_PALETTE[seriesIndex % SERIES_PALETTE.length];
                  const raw = row[s.key];
                  if (raw === null || raw === undefined || raw === '') return null;
                  const val = Number(raw);
                  if (Number.isNaN(val)) return null;

                  if (isStackedBars) {
                    const fromVal = val >= 0 ? posAccumulator : negAccumulator;
                    const toVal = fromVal + val;
                    if (val >= 0) posAccumulator = toVal;
                    else negAccumulator = toVal;
                    const yTop = yScale(Math.max(fromVal, toVal));
                    const yBot = yScale(Math.min(fromVal, toVal));
                    const segH = Math.max(2, yBot - yTop - (bIdx > 0 ? 1.5 : 0));
                    const isTopSegment = bIdx === barSeries.length - 1;
                    return (
                      <g key={s.key}>
                        <motion.rect
                          initial={false}
                          animate={{ y: yTop, height: segH }}
                          transition={{ type: 'spring', stiffness: 300, damping: 30 }}
                          x={stackedX}
                          width={stackedBw}
                          rx={isTopSegment ? 6 : 3}
                          fill={isForecast ? pal.soft : `url(#${gradPrefix}-bar-${seriesIndex % SERIES_PALETTE.length})`}
                          stroke={isForecast ? pal.base : 'none'}
                          strokeOpacity={isForecast ? 0.45 : 0}
                          strokeWidth={isForecast ? 1.2 : 0}
                        />
                        {isTopSegment && orderedRows.length <= 9 && (
                          <text
                            x={stackedX + stackedBw / 2}
                            y={yTop - 7}
                            textAnchor="middle"
                            className="tabular-nums fill-[var(--ink-secondary)] text-[11px] font-medium"
                          >
                            {formatValue(posAccumulator, {
                              unit: s.unit ?? unit,
                              currency: s.currency ?? currency,
                              scale: s.scale ?? scale,
                              compact: (s.scale ?? scale) === 1,
                            })}
                          </text>
                        )}
                      </g>
                    );
                  }

                  const yVal = yScale(val);
                  const barTop = Math.min(yVal, zeroY);
                  const barH = Math.max(2, Math.abs(zeroY - yVal));
                  const bx = bandX + bIdx * (subBw + 4);

                  return (
                    <g key={s.key}>
                      <motion.rect
                        initial={false}
                        animate={{ y: barTop, height: barH }}
                        transition={{ type: 'spring', stiffness: 300, damping: 30 }}
                        x={bx}
                        width={subBw}
                        rx={6}
                        fill={isForecast ? pal.soft : `url(#${gradPrefix}-bar-${seriesIndex % SERIES_PALETTE.length})`}
                        stroke={isForecast ? pal.base : 'none'}
                        strokeOpacity={isForecast ? 0.35 : 0}
                        strokeWidth={isForecast ? 1 : 0}
                      />
                      {/* Crisp solid top accent cap on forecast bars */}
                      {isForecast && barH > 6 && (
                        <motion.rect
                          initial={false}
                          animate={{ y: barTop }}
                          transition={{ type: 'spring', stiffness: 300, damping: 30 }}
                          x={bx + 1}
                          width={Math.max(2, subBw - 2)}
                          height={2.5}
                          rx={1.25}
                          fill={pal.base}
                        />
                      )}
                      {showDirectBarLabels && (
                        <motion.text
                          initial={false}
                          animate={{ y: val >= 0 ? barTop - 7 : barTop + barH + 12 }}
                          transition={{ type: 'spring', stiffness: 300, damping: 30 }}
                          x={bx + subBw / 2}
                          textAnchor="middle"
                          className="tabular-nums fill-[var(--ink-secondary)] text-[10.5px] font-medium"
                        >
                          {formatValue(barSeries.length >= 2 && Math.abs(val) >= 100 ? Math.round(val) : val, {
                            unit: s.unit ?? unit,
                            currency: s.currency ?? currency,
                            scale: s.scale ?? scale,
                            compact: (s.scale ?? scale) === 1,
                          })}
                        </motion.text>
                      )}
                    </g>
                  );
                })}

                <text
                  x={bandX + bw / 2}
                  y={innerH + 20}
                  textAnchor="middle"
                  className={`tabular-nums text-[11.5px] ${
                    isForecast ? 'fill-[var(--ink-secondary)] font-medium' : 'fill-[var(--ink-tertiary)]'
                  }`}
                >
                  {period}
                </text>
              </g>
            );
          })}

          {/* Line Series */}
          {lineSeries.map((s) => {
            const seriesIndex = series.findIndex((item) => item.key === s.key);
            const pal = SERIES_PALETTE[seriesIndex % SERIES_PALETTE.length];
            const scaleY = barSeries.length > 0 ? secondaryScale : yScale;
            const points = orderedRows
              .map((r, idx) => {
                const raw = r[s.key];
                if (raw === null || raw === undefined || raw === '') return null;
                const val = Number(raw);
                if (Number.isNaN(val)) return null;
                const px = (xScale(xLabels[idx]) ?? 0) + xScale.bandwidth() / 2;
                return { idx, x: px, y: scaleY(val), val };
              })
              .filter((p): p is { idx: number; x: number; y: number; val: number } => p !== null);

            if (!points.length) return null;
            const pathGen = d3Line<{ x: number; y: number }>()
              .x((d) => d.x)
              .y((d) => d.y)
              .curve(curveMonotoneX);

            const actualPts = actualIndex >= 0 ? points.filter((p) => p.idx <= actualIndex) : points;
            const forecastPts = actualIndex >= 0 ? points.filter((p) => p.idx >= actualIndex) : [];

            return (
              <g key={s.key}>
                {actualPts.length > 1 && (
                  <path
                    d={pathGen(actualPts) ?? ''}
                    fill="none"
                    stroke={pal.base}
                    strokeWidth={2.4}
                    strokeLinecap="round"
                  />
                )}
                {forecastPts.length > 1 && (
                  <path
                    d={pathGen(forecastPts) ?? ''}
                    fill="none"
                    stroke={pal.base}
                    strokeWidth={2.4}
                    strokeDasharray="5 4"
                    strokeLinecap="round"
                  />
                )}
                {points.map((pt) => (
                  <circle
                    key={pt.idx}
                    cx={pt.x}
                    cy={pt.y}
                    r={hoverIdx === pt.idx ? 4.5 : 3.2}
                    fill={pt.idx > actualIndex && actualIndex >= 0 ? 'var(--bg-surface)' : pal.base}
                    stroke={pal.base}
                    strokeWidth={2}
                  />
                ))}
              </g>
            );
          })}
        </g>
      </svg>

      {/* Pointer-Following Floating Callout */}
      {hoverIdx !== null && orderedRows[hoverIdx] && (
        <div
          data-export-ignore="true"
          className="pointer-events-none absolute z-20 rounded-xl border border-separator-border bg-background-primary-default/95 px-3.5 py-2.5 text-caption-1-regular shadow-lg backdrop-blur-md"
          style={{
            left: pointer ? pointer.x : undefined,
            right: pointer ? undefined : 8,
            top: pointer ? pointer.y : 4,
          }}
        >
          <div className="mb-1.5 flex items-center justify-between gap-3 text-caption-1-semibold text-text-primary">
            <span>{xLabels[hoverIdx]}</span>
            {actualIndex >= 0 && hoverIdx > actualIndex && (
              <span className="rounded-full bg-accent-100 px-1.5 py-0 text-caption-2-medium text-accent-700 dark:bg-accent-950 dark:text-accent-300">
                预测
              </span>
            )}
          </div>
          <div className="space-y-1">
            {series.map((s, idx) => {
              const raw = orderedRows[hoverIdx][s.key];
              const pal = SERIES_PALETTE[idx % SERIES_PALETTE.length];
              return (
                <div key={s.key} className="flex items-center justify-between gap-5">
                  <span className="inline-flex items-center gap-1.5 text-text-secondary">
                    <span className="size-2 rounded-full" style={{ backgroundColor: pal.base }} />
                    {s.label}
                  </span>
                  <span className="tabular-nums text-caption-1-semibold text-text-primary">
                    {formatValue(raw, {
                      unit: s.unit ?? unit,
                      currency: s.currency ?? currency,
                      scale: s.scale ?? scale,
                      compact: (s.scale ?? scale) === 1,
                    })}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
