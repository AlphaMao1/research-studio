import { useState } from 'react';
import { Bell, Download, Plus, RefreshCw } from 'lucide-react';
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
  useStudioToast,
} from '../components/ui';

export function ComponentSystemSurface() {
  const { notify } = useStudioToast();
  const [segmentVal, setSegmentVal] = useState<'q' | 'fy' | 'ttm'>('q');
  const [numVal, setNumVal] = useState(24.5);
  const [sliderVal, setSliderVal] = useState(62);
  const [demoLoading, setDemoLoading] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);

  const sampleMix = [
    { segment: '内存接口芯片 (RCD)', revenue: 4760 },
    { segment: 'AI 运力芯片 (Retimer/MRCD)', revenue: 1755 },
    { segment: '津逮服务器平台', revenue: 410 },
  ];

  const sampleSeries = [
    { period: '2024A', rev: 3639, profit: 1412 },
    { period: '2025A', rev: 5178, profit: 2136 },
    { period: '2026E', rev: 6925, profit: 2461 },
    { period: '2027E', rev: 8610, profit: 3085 },
  ];

  return (
    <div className="h-full overflow-y-auto px-8 py-6">
      <div className="mx-auto max-w-[1160px] space-y-7">
        {/* Section 1: UI Primitives */}
        <section
          className="studio-squircle rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6"
          style={{ boxShadow: 'var(--shadow-card)' }}
        >
          <div className="border-b border-[var(--border-hairline)] pb-3.5">
            <h2 className="text-[15.5px] font-semibold text-[var(--ink-primary)]">
              基础交互组件
            </h2>
            <p className="mt-0.5 text-[12.5px] text-[var(--ink-secondary)]">
              统一管理按钮层级、分段切换、数值微调与轻量状态提示，所有页面直接复用同一套基础控件。
            </p>
          </div>

          <div className="mt-5 grid gap-6 md:grid-cols-2">
            {/* Tactile 5-tier Buttons */}
            <div className="space-y-2.5">
              <div className="text-[12px] font-semibold text-[var(--ink-secondary)]">
                五级按钮层级（带按压下沉与旋转反馈）
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <Button variant="primary" icon={<Plus className="h-3.5 w-3.5" />}>
                  主操作
                </Button>
                <Button variant="secondary" icon={<Download className="h-3.5 w-3.5" />}>
                  次级按钮
                </Button>
                <Button variant="tertiary">弱化按钮</Button>
                <Button variant="ghost">无边框按钮</Button>
                <Button variant="text">文字链接</Button>
              </div>
              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <Button
                  variant="secondary"
                  size="sm"
                  loading={demoLoading}
                  icon={<RefreshCw className="h-3.5 w-3.5" />}
                  onPress={() => {
                    setDemoLoading(true);
                    window.setTimeout(() => {
                      setDemoLoading(false);
                      notify('数据同步已完成');
                    }, 500);
                  }}
                >
                  测试加载态
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<Bell className="h-3.5 w-3.5" />}
                  onPress={() => notify('操作已保存')}
                >
                  触发轻提示
                </Button>
                <Button variant="secondary" size="sm" onPress={() => setDialogOpen(true)}>
                  打开弹窗
                </Button>
              </div>
            </div>

            {/* Choice & Numeric Controls */}
            <div className="space-y-3.5">
              <div className="space-y-1.5">
                <div className="text-[12px] font-semibold text-[var(--ink-secondary)]">
                  分段选择（2–5 个互斥短选项）
                </div>
                <SegmentedControl
                  ariaLabel="期间切换示例"
                  value={segmentVal}
                  onChange={setSegmentVal}
                  options={[
                    { id: 'q', label: '单季' },
                    { id: 'fy', label: '年度' },
                    { id: 'ttm', label: '滚动 TTM' },
                  ]}
                />
              </div>

              <div className="flex flex-wrap items-center gap-5 pt-1">
                <div className="space-y-1">
                  <div className="text-[12px] font-semibold text-[var(--ink-secondary)]">
                    数值步进输入
                  </div>
                  <NumberInputField
                    ariaLabel="增速假设"
                    value={numVal}
                    min={0}
                    max={100}
                    step={0.5}
                    onChange={setNumVal}
                  />
                </div>

                <div className="min-w-[200px] flex-1 space-y-1">
                  <div className="flex justify-between text-[12px] font-semibold text-[var(--ink-secondary)]">
                    <span>毛利率滑块</span>
                    <span className="tabular-nums text-[var(--accent)]">{sliderVal}%</span>
                  </div>
                  <input
                    type="range"
                    className="studio-slider"
                    min={40}
                    max={80}
                    step={1}
                    value={sliderVal}
                    aria-label="毛利率滑块示例"
                    style={
                      {
                        '--attr-min': 40,
                        '--attr-max': 80,
                        '--control-value': sliderVal,
                      } as React.CSSProperties
                    }
                    onInput={(e) => {
                      e.currentTarget.style.setProperty('--control-value', e.currentTarget.value);
                    }}
                    onChange={(e) => setSliderVal(Number(e.target.value))}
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
            label="2026E 预计营业收入"
            periodTag="2026E"
            valueText="¥6,925.00M"
            deltaText="较 2025A +33.7%"
            deltaPositive
            trendValues={[3639, 5178, 6925, 8610, 10160]}
          />
          <SparklineCard
            label="2026E 归母净利润"
            periodTag="2026E"
            valueText="¥2,461.38M"
            deltaText="较 2025A +15.2%"
            deltaPositive
            trendValues={[1412, 2136, 2461, 3085, 3690]}
          />
          <SparklineCard
            label="综合毛利率中枢"
            periodTag="2026E"
            valueText="61.8%"
            deltaText="较 2025A -2.4pct"
            deltaPositive={false}
            trendValues={[59.1, 64.2, 61.8, 62.4, 63.0]}
          />
        </section>

        {/* Section 3: Financial Chart Components */}
        <div className="grid gap-6 xl:grid-cols-2">
          <ChartCard
            title="分业务收入构成（复合环形图）"
            subtitle="支持中心汇总指标、自动隐藏窄扇区文字与跟随气泡"
            unitLabel="CNY · 百万"
            sourceNote="示例数据：澜起科技 2026E 基准预测"
          >
            <DonutChart
              data={sampleMix}
              labelAccessor="segment"
              valueAccessor="revenue"
              currency="CNY"
              scale={1_000_000}
            >
              <DonutChart.Center label="2026E 总营收" />
              <DonutChart.Labels valueType="relative" />
              <DonutChart.Legend />
            </DonutChart>
          </ChartCard>

          <ChartCard
            title="实绩与预测对比柱图"
            subtitle="实心柱代表历史已披露数据，斜线柱代表预测期"
            unitLabel="CNY · 百万"
            hasForecastSplit
            sourceNote="示例数据：2024A–2027E 营收与利润"
          >
            <SeriesBarLineChart
              periods={['2024A', '2025A', '2026E', '2027E']}
              rows={sampleSeries}
              xKey="period"
              actualThrough="2025A"
              currency="CNY"
              scale={1_000_000}
              height={248}
              series={[
                { key: 'rev', label: '营业总收入', kind: 'bar' },
                { key: 'profit', label: '归母净利润', kind: 'bar' },
              ]}
            />
          </ChartCard>
        </div>

        <ChartCard
          title="营收增减变动拆解（瀑布桥）"
          subtitle="直观呈现各业务分项对总收入的贡献额"
          unitLabel="CNY · 百万"
        >
          <WaterfallBridgeChart
            start={0}
            end={6925}
            isAdditiveFromZero
            currency="CNY"
            scale={1_000_000}
            height={230}
            endLabel="2026E 预计总营收"
            steps={[
              { term: 'rcd', label: '内存接口芯片', from: 0, to: 4760, change: 4760 },
              { term: 'ai', label: 'AI 运力新品', from: 4760, to: 6515, change: 1755 },
              { term: 'jindai', label: '津逮服务器平台', from: 6515, to: 6925, change: 410 },
            ]}
          />
        </ChartCard>
      </div>

      <StudioDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        title="弹窗组件示例"
        subtitle="点击背景区域或按 Esc 键可直接关闭"
      >
        <div className="space-y-4 text-[13px] text-[var(--ink-secondary)]">
          <p>所有弹窗统一采用原生顶层模态对话框，自动锁定键盘焦点并适配浅色/深色主题。</p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onPress={() => setDialogOpen(false)}>
              关闭
            </Button>
            <Button
              variant="primary"
              onPress={() => {
                setDialogOpen(false);
                notify('已确认');
              }}
            >
              确定
            </Button>
          </div>
        </div>
      </StudioDialog>
    </div>
  );
}
