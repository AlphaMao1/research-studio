import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { scaleBand, scaleLinear } from 'd3-scale';
import type { WaterfallStep } from '../../api/types';
import { formatValue } from '../../lib/format';
import { useI18n } from '../../lib/i18n';

interface WaterfallBridgeChartProps {
  start: number;
  end: number;
  steps: WaterfallStep[];
  termLabels?: Record<string, string>;
  startLabel?: string;
  endLabel?: string;
  isAdditiveFromZero?: boolean;
  unit?: string | null;
  currency?: string | null;
  scale?: number;
  height?: number;
}

interface BridgeBarItem {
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
  termLabels = {},
  startLabel,
  endLabel,
  isAdditiveFromZero = false,
  unit,
  currency,
  scale = 1,
  height = 256,
}: WaterfallBridgeChartProps) {
  const { tr } = useI18n();
  const resolvedStartLabel = startLabel ?? tr('基期起点', 'Start');
  const resolvedEndLabel = endLabel ?? tr('期末合计', 'Total');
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

  const items = useMemo<BridgeBarItem[]>(() => {
    const list: BridgeBarItem[] = [];
    if (!isAdditiveFromZero || Math.abs(start) > 1e-9) {
      list.push({
        id: '__start__',
        label: resolvedStartLabel,
        from: 0,
        to: start,
        delta: start,
        kind: 'anchor',
      });
    }
    steps.forEach((s, idx) => {
      const cleanTerm = s.term.replace(/^\(|\)$/g, '').trim();
      list.push({
        id: `step-${idx}`,
        label: s.label || termLabels[cleanTerm] || cleanTerm,
        from: s.from,
        to: s.to,
        delta: s.change,
        kind: s.change >= 0 ? 'positive' : 'negative',
      });
    });
    list.push({
      id: '__end__',
      label: resolvedEndLabel,
      from: 0,
      to: end,
      delta: end,
      kind: 'anchor',
    });
    return list;
  }, [start, end, steps, termLabels, resolvedStartLabel, resolvedEndLabel, isAdditiveFromZero]);

  const margin = { top: 26, right: 16, bottom: 36, left: 56 };
  const innerW = Math.max(120, width - margin.left - margin.right);
  const innerH = Math.max(100, height - margin.top - margin.bottom);

  const xScale = useMemo(
    () =>
      scaleBand<string>()
        .domain(items.map((d) => d.id))
        .range([0, innerW])
        .paddingInner(0.36)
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
                x={-10}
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
            const barH = Math.max(3, yBot - yTop);
            const fill =
              item.kind === 'anchor'
                ? 'var(--chart-series-1)'
                : item.kind === 'positive'
                  ? 'var(--positive)'
                  : 'var(--negative)';

            const next = items[idx + 1];
            const connectorY = yScale(item.to);
            const nextX = next ? (xScale(next.id) ?? 0) : null;
            const maxChars = Math.max(10, Math.floor((bw + 36) / 11));

            return (
              <g key={item.id}>
                {nextX !== null && (
                  <line
                    x1={x + bw}
                    x2={nextX}
                    y1={connectorY}
                    y2={connectorY}
                    stroke="var(--border-strong)"
                    strokeWidth={1}
                    strokeDasharray="3 3"
                  />
                )}
                <motion.rect
                  initial={false}
                  animate={{ y: yTop, height: barH }}
                  transition={{ type: 'spring', stiffness: 300, damping: 30 }}
                  x={x}
                  width={bw}
                  rx={6}
                  fill={fill}
                />
                <motion.text
                  initial={false}
                  animate={{ y: item.delta >= 0 ? yTop - 7 : yBot + 14 }}
                  transition={{ type: 'spring', stiffness: 300, damping: 30 }}
                  x={x + bw / 2}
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
                </motion.text>
                <text
                  x={x + bw / 2}
                  y={innerH + 20}
                  textAnchor="middle"
                  className="fill-[var(--ink-secondary)] text-[11.5px]"
                >
                  {item.label.length > maxChars
                    ? `${item.label.slice(0, maxChars - 1)}…`
                    : item.label}
                </text>
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
}
