import { useState } from 'react';
import {
  RiAddLine,
  RiDownload2Line,
  RiNotification3Line,
  RiRefreshLine,
} from '@remixicon/react';
import { Slider } from '@/components/base/slider/slider';
import {
  ChartCard,
  DonutChart,
  SeriesBarLineChart,
  SparklineCard,
  WaterfallBridgeChart,
} from '../components/charts';
import {
  Button,
  NumberInputField,
  SegmentedControl,
  StudioDialog,
  ThemeSwitch,
  useStudioToast,
} from '../components/ui';
import { useI18n } from '../lib/i18n';

export function ComponentSystemSurface() {
  const { notify } = useStudioToast();
  const { tr } = useI18n();
  const [segmentVal, setSegmentVal] = useState<'q' | 'fy' | 'ttm'>('q');
  const [numVal, setNumVal] = useState(24.5);
  const [sliderVal, setSliderVal] = useState(62);
  const [demoLoading, setDemoLoading] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);

  const sampleMix = [
    { segment: tr('企业 API 与 Bedrock', 'Enterprise API & Bedrock'), revenue: 4760 },
    { segment: tr('Claude Code & 开发者', 'Claude Code & Dev Seats'), revenue: 1755 },
    { segment: tr('消费者 Pro/Max 订阅', 'Consumer Pro / Max'), revenue: 410 },
  ];

  const sampleSeries = [
    { period: '2024A', rev: 3639, profit: 1412 },
    { period: '2025A', rev: 5178, profit: 2136 },
    { period: '2026E', rev: 6925, profit: 2461 },
    { period: '2027E', rev: 8610, profit: 3085 },
  ];

  return (
    <div className="studio-scroll h-full overflow-y-auto px-6 pt-5 pb-12">
      <div className="mx-auto max-w-[1160px] space-y-6">
        {/* Section 1: UI Primitives */}
        <section className="studio-card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-3.5">
            <div>
              <h2 className="text-headline-semibold text-text-primary">
                {tr('基础交互组件（BoardUI Design System）', 'Core Controls (BoardUI Design System)')}
              </h2>
              <p className="text-caption-1-regular text-text-secondary">
                {tr(
                  '统一管理按钮层级、滑移分段控制、精密参数滑块、步进输入与圆形扩散主题切换。',
                  'Unified button tiers, sliding segmented controls, precision sliders, numeric steppers, and view-transition theme toggle.',
                )}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-caption-1-medium text-text-tertiary">
                {tr('浅色 / 深色模式', 'Light / Dark')}
              </span>
              <ThemeSwitch appearance="segmented" size="small" />
            </div>
          </div>

          <div className="grid gap-6 p-5 md:grid-cols-2">
            {/* Tactile 5-tier Buttons */}
            <div className="space-y-3">
              <div className="text-caption-1-semibold text-text-secondary">
                {tr('五级按钮层级与触觉按压反馈', '5-Tier Tactile Buttons')}
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <Button variant="primary" icon={<RiAddLine className="size-4" />}>
                  {tr('主操作', 'Primary')}
                </Button>
                <Button variant="secondary" icon={<RiDownload2Line className="size-4" />}>
                  {tr('次级按钮', 'Secondary')}
                </Button>
                <Button variant="tertiary">{tr('弱化按钮', 'Tertiary')}</Button>
                <Button variant="ghost">{tr('无边框按钮', 'Ghost')}</Button>
                <Button variant="text">{tr('文字链接', 'Text Link')}</Button>
              </div>
              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <Button
                  variant="secondary"
                  size="sm"
                  loading={demoLoading}
                  icon={<RiRefreshLine className="size-3.5" />}
                  onPress={() => {
                    setDemoLoading(true);
                    window.setTimeout(() => {
                      setDemoLoading(false);
                      notify(tr('数据同步已完成', 'Sync completed'));
                    }, 500);
                  }}
                >
                  {tr('测试加载态', 'Test Loading')}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<RiNotification3Line className="size-3.5" />}
                  onPress={() => notify(tr('操作已保存', 'Saved'))}
                >
                  {tr('触发轻提示', 'Trigger Toast')}
                </Button>
                <Button variant="secondary" size="sm" onPress={() => setDialogOpen(true)}>
                  {tr('打开弹窗', 'Open Dialog')}
                </Button>
              </div>
            </div>

            {/* Choice & Numeric Controls */}
            <div className="space-y-4">
              <div className="space-y-1.5">
                <div className="text-caption-1-semibold text-text-secondary">
                  {tr('滑移分段选择（2–5 个互斥短选项）', 'Segmented Control (2–5 Options)')}
                </div>
                <SegmentedControl
                  ariaLabel={tr('期间切换示例', 'Period switcher demo')}
                  value={segmentVal}
                  onChange={setSegmentVal}
                  options={[
                    { id: 'q', label: tr('单季', 'Quarterly') },
                    { id: 'fy', label: tr('年度', 'Annual') },
                    { id: 'ttm', label: tr('滚动 TTM', 'TTM') },
                  ]}
                />
              </div>

              <div className="flex flex-wrap items-end gap-6 pt-1">
                <div className="space-y-1.5">
                  <div className="text-caption-1-semibold text-text-secondary">
                    {tr('数值步进输入', 'Numeric Stepper')}
                  </div>
                  <NumberInputField
                    ariaLabel={tr('增速假设', 'Growth assumption')}
                    value={numVal}
                    min={0}
                    max={100}
                    step={0.5}
                    onChange={setNumVal}
                  />
                </div>

                <div className="min-w-[220px] flex-1">
                  <div className="flex justify-between text-caption-1-semibold text-text-secondary">
                    <span>{tr('毛利率参数滑块', 'Gross Margin Slider')}</span>
                    <span className="tabular-nums text-accent-600 dark:text-accent-400">
                      {sliderVal}%
                    </span>
                  </div>
                  <Slider
                    showTooltip={false}
                    thumbLabel={tr('毛利率滑块示例', 'Gross margin slider')}
                    minValue={40}
                    maxValue={80}
                    step={1}
                    value={sliderVal}
                    onChange={setSliderVal}
                  />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Section 2: Sparkline KPI Cards */}
        <section className="grid gap-4 md:grid-cols-3">
          <SparklineCard
            hero
            label={tr('2026E 预计营业收入', '2026E Projected Revenue')}
            periodTag="2026E"
            valueText="$6,925.00M"
            deltaText={tr('较 2025A +33.7%', 'vs 2025A +33.7%')}
            deltaPositive
            trendValues={[3639, 5178, 6925, 8610, 10160]}
          />
          <SparklineCard
            label={tr('2026E 推理毛利', '2026E Gross Profit')}
            periodTag="2026E"
            valueText="$2,461.38M"
            deltaText={tr('较 2025A +15.2%', 'vs 2025A +15.2%')}
            deltaPositive
            trendValues={[1412, 2136, 2461, 3085, 3690]}
          />
          <SparklineCard
            label={tr('综合毛利率中枢', 'Blended Gross Margin')}
            periodTag="2026E"
            valueText="61.8%"
            deltaText={tr('较 2025A -2.4pct', 'vs 2025A -2.4pct')}
            deltaPositive={false}
            trendValues={[59.1, 64.2, 61.8, 62.4, 63.0]}
          />
        </section>

        {/* Section 3: Financial Chart Components */}
        <div className="grid gap-6 xl:grid-cols-2">
          <ChartCard
            title={tr('分业务收入构成（细环外引图）', 'Revenue Mix (Thin Donut)')}
            subtitle={tr('0.72 内径细圆环、扇区白边分隔与外围百分比直标', '0.72 inner radius ring with external share labels')}
            unitLabel={tr('USD · 百万', 'USD · M')}
            sourceNote={tr('示例数据：2026E 基准拆分', 'Sample data: 2026E base mix')}
          >
            <DonutChart
              data={sampleMix}
              labelAccessor="segment"
              valueAccessor="revenue"
              currency="USD"
              scale={1_000_000}
            >
              <DonutChart.Center label={tr('2026E 总营收', '2026E Total')} />
              <DonutChart.Labels valueType="relative" />
              <DonutChart.Legend />
            </DonutChart>
          </ChartCard>

          <ChartCard
            title={tr('实绩与预测对比柱图', 'Actual vs Forecast Bars')}
            subtitle={tr('柔和圆角轨道底衬，实心渐变柱代表历史实绩，浅色顶线柱代表预测期', 'Solid bars for actuals, accented soft bars for forecast periods')}
            unitLabel={tr('USD · 百万', 'USD · M')}
            hasForecastSplit
            sourceNote={tr('示例数据：2024A–2027E 营收与毛利', 'Sample data: 2024A–2027E revenue & profit')}
          >
            <SeriesBarLineChart
              periods={['2024A', '2025A', '2026E', '2027E']}
              rows={sampleSeries}
              xKey="period"
              actualThrough="2025A"
              currency="USD"
              scale={1_000_000}
              height={248}
              series={[
                { key: 'rev', label: tr('营业总收入', 'Revenue'), kind: 'bar' },
                { key: 'profit', label: tr('毛利', 'Gross Profit'), kind: 'bar' },
              ]}
            />
          </ChartCard>
        </div>

        <ChartCard
          title={tr('营收增减变动拆解（瀑布桥）', 'Revenue Contribution Bridge')}
          subtitle={tr('直观呈现各业务分项对总收入的贡献额', 'Segment-level contribution waterfall')}
          unitLabel={tr('USD · 百万', 'USD · M')}
        >
          <WaterfallBridgeChart
            start={0}
            end={6925}
            isAdditiveFromZero
            currency="USD"
            scale={1_000_000}
            height={230}
            endLabel={tr('2026E 预计总营收', '2026E Total')}
            steps={[
              { term: 'api', label: tr('企业 API & Bedrock', 'Enterprise API'), from: 0, to: 4760, change: 4760 },
              { term: 'code', label: tr('Claude Code', 'Claude Code'), from: 4760, to: 6515, change: 1755 },
              { term: 'sub', label: tr('订阅业务', 'Subscriptions'), from: 6515, to: 6925, change: 410 },
            ]}
          />
        </ChartCard>
      </div>

      <StudioDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        title={tr('弹窗组件示例', 'Modal Dialog Example')}
        subtitle={tr('点击背景区域或按 Esc 键可直接关闭', 'Click backdrop or press Esc to close')}
      >
        <div className="space-y-4 text-body-2-regular text-text-secondary">
          <p>
            {tr(
              '所有弹窗统一采用原生顶层模态对话框，自动锁定键盘焦点并适配浅色与深色主题。',
              'All modals use native top-layer <dialog> elements with automatic focus trapping and light/dark theme support.',
            )}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onPress={() => setDialogOpen(false)}>
              {tr('关闭', 'Close')}
            </Button>
            <Button
              variant="primary"
              onPress={() => {
                setDialogOpen(false);
                notify(tr('已确认', 'Confirmed'));
              }}
            >
              {tr('确定', 'Confirm')}
            </Button>
          </div>
        </div>
      </StudioDialog>
    </div>
  );
}
