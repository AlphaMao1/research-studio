import { useEffect, useMemo, useRef, useState } from 'react';
import { AreaSeries, ColorType, createChart, type IChartApi, type ISeriesApi, type Time } from 'lightweight-charts';
import { RiArrowDownCircleFill, RiArrowUpCircleFill } from '@remixicon/react';
import { THEME_CHANGE_EVENT } from '@/components/application/theme/theme-toggle';
import { cx } from '@/utils/cx';
import { formatValue } from '../../lib/format';
import { useI18n } from '../../lib/i18n';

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

export function MarketPriceCanvas({ bars, currency = 'CNY', height = 264 }: MarketPriceCanvasProps) {
  const { locale, tr } = useI18n();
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
      const isDark = document.documentElement.classList.contains('dark');
      return isDark
        ? {
            text: '#a1a1aa',
            grid: 'rgba(255, 255, 255, 0.06)',
            border: 'rgba(255, 255, 255, 0.10)',
            line: '#3b82f6',
            top: 'rgba(59, 130, 246, 0.24)',
            bottom: 'rgba(59, 130, 246, 0.0)',
          }
        : {
            text: '#71717a',
            grid: 'rgba(15, 23, 42, 0.055)',
            border: 'rgba(15, 23, 42, 0.09)',
            line: '#2563eb',
            top: 'rgba(37, 99, 235, 0.18)',
            bottom: 'rgba(37, 99, 235, 0.0)',
          };
    };

    const colors = readThemeColors();
    const chart = createChart(el, {
      width: el.clientWidth || 640,
      height,
      localization: {
        locale: locale === 'en' ? 'en-US' : 'zh-CN',
      },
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
        crosshair: {
          horzLine: { labelBackgroundColor: next.line },
          vertLine: { labelBackgroundColor: next.line },
        },
      });
      area.applyOptions({
        lineColor: next.line,
        topColor: next.top,
        bottomColor: next.bottom,
      });
    };
    window.addEventListener(THEME_CHANGE_EVENT, syncTheme);
    window.addEventListener('studio:scheme-change', syncTheme);

    return () => {
      window.removeEventListener(THEME_CHANGE_EVENT, syncTheme);
      window.removeEventListener('studio:scheme-change', syncTheme);
      resizeObs.disconnect();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, [height]);

  useEffect(() => {
    if (!chartRef.current) return;
    chartRef.current.applyOptions({
      localization: { locale: locale === 'en' ? 'en-US' : 'zh-CN' },
    });
  }, [locale]);

  useEffect(() => {
    if (!seriesRef.current || !chartRef.current) return;
    seriesRef.current.setData(
      filtered.map((b) => ({
        time: b.session_date as Time,
        value: Number(b.close),
      })),
    );
    if (filtered.length > 0) {
      const el = containerRef.current;
      if (el && el.clientWidth > 80) {
        chartRef.current.applyOptions({ width: Math.floor(el.clientWidth) });
      }
      requestAnimationFrame(() => {
        chartRef.current?.timeScale().fitContent();
      });
    }
  }, [filtered]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {summary ? (
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="tabular-nums text-display-4-semibold tracking-tight text-text-primary">
              {formatValue(summary.last, { currency })}
            </span>
            <span
              className={cx(
                'inline-flex items-center gap-1 rounded-full py-0.5 ps-1 pe-2 tabular-nums text-caption-1-semibold',
                summary.pct >= 0
                  ? 'bg-status-lime-background text-status-lime-text'
                  : 'bg-status-rose-background text-status-rose-text',
              )}
            >
              {summary.pct >= 0 ? (
                <RiArrowUpCircleFill className="size-3.5" aria-hidden />
              ) : (
                <RiArrowDownCircleFill className="size-3.5" aria-hidden />
              )}
              <span>
                {summary.pct >= 0 ? '+' : ''}
                {summary.pct.toFixed(1)}%
              </span>
            </span>
            <span className="tabular-nums text-caption-1-regular text-text-tertiary">
              {tr(`截至 ${summary.date}`, `As of ${summary.date}`)}
            </span>
          </div>
        ) : (
          <span className="text-body-2-regular text-text-tertiary">
            {tr('暂无行情序列', 'No price history')}
          </span>
        )}

        <div
          role="group"
          aria-label={tr('行情时间跨度', 'Price timeframe')}
          className="inline-flex items-center gap-0.5 rounded-xl bg-background-secondary-default p-1"
        >
          {(['3M', '6M', '1Y', 'ALL'] as const).map((r) => {
            const active = range === r;
            return (
              <button
                key={r}
                type="button"
                onClick={() => setRange(r)}
                className={cx(
                  'cursor-pointer rounded-lg px-2.5 py-1 text-caption-1-medium transition-all duration-150',
                  active
                    ? 'bg-background-inner-default text-text-primary shadow-card'
                    : 'text-text-secondary hover:text-text-primary',
                )}
              >
                {r === 'ALL' ? tr('全部', 'ALL') : r}
              </button>
            );
          })}
        </div>
      </div>

      <div
        ref={containerRef}
        className={cx('w-full', filtered.length === 0 && 'pointer-events-none h-0 overflow-hidden opacity-0')}
      />
    </div>
  );
}
