import { Children, isValidElement, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { arc as d3Arc, pie as d3Pie, type PieArcDatum } from 'd3-shape';
import { formatValue } from '../../lib/format';

const SLICE_COLORS = [
  'var(--chart-series-1)',
  'var(--chart-series-2)',
  'var(--chart-series-3)',
  'var(--chart-series-4)',
];

export interface DonutDatum {
  [key: string]: string | number | null | undefined;
}

interface DonutLabelsProps {
  hidden?: boolean;
  valueType?: 'relative' | 'absolute';
}

interface DonutLegendProps {
  hidden?: boolean;
}

interface DonutCenterProps {
  label?: string;
  value?: string;
}

function DonutLabels(_props: DonutLabelsProps): ReactElement | null {
  return null;
}
DonutLabels.displayName = 'DonutChart.Labels';

function DonutLegend(_props: DonutLegendProps): ReactElement | null {
  return null;
}
DonutLegend.displayName = 'DonutChart.Legend';

function DonutCenter(_props: DonutCenterProps): ReactElement | null {
  return null;
}
DonutCenter.displayName = 'DonutChart.Center';

export interface DonutChartProps {
  data: DonutDatum[];
  labelAccessor?: string;
  valueAccessor?: string;
  unit?: string | null;
  currency?: string | null;
  scale?: number;
  size?: number;
  children?: ReactNode;
}

interface NormalizedSlice {
  label: string;
  value: number;
  share: number;
  color: string;
}

/**
 * Compound DonutChart inspired by Dynatrace Strato Data Visualizations API,
 * implemented natively on d3-shape + OKLCH tokens with zero external SDK lock-in.
 */
function DonutChartRoot({
  data,
  labelAccessor = 'category',
  valueAccessor = 'value',
  unit,
  currency,
  scale = 1,
  size = 248,
  children,
}: DonutChartProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);

  const { labelsCfg, legendCfg, centerCfg } = useMemo(() => {
    let labels: DonutLabelsProps = { hidden: false, valueType: 'relative' };
    let legend: DonutLegendProps = { hidden: false };
    let center: DonutCenterProps | null = null;

    Children.forEach(children, (child) => {
      if (!isValidElement(child)) return;
      const typeName = (child.type as { displayName?: string }).displayName;
      if (typeName === 'DonutChart.Labels') {
        labels = { ...labels, ...(child.props as DonutLabelsProps) };
      } else if (typeName === 'DonutChart.Legend') {
        legend = { ...legend, ...(child.props as DonutLegendProps) };
      } else if (typeName === 'DonutChart.Center') {
        center = child.props as DonutCenterProps;
      }
    });
    return { labelsCfg: labels, legendCfg: legend, centerCfg: center as DonutCenterProps | null };
  }, [children]);

  const { slices, total } = useMemo(() => {
    const valid = data
      .map((d) => ({
        label: String(d[labelAccessor] ?? ''),
        value: Number(d[valueAccessor] ?? 0),
      }))
      .filter((d) => d.label && !Number.isNaN(d.value) && d.value > 0);
    const sum = valid.reduce((acc, item) => acc + item.value, 0);
    return {
      total: sum,
      slices: valid.map((item, idx): NormalizedSlice => ({
        label: item.label,
        value: item.value,
        share: sum > 0 ? (item.value / sum) * 100 : 0,
        color: SLICE_COLORS[idx % SLICE_COLORS.length],
      })),
    };
  }, [data, labelAccessor, valueAccessor]);

  const outerR = size / 2 - 14;
  const innerR = outerR * 0.63;

  const arcs = useMemo(() => {
    const generator = d3Pie<NormalizedSlice>()
      .value((d) => d.value)
      .sort(null)
      .padAngle(0.018);
    return generator(slices);
  }, [slices]);

  const arcGen = useMemo(
    () => d3Arc<PieArcDatum<NormalizedSlice>>().innerRadius(innerR).outerRadius(outerR).cornerRadius(3),
    [innerR, outerR],
  );

  const arcHoverGen = useMemo(
    () => d3Arc<PieArcDatum<NormalizedSlice>>().innerRadius(innerR).outerRadius(outerR + 4).cornerRadius(3),
    [innerR, outerR],
  );

  const labelArcGen = useMemo(
    () =>
      d3Arc<PieArcDatum<NormalizedSlice>>()
        .innerRadius((innerR + outerR) / 2)
        .outerRadius((innerR + outerR) / 2),
    [innerR, outerR],
  );

  const centerValueText =
    centerCfg?.value ??
    formatValue(total, {
      unit,
      currency,
      scale,
      compact: scale === 1,
    });
  const centerLabelText = centerCfg?.label ?? '合计';

  return (
    <div
      ref={wrapRef}
      onMouseMove={(e) => {
        const rect = wrapRef.current?.getBoundingClientRect();
        if (!rect) return;
        setPointer({
          x: Math.min(rect.width - 190, Math.max(12, e.clientX - rect.left + 14)),
          y: Math.max(8, e.clientY - rect.top - 36),
        });
      }}
      onMouseLeave={() => {
        setHoverIdx(null);
        setPointer(null);
      }}
      className="relative flex flex-wrap items-center justify-center gap-8 py-2 select-none"
    >
      <svg width={size} height={size} className="shrink-0 overflow-visible">
        <g transform={`translate(${size / 2},${size / 2})`}>
          {arcs.map((datum, idx) => {
            const isHovered = hoverIdx === idx;
            const angleSpan = datum.endAngle - datum.startAngle;
            // Automatically hide labels that cannot fit cleanly inside the arc
            const canFitLabel = !labelsCfg.hidden && angleSpan >= 0.36;
            const [lx, ly] = labelArcGen.centroid(datum);

            return (
              <g
                key={datum.data.label}
                onMouseEnter={() => setHoverIdx(idx)}
                className="cursor-pointer"
              >
                <path
                  d={(isHovered ? arcHoverGen(datum) : arcGen(datum)) ?? ''}
                  fill={datum.data.color}
                  opacity={hoverIdx === null || isHovered ? 1 : 0.72}
                  style={{ transition: 'opacity 160ms var(--ease-out-ui), d 160ms var(--ease-out-snappy)' }}
                />
                {canFitLabel && (
                  <text
                    x={lx}
                    y={ly}
                    dy="0.35em"
                    textAnchor="middle"
                    className="tabular-nums pointer-events-none fill-white text-[11px] font-semibold"
                  >
                    {labelsCfg.valueType === 'absolute'
                      ? formatValue(datum.data.value, { unit, currency, scale, compact: true })
                      : `${datum.data.share.toFixed(0)}%`}
                  </text>
                )}
              </g>
            );
          })}

          {/* Central Donut Summary */}
          <text
            y={-6}
            textAnchor="middle"
            className="fill-[var(--ink-tertiary)] text-[11.5px] font-medium"
          >
            {hoverIdx !== null ? slices[hoverIdx]?.label.slice(0, 10) : centerLabelText}
          </text>
          <text
            y={15}
            textAnchor="middle"
            className="tabular-nums fill-[var(--ink-primary)] text-[18px] font-bold tracking-tight"
          >
            {hoverIdx !== null && slices[hoverIdx]
              ? formatValue(slices[hoverIdx].value, { unit, currency, scale, compact: scale === 1 })
              : centerValueText}
          </text>
        </g>
      </svg>

      {!legendCfg.hidden && (
        <div className="min-w-[210px] space-y-2">
          {slices.map((s, idx) => {
            const active = hoverIdx === idx;
            return (
              <div
                key={s.label}
                onMouseEnter={() => setHoverIdx(idx)}
                onMouseLeave={() => setHoverIdx(null)}
                className={`flex items-center justify-between gap-5 rounded-[7px] px-2.5 py-1.5 text-[12.5px] transition-colors ${
                  active ? 'bg-[var(--bg-hover)]' : ''
                }`}
              >
                <span className="inline-flex items-center gap-2 text-[var(--ink-primary)]">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
                    style={{ backgroundColor: s.color }}
                  />
                  <span className="font-medium">{s.label}</span>
                </span>
                <span className="tabular-nums flex items-center gap-2.5">
                  <span className="font-semibold text-[var(--ink-primary)]">
                    {formatValue(s.value, { unit, currency, scale, compact: scale === 1 })}
                  </span>
                  <span className="w-[42px] text-right text-[11.5px] text-[var(--ink-tertiary)]">
                    {s.share.toFixed(1)}%
                  </span>
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* Pointer-following Cursor Tip (VibeDesign #009) */}
      {hoverIdx !== null && slices[hoverIdx] && pointer && (
        <div
          data-export-ignore="true"
          style={{
            left: pointer.x,
            top: pointer.y,
            boxShadow: 'var(--shadow-overlay)',
          }}
          className="pointer-events-none absolute z-20 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-surface)]/95 px-3 py-1.5 text-[12px] backdrop-blur-xs"
        >
          <div className="font-medium text-[var(--ink-primary)]">{slices[hoverIdx].label}</div>
          <div className="tabular-nums mt-0.5 text-[var(--ink-secondary)]">
            {formatValue(slices[hoverIdx].value, { unit, currency, scale, compact: scale === 1 })} ·{' '}
            <span className="font-semibold text-[var(--accent)]">{slices[hoverIdx].share.toFixed(1)}%</span>
          </div>
        </div>
      )}
    </div>
  );
}

export const DonutChart = Object.assign(DonutChartRoot, {
  Labels: DonutLabels,
  Legend: DonutLegend,
  Center: DonutCenter,
});
