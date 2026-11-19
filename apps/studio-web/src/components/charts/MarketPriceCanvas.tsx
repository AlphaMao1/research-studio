import { useEffect, useMemo, useRef, useState } from 'react';
import { AreaSeries, ColorType, createChart, type IChartApi, type ISeriesApi, type Time } from 'lightweight-charts';
import { formatValue } from '../../lib/format';

export interface PriceBarItem {
  session_date: string;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  volume?: number | null;
  currency?: string;
}

interface MarketPriceCanvasProps {
  bars: PriceBarItem[];
  currency?: string;
  height?: number;
}

type RangeKey = '3M' | '6M' | '1Y' | 'ALL';

export function MarketPriceCanvas({ bars, currency = 'CNY', height = 260 }: MarketPriceCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Area'> | null>(null);
  const [range, setRange] = useState<RangeKey>('1Y');

  const sorted = useMemo(
    () =>
      [...bars]
        .filter((b) => b.close !== null && b.session_date)
        .sort((a, b) => a.session_date.localeCompare(b.session_date)),
    [bars],
  );

  const filtered = useMemo(() => {
    if (!sorted.length || range === 'ALL') return sorted;
    const latest = new Date(sorted[sorted.length - 1].session_date);
    const days = range === '3M' ? 92 : range === '6M' ? 184 : 366;
    const cutoff = new Date(latest.getTime() - days * 86400_000).toISOString().slice(0, 10);
    const sliced = sorted.filter((b) => b.session_date >= cutoff);
    return sliced.length >= 2 ? sliced : sorted;
  }, [sorted, range]);

  const summary = useMemo(() => {
    if (!filtered.length) return null;
    const first = Number(filtered[0].close);
    const last = Number(filtered[filtered.length - 1].close);
    const pct = first > 0 ? ((last - first) / first) * 100 : 0;
    return { last, pct, date: filtered[filtered.length - 1].session_date };
  }, [filtered]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const readThemeColors = () => {
      const meta = document.querySelector('meta[name="color-scheme"]')?.getAttribute('content') || 'light dark';
      const isDark =
        meta === 'dark' || (meta === 'light dark' && window.matchMedia('(prefers-color-scheme: dark)').matches);
      return isDark
        ? {
            text: '#a6a29a',
            grid: '#262523',
            border: '#32302d',
            line: '#5ec2d6',
            top: 'rgba(94, 194, 214, 0.22)',
            bottom: 'rgba(94, 194, 214, 0.0)',
          }
        : {
            text: '#6e6a63',
            grid: '#eceae4',
            border: '#dfdcd4',
            line: '#1a5f70',
            top: 'rgba(26, 95, 112, 0.16)',
            bottom: 'rgba(26, 95, 112, 0.0)',
          };
    };

    const colors = readThemeColors();
    const chart = createChart(el, {
      width: el.clientWidth || 640,
      height,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: colors.text,
        fontFamily: "Inter, 'PingFang SC', sans-serif",
        fontSize: 11,
        attributionLogo: false,
      },
      grid: {
        vertLines: { visible: false },
        horzLines: { color: colors.grid },
      },
      rightPriceScale: {
        borderColor: colors.border,
      },
      timeScale: {
        borderColor: colors.border,
        rightOffset: 4,
      },
      crosshair: {
        horzLine: { labelBackgroundColor: colors.line },
        vertLine: { labelBackgroundColor: colors.line },
      },
    });

    const area = chart.addSeries(AreaSeries, {
      lineColor: colors.line,
      topColor: colors.top,
      bottomColor: colors.bottom,
      lineWidth: 2,
    });

    chartRef.current = chart;
    seriesRef.current = area;

    const resizeObs = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w && w > 80) chart.applyOptions({ width: Math.floor(w) });
    });
    resizeObs.observe(el);

    const syncTheme = () => {
      const next = readThemeColors();
      chart.applyOptions({
        layout: { textColor: next.text },
        grid: { horzLines: { color: next.grid } },
        rightPriceScale: { borderColor: next.border },
        timeScale: { borderColor: next.border },
      });
      area.applyOptions({
        lineColor: next.line,
        topColor: next.top,
        bottomColor: next.bottom,
      });
    };
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    mql.addEventListener('change', syncTheme);
    window.addEventListener('studio:scheme-change', syncTheme);

    return () => {
      mql.removeEventListener('change', syncTheme);
      window.removeEventListener('studio:scheme-change', syncTheme);
      resizeObs.disconnect();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, [height]);

  useEffect(() => {
    if (!seriesRef.current || !chartRef.current) return;
    seriesRef.current.setData(
      filtered.map((b) => ({
        time: b.session_date as Time,
        value: Number(b.close),
      })),
    );
    chartRef.current.timeScale().fitContent();
  }, [filtered]);

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        {summary ? (
          <div className="flex items-baseline gap-3">
            <span className="tabular-nums text-[26px] font-bold tracking-[-0.025em] text-[var(--ink-primary)]">
              {formatValue(summary.last, { currency })}
            </span>
            <span className="tabular-nums text-[12.5px] text-[var(--ink-tertiary)]">
              区间变动 {summary.pct >= 0 ? '+' : ''}
              {summary.pct.toFixed(1)}% · 截至 {summary.date}
            </span>
          </div>
        ) : (
          <span className="text-[12.5px] text-[var(--ink-tertiary)]">暂无行情序列</span>
        )}

        {/* Ghost range buttons per ui-craft dashboard toolbar rules */}
        <div role="group" aria-label="行情时间跨度" className="inline-flex items-center gap-1">
          {(['3M', '6M', '1Y', 'ALL'] as const).map((r) => {
            const active = range === r;
            return (
              <button
                key={r}
                type="button"
                onClick={() => setRange(r)}
                className={`rounded-[5px] px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                  active
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--ink-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {r === 'ALL' ? '全部' : r}
              </button>
            );
          })}
        </div>
      </div>

      <div ref={containerRef} className="w-full" />
    </div>
  );
}
