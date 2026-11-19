import { useEffect, useMemo, useRef, useState } from 'react';
import { scaleBand, scaleLinear } from 'd3-scale';
import type { WaterfallStep } from '../../api/types';
import { formatValue } from '../../lib/format';

interface WaterfallBridgeChartProps {
  start: number;
  end: number;
  steps: WaterfallStep[];
  startLabel?: string;
  endLabel?: string;
  termLabels?: Record<string, string>;
  unit?: string | null;
  currency?: string | null;
  scale?: number;
  isAdditiveFromZero?: boolean;
  height?: number;
}

interface BarDatum {
  id: string;
  label: string;
  from: number;
  to: number;
  delta: number;
  kind: 'anchor' | 'positive' | 'negative';
}

export function WaterfallBridgeChart({
  start,
  end,
  steps,
  startLabel = '基准起点',
  endLabel = '推演终点',
  termLabels = {},
  unit,
  currency,
  scale = 1,
  isAdditiveFromZero = false,
  height = 270,
}: WaterfallBridgeChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(660);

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

  const items = useMemo<BarDatum[]>(() => {
    const list: BarDatum[] = [];
    if (!isAdditiveFromZero || start !== 0) {
      list.push({
        id: '__start__',
        label: startLabel,
        from: 0,
        to: start,
        delta: start,
        kind: 'anchor',
      });
    }
    steps.forEach((step, idx) => {
      const label = step.label || termLabels[step.term] || step.term;
      list.push({
        id: `${step.term}-${idx}`,
        label,
        from: step.from,
        to: step.to,
        delta: step.change,
        kind: step.change >= 0 ? 'positive' : 'negative',
      });
    });
    list.push({
      id: '__end__',
      label: endLabel,
      from: 0,
      to: end,
      delta: end,
      kind: 'anchor',
    });
    return list;
  }, [start, end, steps, startLabel, endLabel, termLabels, isAdditiveFromZero]);

  const margin = { top: 26, right: 18, bottom: 38, left: 54 };
  const innerW = Math.max(120, width - margin.left - margin.right);
  const innerH = Math.max(100, height - margin.top - margin.bottom);

  const xScale = useMemo(
    () =>
      scaleBand<string>()
        .domain(items.map((d) => d.id))
        .range([0, innerW])
        .paddingInner(0.34)
        .paddingOuter(0.14),
    [items, innerW],
  );

  const [yMin, yMax] = useMemo(() => {
    let lo = 0;
    let hi = 0;
    for (const item of items) {
      lo = Math.min(lo, item.from, item.to);
      hi = Math.max(hi, item.from, item.to);
    }
    if (hi === lo) hi = lo + 10;
    return [lo < 0 ? lo * 1.16 : 0, hi * 1.18];
  }, [items]);

  const yScale = useMemo(
    () => scaleLinear().domain([yMin, yMax]).nice(4).range([innerH, 0]),
    [yMin, yMax, innerH],
  );

  const yTicks = yScale.ticks(4);
  const bw = xScale.bandwidth();

  return (
    <div ref={containerRef} className="w-full select-none">
      <svg width={width} height={height} className="block overflow-visible">
        <g transform={`translate(${margin.left},${margin.top})`}>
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

          {items.map((item, idx) => {
            const x = xScale(item.id) ?? 0;
            const yTop = yScale(Math.max(item.from, item.to));
            const yBot = yScale(Math.min(item.from, item.to));
            const barH = Math.max(2, yBot - yTop);
            const fill =
              item.kind === 'anchor'
                ? 'var(--chart-series-1)'
                : item.kind === 'positive'
                  ? 'var(--positive)'
                  : 'var(--negative)';

            const next = items[idx + 1];
            const connectorY = yScale(item.to);
            const nextX = next ? (xScale(next.id) ?? 0) : null;

            return (
              <g key={item.id}>
                {nextX !== null && (
                  <line
                    x1={x + bw}
                    x2={nextX}
                    y1={connectorY}
                    y2={connectorY}
                    stroke="var(--ink-muted)"
                    strokeWidth={1}
                    strokeDasharray="2.5 2.5"
                  />
                )}
                <rect x={x} y={yTop} width={bw} height={barH} rx={3} fill={fill} />
                <text
                  x={x + bw / 2}
                  y={item.delta >= 0 ? yTop - 6 : yBot + 13}
                  textAnchor="middle"
                  className="tabular-nums text-[11px] font-semibold"
                  fill={item.kind === 'anchor' ? 'var(--ink-primary)' : fill}
                >
                  {formatValue(item.delta, {
                    unit,
                    currency,
                    scale,
                    compact: scale === 1,
                    signed: item.kind !== 'anchor',
                  })}
                </text>
                <text
                  x={x + bw / 2}
                  y={innerH + 19}
                  textAnchor="middle"
                  className="fill-[var(--ink-secondary)] text-[11.5px]"
                >
                  {(() => {
                    const maxChars = Math.max(10, Math.floor((bw + 36) / 11));
                    return item.label.length > maxChars
                      ? `${item.label.slice(0, maxChars - 1)}…`
                      : item.label;
                  })()}
                </text>
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
}
