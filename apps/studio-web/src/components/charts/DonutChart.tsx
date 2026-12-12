import { Children, isValidElement, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { arc as d3Arc, pie as d3Pie, type PieArcDatum } from 'd3-shape';
import { formatValue } from '../../lib/format';
import { useI18n } from '../../lib/i18n';

// Institutional chart palette tokens (theme-aware: Oxford Petrol / Luminous Teal lead).
const SLICE_COLORS = [
  'var(--chart-series-1)',
  'var(--chart-series-2)',
  'var(--chart-series-3)',
  'var(--chart-series-4)',
  'var(--chart-series-5)',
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
 * Dynatrace Strato + BoardUI DonutChart:
 * Sleek thin ring (innerRadius = 0.72 * outerRadius), crisp 2px surface separator stroke,
 * external percentage callouts (never white bold text crammed inside wedges!),
 * and clean row-divided legend list.
 */
function DonutChartRoot({
  data,
  labelAccessor = 'category',
  valueAccessor = 'value',
  unit,
  currency,
  scale = 1,
  size = 240,
  children,
}: DonutChartProps) {
  const { tr } = useI18n();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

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

  const outerR = size / 2 - 26;
  const innerR = outerR * 0.72;

  const arcs = useMemo(() => {
    const generator = d3Pie<NormalizedSlice>()
      .value((d) => d.value)
      .sort(null)
      .padAngle(0.014);
    return generator(slices);
  }, [slices]);

  const arcGen = useMemo(
    () => d3Arc<PieArcDatum<NormalizedSlice>>().innerRadius(innerR).outerRadius(outerR).cornerRadius(3),
    [innerR, outerR],
  );

  const arcHoverGen = useMemo(
    () => d3Arc<PieArcDatum<NormalizedSlice>>().innerRadius(innerR - 1).outerRadius(outerR + 4).cornerRadius(3),
    [innerR, outerR],
  );

  const outerLabelArc = useMemo(
    () => d3Arc<PieArcDatum<NormalizedSlice>>().innerRadius(outerR + 14).outerRadius(outerR + 14),
    [outerR],
  );

  const centerValueText =
    centerCfg?.value ??
    formatValue(total, {
      unit,
      currency,
      scale,
      compact: scale === 1,
    });
  const centerLabelText = centerCfg?.label ?? tr('合计', 'Total');

  return (
    <div
      ref={wrapRef}
      onMouseLeave={() => setHoverIdx(null)}
      className="relative flex flex-wrap items-center justify-center gap-8 py-1 select-none"
    >
      <svg width={size} height={size} className="shrink-0 overflow-visible">
        <g transform={`translate(${size / 2},${size / 2})`}>
          {arcs.map((datum, idx) => {
            const isHovered = hoverIdx === idx;
            const angleSpan = datum.endAngle - datum.startAngle;
            const canFitLabel = !labelsCfg.hidden && angleSpan >= 0.22;
            const [lx, ly] = outerLabelArc.centroid(datum);

            return (
              <g
                key={datum.data.label}
                onMouseEnter={() => setHoverIdx(idx)}
                className="cursor-pointer"
              >
                <path
                  d={(isHovered ? arcHoverGen(datum) : arcGen(datum)) ?? ''}
                  fill={datum.data.color}
                  stroke="var(--bg-surface)"
                  strokeWidth={2}
                  opacity={hoverIdx === null || isHovered ? 1 : 0.45}
                  style={{ transition: 'opacity 160ms ease, d 160ms ease' }}
                />
                {canFitLabel && (
                  <text
                    x={lx}
                    y={ly}
                    dy="0.35em"
                    textAnchor="middle"
                    className="tabular-nums pointer-events-none fill-[var(--ink-secondary)] text-[11px] font-medium"
                  >
                    {labelsCfg.valueType === 'absolute'
                      ? formatValue(datum.data.value, { unit, currency, scale, compact: true })
                      : `${datum.data.share.toFixed(0)}%`}
                  </text>
                )}
              </g>
            );
          })}

          <text
            y={-7}
            textAnchor="middle"
            className="fill-[var(--ink-tertiary)] text-[11.5px]"
          >
            {hoverIdx !== null ? slices[hoverIdx]?.label.slice(0, 9) : centerLabelText}
          </text>
          <text
            y={14}
            textAnchor="middle"
            className="tabular-nums fill-[var(--ink-primary)] text-[19px] font-semibold tracking-tight"
          >
            {hoverIdx !== null && slices[hoverIdx]
              ? formatValue(slices[hoverIdx].value, { unit, currency, scale, compact: scale === 1 })
              : centerValueText}
          </text>
        </g>
      </svg>

      {!legendCfg.hidden && (
        <div className="min-w-[236px] flex-1 max-w-[340px] divide-y divide-separator-border rounded-2xl bg-background-secondary-default/65 px-3.5 py-1">
          {slices.map((s, idx) => {
            const active = hoverIdx === idx;
            return (
              <div
                key={s.label}
                onMouseEnter={() => setHoverIdx(idx)}
                onMouseLeave={() => setHoverIdx(null)}
                className={`flex items-center justify-between gap-4 py-2.5 text-body-2-regular transition-opacity ${
                  hoverIdx !== null && !active ? 'opacity-55' : 'opacity-100'
                }`}
              >
                <span className="inline-flex min-w-0 items-center gap-2.5 text-text-primary">
                  <span
                    className="size-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: s.color }}
                  />
                  <span className="truncate text-body-2-medium">{s.label}</span>
                </span>
                <span className="tabular-nums flex shrink-0 items-center gap-3">
                  <span className="text-body-2-semibold text-text-primary">
                    {formatValue(s.value, { unit, currency, scale, compact: scale === 1 })}
                  </span>
                  <span className="w-10 text-end text-caption-1-regular text-text-tertiary">
                    {s.share.toFixed(1)}%
                  </span>
                </span>
              </div>
            );
          })}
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
