import type { ChartSpec, ModelOutput, ResolvedViewItem, TableRowsResponse, WaterfallBridge } from '../api/types';
import { formatValue, scaleSuffix } from '../lib/format';
import { ChartCard } from '../components/charts/ChartCard';
import { DonutChart } from '../components/charts/DonutChart';
import { SeriesBarLineChart, type SeriesItem } from '../components/charts/SeriesBarLineChart';
import { WaterfallBridgeChart } from '../components/charts/WaterfallBridgeChart';
import { DataTableView } from '../components/ui/DataTableView';

export function StandaloneChartView({
  spec,
  table,
}: {
  spec: ChartSpec;
  table?: TableRowsResponse;
}) {
  const rows = (spec.data ?? table?.rows ?? []) as Array<Record<string, string | number | null>>;
  const xKey = spec.x_key || table?.columns[0] || 'period';

  if (spec.chart_type === 'donut') {
    const valKey = spec.series?.[0]?.key || table?.columns[1] || 'value';
    return (
      <ChartCard
        title={spec.title}
        subtitle={spec.subtitle}
        takeaway={spec.takeaway}
        unitLabel={scaleSuffix(spec.scale, spec.currency, spec.unit)}
        sourceNote={spec.source_note}
        exportSlug={spec.chart_id || spec.title}
      >
        <DonutChart
          data={rows}
          labelAccessor={xKey}
          valueAccessor={valKey}
          unit={spec.unit}
          currency={spec.currency}
          scale={spec.scale}
        >
          <DonutChart.Labels valueType="relative" />
          <DonutChart.Legend />
        </DonutChart>
      </ChartCard>
    );
  }

  const periods = rows.map((r) => String(r[xKey] ?? ''));
  const series: SeriesItem[] =
    spec.series?.map((s) => ({
      key: s.key,
      label: s.label || s.key,
      kind: s.kind || (spec.chart_type === 'line' ? 'line' : 'bar'),
      unit: s.unit ?? spec.unit,
      currency: spec.currency,
      scale: s.scale ?? spec.scale,
    })) ??
    (table?.columns.slice(1, 3).map((col) => ({
      key: col,
      label: col,
      kind: spec.chart_type === 'line' ? 'line' : 'bar',
    })) ?? []);

  return (
    <ChartCard
      title={spec.title}
      subtitle={spec.subtitle}
      takeaway={spec.takeaway}
      unitLabel={scaleSuffix(spec.scale, spec.currency, spec.unit)}
      hasForecastSplit={Boolean(spec.actual_through)}
      sourceNote={spec.source_note}
      exportSlug={spec.chart_id || spec.title}
    >
      <SeriesBarLineChart
        periods={periods}
        rows={rows}
        xKey={xKey}
        series={series}
        stacked={spec.chart_type === 'stacked_bar'}
        actualThrough={spec.actual_through}
        unit={spec.unit}
        currency={spec.currency}
        scale={spec.scale}
        referenceLines={spec.reference_lines}
      />
    </ChartCard>
  );
}

export function ResolvedEmbedRenderer({ item }: { item: ResolvedViewItem }) {
  if (!item.data) {
    return (
      <div className="my-4 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-4 py-3 text-[12.5px] text-[var(--ink-secondary)]">
        未解析视图引用 <code className="font-mono">{item.ref}</code>（草稿引用可先行保留，待对应表/图创建后自动生效）
      </div>
    );
  }

  if (item.kind === 'table') {
    const tbl = item.data as unknown as TableRowsResponse;
    return (
      <div className="my-5">
        <DataTableView
          title={item.attributes?.title || tbl.metadata?.title}
          columns={tbl.columns}
          rows={tbl.rows}
          metadata={tbl.metadata}
        />
      </div>
    );
  }

  if (item.kind === 'chart') {
    const payload = item.data as { asset: { content: ChartSpec }; table?: TableRowsResponse };
    return (
      <div className="my-5">
        <StandaloneChartView spec={payload.asset.content} table={payload.table} />
      </div>
    );
  }

  // model-view (either single output or named view, live or pinned snapshot)
  const mv = item.data as {
    snapshot_id?: string;
    scenario_id?: string;
    calendar?: { period_ids?: string[]; actual_through?: string };
    output_id?: string;
    output?: ModelOutput;
    view?: Record<string, unknown>;
    outputs?: Record<string, ModelOutput>;
    waterfall?: WaterfallBridge;
  };

  const isPinned = Boolean(mv.snapshot_id);
  const badge = isPinned
    ? { label: '历史快照', tone: 'pinned' as const }
    : { label: '实时结果', tone: 'live' as const };

  if (mv.view && (mv.view.chart_type === 'waterfall' || mv.view.type === 'waterfall') && mv.waterfall) {
    const targetPeriod =
      (mv.view.period_id as string | undefined) ||
      mv.waterfall.periods[mv.waterfall.periods.length - 1]?.period_id ||
      null;
    const periodBridge =
      mv.waterfall.periods.find((p) => p.period_id === targetPeriod) ||
      mv.waterfall.periods[mv.waterfall.periods.length - 1];
    const nodeOut = mv.outputs?.[String(mv.view.node_id ?? '')];
    if (periodBridge && periodBridge.start !== null && periodBridge.end !== null) {
      return (
        <div className="my-5">
          <ChartCard
            title={String(mv.view.title || nodeOut?.label || item.ref)}
            subtitle={String(mv.view.subtitle || (targetPeriod ? `期间：${targetPeriod}` : ''))}
            unitLabel={scaleSuffix(nodeOut?.scale, nodeOut?.currency, nodeOut?.unit)}
            badge={badge}
            sourceNote={String(mv.view.source_note || '')}
          >
            <WaterfallBridgeChart
              start={periodBridge.start}
              end={periodBridge.end}
              steps={periodBridge.steps}
              isAdditiveFromZero={mv.waterfall.kind === 'sum'}
              unit={nodeOut?.unit}
              currency={nodeOut?.currency}
              scale={nodeOut?.scale}
            />
          </ChartCard>
        </div>
      );
    }
  }

  const outputEntries: Array<[string, ModelOutput]> = mv.output && mv.output_id
    ? [[mv.output_id, mv.output]]
    : Object.entries(mv.outputs ?? {});

  if (!outputEntries.length) return null;

  const firstOut = outputEntries[0][1];
  const periods =
    mv.calendar?.period_ids ??
    (typeof firstOut.value === 'object' && firstOut.value !== null ? Object.keys(firstOut.value) : []);

  if (firstOut.kind === 'scalar' || !periods.length) {
    return (
      <div
        className="my-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
      >
        {outputEntries.map(([id, out]) => (
          <div
            key={id}
            className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4"
            style={{ boxShadow: 'var(--shadow-card)' }}
          >
            <div className="flex items-center justify-between text-[12px] text-[var(--ink-secondary)]">
              <span>{out.label}</span>
              <span className="font-mono text-[10.5px] text-[var(--ink-tertiary)]">{badge.label}</span>
            </div>
            <div className="tabular-nums mt-1.5 text-[24px] font-bold tracking-tight text-[var(--ink-primary)]">
              {typeof out.value === 'number'
                ? formatValue(out.value, {
                    unit: out.unit,
                    currency: out.currency,
                    scale: out.scale,
                    compact: out.scale === 1,
                  })
                : '—'}
            </div>
          </div>
        ))}
      </div>
    );
  }

  const chartRows = periods.map((p) => {
    const row: Record<string, string | number | null> = { period: p };
    for (const [id, out] of outputEntries) {
      row[id] = typeof out.value === 'object' && out.value !== null ? (out.value[p] ?? null) : null;
    }
    return row;
  });

  const series: SeriesItem[] = outputEntries.map(([id, out]) => ({
    key: id,
    label: out.label,
    kind: out.chart_role === 'line' || out.unit === '%' || out.unit === 'percent' ? 'line' : 'bar',
    unit: out.unit,
    currency: out.currency,
    scale: out.scale,
  }));

  return (
    <div className="my-5">
      <ChartCard
        title={String(mv.view?.title || firstOut.label)}
        subtitle={String(mv.view?.subtitle || '')}
        unitLabel={scaleSuffix(firstOut.scale, firstOut.currency, firstOut.unit)}
        hasForecastSplit={Boolean(mv.calendar?.actual_through)}
        badge={badge}
        sourceNote={String(mv.view?.source_note || '')}
      >
        <SeriesBarLineChart
          periods={periods}
          rows={chartRows}
          xKey="period"
          series={series}
          actualThrough={mv.calendar?.actual_through}
          unit={firstOut.unit}
          currency={firstOut.currency}
          scale={firstOut.scale}
        />
      </ChartCard>
    </div>
  );
}
