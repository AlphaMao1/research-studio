import { useEffect, useId, useMemo, useRef, useState } from 'react';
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

const SERIES_VARS = [
  'var(--chart-series-1)',
  'var(--chart-series-2)',
  'var(--chart-series-3)',
  'var(--chart-series-4)',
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
  height = 280,
}: SeriesBarLineChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(680);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const patternPrefix = useId().replace(/:/g, '');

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

  const margin = { top: 24, right: lineSeries.length > 0 ? 52 : 20, bottom: 32, left: 52 };
  const innerW = Math.max(120, width - margin.left - margin.right);
  const innerH = Math.max(100, height - margin.top - margin.bottom);

  const xScale = useMemo(
    () => scaleBand<string>().domain(xLabels).range([0, innerW]).paddingInner(0.32).paddingOuter(0.16),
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
          x: Math.min(rect.width - 220, Math.max(12, e.clientX - rect.left + 16)),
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
        <div className="mb-2.5 flex flex-wrap items-center gap-4 text-[12px] text-[var(--ink-secondary)]">
          {series.map((s, idx) => {
            const color = s.colorVar || SERIES_VARS[idx % SERIES_VARS.length];
            const isLine = s.kind === 'line';
            return (
              <span key={s.key} className="inline-flex items-center gap-1.5">
                {isLine ? (
                  <span className="inline-block h-[2px] w-3.5 rounded-full" style={{ backgroundColor: color }} />
                ) : (
                  <span className="inline-block h-2.5 w-2.5 rounded-[2px]" style={{ backgroundColor: color }} />
                )}
                <span>{s.label}</span>
              </span>
            );
          })}
        </div>
      )}

      <svg width={width} height={height} className="block overflow-visible">
        <defs>
          {series.map((s, idx) => {
            const color = s.colorVar || SERIES_VARS[idx % SERIES_VARS.length];
            return (
              <pattern
                key={s.key}
                id={`${patternPrefix}-hatch-${idx}`}
                width="6"
                height="6"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <rect width="6" height="6" fill="var(--chart-hatch-bg)" />
                <line x1="0" y1="0" x2="0" y2="6" stroke={color} strokeWidth="2.2" strokeOpacity="0.82" />
              </pattern>
            );
          })}
        </defs>

        <g transform={`translate(${margin.left},${margin.top})`}>
          {/* Sparse Horizontal Grid Lines (Tufte data-ink ratio) */}
          {yTicks.map((tick) => (
            <g key={tick} transform={`translate(0,${yScale(tick)})`}>
              <line
                x1={0}
                x2={innerW}
                stroke={tick === 0 ? 'var(--border-strong)' : 'var(--chart-grid)'}
                strokeWidth={1}
              />
              <text
                x={-8}
                dy="0.32em"
                textAnchor="end"
                className="tabular-nums fill-[var(--ink-tertiary)] text-[11px]"
              >
                {formatValue(tick, { unit, currency, scale, compact: scale === 1 })}
              </text>
            </g>
          ))}

          {/* Actual vs Estimate Divider */}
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
                y1={-12}
                y2={innerH}
                stroke="var(--assumption)"
                strokeWidth={1}
                strokeDasharray="3 3"
                strokeOpacity={0.75}
              />
              <text
                x={6}
                y={-4}
                className="fill-[var(--assumption)] font-mono text-[10px] font-medium"
              >
                预测期 →
              </text>
            </g>
          )}

          {/* Reference Threshold Lines */}
          {referenceLines.map((ref, idx) => {
            const ry = yScale(ref.value);
            return (
              <g key={idx} transform={`translate(0,${ry})`}>
                <line
                  x1={0}
                  x2={innerW}
                  stroke="var(--assumption)"
                  strokeWidth={1.2}
                  strokeDasharray="4 3"
                />
                <text
                  x={innerW - 4}
                  y={-5}
                  textAnchor="end"
                  className="tabular-nums fill-[var(--assumption)] text-[11px] font-medium"
                >
                  {ref.label}
                </text>
              </g>
            );
          })}

          {/* Hover Column Highlight + Bars */}
          {orderedRows.map((row, pIdx) => {
            const period = xLabels[pIdx];
            const bandX = xScale(period) ?? 0;
            const bw = xScale.bandwidth();
            const isForecast = actualIndex >= 0 ? pIdx > actualIndex : period.endsWith('E');
            const isStackedBars = stacked && barSeries.length > 1;
            const stackedBw = Math.min(bw, 54);
            const stackedX = bandX + (bw - stackedBw) / 2;
            const subBw =
              !isStackedBars && barSeries.length > 0
                ? Math.max(6, (bw - (barSeries.length - 1) * 3) / barSeries.length)
                : bw;
            let posAccumulator = 0;
            let negAccumulator = 0;

            return (
              <g
                key={period}
                onMouseEnter={() => setHoverIdx(pIdx)}
                onMouseLeave={() => setHoverIdx(null)}
              >
                <rect
                  x={bandX - 6}
                  y={0}
                  width={bw + 12}
                  height={innerH}
                  rx={4}
                  fill={hoverIdx === pIdx ? 'var(--bg-hover)' : 'transparent'}
                  opacity={0.7}
                />

                {barSeries.map((s, bIdx) => {
                  const seriesIndex = series.findIndex((item) => item.key === s.key);
                  const raw = row[s.key];
                  if (raw === null || raw === undefined || raw === '') return null;
                  const val = Number(raw);
                  if (Number.isNaN(val)) return null;

                  const color = s.colorVar || SERIES_VARS[seriesIndex % SERIES_VARS.length];
                  if (isStackedBars) {
                    const fromVal = val >= 0 ? posAccumulator : negAccumulator;
                    const toVal = fromVal + val;
                    if (val >= 0) posAccumulator = toVal;
                    else negAccumulator = toVal;
                    const yTop = yScale(Math.max(fromVal, toVal));
                    const yBot = yScale(Math.min(fromVal, toVal));
                    const segH = Math.max(1.5, yBot - yTop - (bIdx > 0 ? 1 : 0));
                    const isTopSegment = bIdx === barSeries.length - 1;
                    return (
                      <g key={s.key}>
                        <rect
                          x={stackedX}
                          y={yTop}
                          width={stackedBw}
                          height={segH}
                          rx={isTopSegment ? 2.5 : 1}
                          fill={isForecast ? `url(#${patternPrefix}-hatch-${seriesIndex})` : color}
                          stroke={isForecast ? color : 'none'}
                          strokeWidth={isForecast ? 1.1 : 0}
                        />
                        {isTopSegment && orderedRows.length <= 9 && (
                          <text
                            x={stackedX + stackedBw / 2}
                            y={yTop - 6}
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
                  const barH = Math.max(1.5, Math.abs(zeroY - yVal));
                  const bx = bandX + bIdx * (subBw + 3);

                  return (
                    <g key={s.key}>
                      <rect
                        x={bx}
                        y={barTop}
                        width={subBw}
                        height={barH}
                        rx={3}
                        fill={isForecast ? `url(#${patternPrefix}-hatch-${seriesIndex})` : color}
                        stroke={isForecast ? color : 'none'}
                        strokeWidth={isForecast ? 1.15 : 0}
                      />
                      {showDirectBarLabels && (
                        <text
                          x={bx + subBw / 2}
                          y={val >= 0 ? barTop - 6 : barTop + barH + 12}
                          textAnchor="middle"
                          className="tabular-nums fill-[var(--ink-secondary)] text-[10.5px] font-medium"
                        >
                          {formatValue(barSeries.length >= 2 && Math.abs(val) >= 100 ? Math.round(val) : val, {
                            unit: s.unit ?? unit,
                            currency: s.currency ?? currency,
                            scale: s.scale ?? scale,
                            compact: (s.scale ?? scale) === 1,
                          })}
                        </text>
                      )}
                    </g>
                  );
                })}

                <text
                  x={bandX + bw / 2}
                  y={innerH + 19}
                  textAnchor="middle"
                  className={`tabular-nums text-[11.5px] ${
                    isForecast ? 'fill-[var(--assumption)] font-medium' : 'fill-[var(--ink-secondary)]'
                  }`}
                >
                  {period}
                </text>
              </g>
            );
          })}

          {/* Line Series (with dashed segment on forecast if actualThrough present) */}
          {lineSeries.map((s) => {
            const seriesIndex = series.findIndex((item) => item.key === s.key);
            const color = s.colorVar || SERIES_VARS[seriesIndex % SERIES_VARS.length];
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
            const forecastPts =
              actualIndex >= 0 ? points.filter((p) => p.idx >= actualIndex) : [];

            return (
              <g key={s.key}>
                {actualPts.length > 1 && (
                  <path
                    d={pathGen(actualPts) ?? ''}
                    fill="none"
                    stroke={color}
                    strokeWidth={2.2}
                  />
                )}
                {forecastPts.length > 1 && (
                  <path
                    d={pathGen(forecastPts) ?? ''}
                    fill="none"
                    stroke={color}
                    strokeWidth={2.2}
                    strokeDasharray="5 3.5"
                  />
                )}
                {points.map((pt) => (
                  <circle
                    key={pt.idx}
                    cx={pt.x}
                    cy={pt.y}
                    r={hoverIdx === pt.idx ? 4.5 : 3}
                    fill={pt.idx > actualIndex && actualIndex >= 0 ? 'var(--bg-surface)' : color}
                    stroke={color}
                    strokeWidth={2}
                  />
                ))}
                {/* Direct end-of-line label when single line series */}
                {lineSeries.length === 1 && points.length > 0 && (
                  <text
                    x={points[points.length - 1].x + 6}
                    y={points[points.length - 1].y}
                    dy="0.32em"
                    className="tabular-nums text-[11px] font-medium"
                    fill={color}
                  >
                    {formatValue(points[points.length - 1].val, {
                      unit: s.unit ?? unit,
                      currency: s.currency ?? currency,
                      scale: s.scale ?? scale,
                    })}
                  </text>
                )}
              </g>
            );
          })}
        </g>
      </svg>

      {/* Pointer-Following Precision Cursor Tip (VibeDesign #009) */}
      {hoverIdx !== null && orderedRows[hoverIdx] && (
        <div
          data-export-ignore="true"
          className="pointer-events-none absolute z-10 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-surface)]/95 px-3 py-2 text-[12px] backdrop-blur-xs"
          style={{
            left: pointer ? pointer.x : undefined,
            right: pointer ? undefined : 8,
            top: pointer ? pointer.y : 4,
            boxShadow: 'var(--shadow-overlay)',
          }}
        >
          <div className="mb-1 font-mono text-[11px] font-semibold text-[var(--ink-secondary)]">
            {xLabels[hoverIdx]}
            {actualIndex >= 0 && hoverIdx > actualIndex ? ' · 预测' : ''}
          </div>
          <div className="space-y-0.5">
            {series.map((s, idx) => {
              const raw = orderedRows[hoverIdx][s.key];
              const color = s.colorVar || SERIES_VARS[idx % SERIES_VARS.length];
              return (
                <div key={s.key} className="flex items-center justify-between gap-4">
                  <span className="inline-flex items-center gap-1.5 text-[var(--ink-secondary)]">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
                    {s.label}
                  </span>
                  <span className="tabular-nums font-semibold text-[var(--ink-primary)]">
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
