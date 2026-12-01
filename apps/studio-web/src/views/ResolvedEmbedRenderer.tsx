import type { ChartSpec, ModelOutput, ResolvedViewItem, TableRowsResponse, WaterfallBridge } from '../api/types';
import { formatValue, scaleSuffix } from '../lib/format';
import { useI18n } from '../lib/i18n';
import { ChartCard } from '../components/charts/ChartCard';
import { DonutChart } from '../components/charts/DonutChart';
import { SeriesBarLineChart, type SeriesItem } from '../components/charts/SeriesBarLineChart';
import { SparklineCard } from '../components/charts/SparklineCard';
import { WaterfallBridgeChart } from '../components/charts/WaterfallBridgeChart';
import { DataTableView } from '../components/ui/DataTableView';

export function StandaloneChartView({
  spec,
  table,
}: {
  spec: ChartSpec;
  table?: TableRowsResponse;
}) {
  const { tr } = useI18n();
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
          <DonutChart.Center label={tr('合计', 'Total')} />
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
  const { tr } = useI18n();
  if (!item.data) {
    return (
      <div className="my-5 rounded-2xl bg-background-secondary-default px-4 py-3 text-body-2-regular text-text-secondary">
        {tr('待关联图表或表格', 'Unlinked embed')} <code className="font-mono">{item.ref}</code>
      </div>
    );
  }

  if (item.kind === 'table') {
    const tbl = item.data as unknown as TableRowsResponse;
    return (
      <div className="my-6">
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
      <div className="my-6">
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
    ? { label: tr('已存快照', 'Pinned Snapshot'), tone: 'pinned' as const }
    : { label: tr('实时测算', 'Live Model'), tone: 'live' as const };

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
        <div className="my-6">
          <ChartCard
            title={String(mv.view.title || nodeOut?.label || item.ref)}
            subtitle={String(mv.view.subtitle || (targetPeriod ? tr(`期间：${targetPeriod}`, `Period: ${targetPeriod}`) : ''))}
            unitLabel={scaleSuffix(nodeOut?.scale, nodeOut?.currency, nodeOut?.unit)}
            badge={badge}
            sourceNote={String(mv.view.source_note || '')}
          >
            <WaterfallBridgeChart
              start={periodBridge.start}
              end={periodBridge.end}
              steps={periodBridge.steps}
              isAdditiveFromZero={(periodBridge.kind ?? mv.waterfall.kind) === 'sum'}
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

  if (firstOut.kind === 'scalar' || firstOut.kind === 'qualitative' || !periods.length) {
    return (
      <div className="my-6 grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
        {outputEntries.map(([id, out]) => (
          <SparklineCard
            key={id}
            label={out.label}
            periodTag={out.kind === 'qualitative' ? tr('定性骨架', 'Qualitative') : badge.label}
            valueText={
              out.kind === 'qualitative'
                ? tr('待量化机制', 'Unquantified')
                : typeof out.value === 'number'
                  ? formatValue(out.value, {
                      unit: out.unit,
                      currency: out.currency,
                      scale: out.scale,
                      compact: out.scale === 1,
                    })
                  : '—'
            }
            deltaText={
              out.kind === 'qualitative'
                ? tr('未纳入数值运算，仅作结构推演骨架', 'Qualitative causal skeleton — excluded from numeric solve')
                : scaleSuffix(out.scale, out.currency, out.unit) || tr('模型测算值', 'Model Output')
            }
          />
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
    <div className="my-6">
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
