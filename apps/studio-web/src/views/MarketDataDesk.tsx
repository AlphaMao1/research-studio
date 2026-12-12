import { useEffect, useMemo, useState } from 'react';
import {
  RiCheckboxCircleFill,
  RiDownloadCloud2Line,
  RiExternalLinkLine,
  RiRefreshLine,
  RiSearchLine,
} from '@remixicon/react';
import { cx } from '@/utils/cx';
import { studioApi } from '../api/client';
import type { InstrumentInfo, ProjectMeta } from '../api/types';
import { formatValue } from '../lib/format';
import { useI18n } from '../lib/i18n';
import { friendlyErrorMessage } from '../lib/rsLinks';
import { ChartCard, MarketPriceCanvas, type PriceBarItem } from '../components/charts';
import { Button, SegmentedControl, useStudioToast } from '../components/ui';

interface MarketDataDeskProps {
  projects: ProjectMeta[];
  onImportedToProject: (slug: string) => void;
}

const QUICK_SYMBOLS = [
  { id: 'US.ANT', nameZh: 'Anthropic', nameEn: 'Anthropic', code: 'ANT' },
  { id: 'US.PDD', nameZh: '拼多多', nameEn: 'PDD Holdings', code: 'PDD' },
  { id: 'US.NVDA', nameZh: 'NVIDIA', nameEn: 'NVIDIA', code: 'NVDA' },
  { id: 'US.AMZN', nameZh: '亚马逊', nameEn: 'Amazon', code: 'AMZN' },
  { id: 'CN.SH.688008', nameZh: '澜起科技', nameEn: 'Montage Tech', code: '688008.SH' },
  { id: 'HK.00700', nameZh: '腾讯控股', nameEn: 'Tencent', code: '00700.HK' },
];

export function MarketDataDesk({ projects, onImportedToProject }: MarketDataDeskProps) {
  const { notify } = useStudioToast();
  const { locale, tr } = useI18n();
  const [searchInput, setSearchInput] = useState('');
  const [hits, setHits] = useState<InstrumentInfo[]>([]);
  const [selectedSymbol, setSelectedSymbol] = useState('US.ANT');
  const [section, setSection] = useState<'quarterly' | 'annual' | 'ttm' | 'half_year'>('quarterly');
  const [bars, setBars] = useState<PriceBarItem[]>([]);
  const [barCurrency, setBarCurrency] = useState('USD');
  const [barProviders, setBarProviders] = useState<string[]>([]);
  const [facts, setFacts] = useState<Array<Record<string, unknown>>>([]);
  const [factProviders, setFactProviders] = useState<string[]>([]);
  const [filings, setFilings] = useState<Array<Record<string, unknown>>>([]);
  const [cachedReleases, setCachedReleases] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [targetProject, setTargetProject] = useState(projects[0]?.slug || '');

  useEffect(() => {
    if (!targetProject && projects[0]?.slug) setTargetProject(projects[0].slug);
  }, [projects, targetProject]);

  useEffect(() => {
    const q = searchInput.trim();
    if (!q) {
      setHits([]);
      return;
    }
    const timer = window.setTimeout(() => {
      studioApi
        .searchInstruments(q)
        .then((res) => setHits(res.instruments.slice(0, 8)))
        .catch(() => {});
    }, 200);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadFromCache = async (sym: string, sec: typeof section) => {
    const [bRes, fRes, filRes] = await Promise.all([
      studioApi.queryMarketData({ dataset: 'bars', instrument_id: sym, adjust: 'forward', limit: 500 }),
      studioApi.queryMarketData({
        dataset: 'facts',
        section: sec,
        instrument_id: sym,
        fields: [
          'revenue',
          'operating_income',
          'net_profit',
          'operating_cashflow',
          'rd_expense',
          'total_assets',
          'monetary_funds',
          'cash_and_equivalents',
        ],
        limit: 200,
      }),
      studioApi.listFilings({ instrument_id: sym, cached_only: true, limit: 12 }).catch(() => ({ rows: [] })),
    ]);

    let barRows = (bRes.rows as PriceBarItem[]) ?? [];
    let usedProviders = (bRes.provider_used as string[]) ?? [];
    if (barRows.length > 0 && barRows.every((r) => r.close === null || r.close === undefined)) {
      const rawRes = await studioApi
        .queryMarketData({ dataset: 'bars', instrument_id: sym, adjust: 'none', limit: 500 })
        .catch(() => null);
      if (rawRes && Array.isArray(rawRes.rows) && rawRes.rows.length > 0) {
        barRows = rawRes.rows as PriceBarItem[];
        usedProviders = (rawRes.provider_used as string[]) ?? usedProviders;
      }
    }
    setBars(barRows);
    setBarCurrency(barRows[0]?.currency || (sym.startsWith('US.') ? 'USD' : sym.startsWith('HK.') ? 'HKD' : 'CNY'));
    setBarProviders(usedProviders);
    setFacts((fRes.rows as Array<Record<string, unknown>>) ?? []);
    setFactProviders((fRes.provider_used as string[]) ?? []);
    setFilings((filRes.rows as Array<Record<string, unknown>>) ?? []);
  };

  useEffect(() => {
    loadFromCache(selectedSymbol, section).catch(() => {});
  }, [selectedSymbol, section]);

  const handleFetchNow = async () => {
    setLoading(true);
    try {
      const today = new Date().toISOString().slice(0, 10);
      const barStart = new Date(Date.now() - 400 * 86400_000).toISOString().slice(0, 10);
      const factStart = new Date(Date.now() - 1100 * 86400_000).toISOString().slice(0, 10);
      await Promise.all([
        studioApi.fetchMarketData({
          dataset: 'bars',
          instrument_id: selectedSymbol,
          start: barStart,
          end: today,
          adjust: 'forward',
        }),
        studioApi.fetchMarketData({
          dataset: 'facts',
          instrument_id: selectedSymbol,
          start: factStart,
          end: today,
        }),
        studioApi.listFilings({
          instrument_id: selectedSymbol,
          start: new Date(Date.now() - 240 * 86400_000).toISOString().slice(0, 10),
          end: today,
          limit: 12,
        }),
      ]);
      await loadFromCache(selectedSymbol, section);
      notify(tr('行情与财务数据已更新', 'Prices and financials refreshed'));
    } catch (err) {
      notify(friendlyErrorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleCachePdf = async (releaseId: string) => {
    try {
      const res = await studioApi.cacheFiling(selectedSymbol, releaseId);
      setCachedReleases((prev) => ({ ...prev, [releaseId]: res.library_sha256.slice(0, 8) }));
      notify(tr('公告原文已下载到本地', 'Filing cached locally'));
    } catch (err) {
      notify(friendlyErrorMessage(err), 'error');
    }
  };

  const handleSendToProject = async () => {
    if (!targetProject) return;
    const cleanCode = selectedSymbol.replace(/\./g, '_').toLowerCase();
    const secLabel = {
      quarterly: tr('单季财报', 'Quarterly'),
      annual: tr('年度财报', 'Annual'),
      ttm: tr('TTM 财报', 'TTM'),
      half_year: tr('半年度财报', 'Half-Year'),
    }[section];
    await studioApi.importBaseTable(targetProject, {
      table_id: `${cleanCode}_${section}`,
      title: `${selectedSymbol} · ${secLabel}`,
      query: {
        dataset: 'facts',
        section,
        instrument_id: selectedSymbol,
        fields: [
          'revenue',
          'operating_income',
          'net_profit',
          'operating_cashflow',
          'rd_expense',
          'total_assets',
        ],
      },
    });
    notify(tr('已导入至项目资料', 'Imported to project sources'));
    onImportedToProject(targetProject);
  };

  const activeQuick = QUICK_SYMBOLS.find((q) => q.id === selectedSymbol);
  const displaySecurityName = activeQuick
    ? `${locale === 'en' ? activeQuick.nameEn : activeQuick.nameZh} (${activeQuick.code})`
    : selectedSymbol;

  const pivoted = useMemo(() => {
    const periodsSet = new Set<string>();
    const byMetric = new Map<string, Map<string, { value: number | null; reason?: string; currency?: string }>>();
    let reportCurrency = '';

    for (const row of facts) {
      const p = String(row.period_end ?? '');
      const m = String(row.metric_id ?? '');
      if (!p || !m) continue;
      periodsSet.add(p);
      if (!reportCurrency && typeof row.currency === 'string') reportCurrency = row.currency;
      if (!byMetric.has(m)) byMetric.set(m, new Map());
      byMetric.get(m)!.set(p, {
        value: typeof row.value === 'number' ? row.value : null,
        reason: typeof row.reason === 'string' ? row.reason : undefined,
        currency: typeof row.currency === 'string' ? row.currency : undefined,
      });
    }
    const periods = Array.from(periodsSet).sort().slice(-6);
    for (const [metric, pMap] of Array.from(byMetric.entries())) {
      const hasAnyVisible = periods.some((p) => {
        const cell = pMap.get(p);
        return cell && (cell.value !== null || cell.reason === 'not_reported');
      });
      if (!hasAnyVisible) byMetric.delete(metric);
    }
    const metricLabels: Record<string, string> = {
      revenue: tr('营业总收入', 'Revenue'),
      operating_income: tr('营业利润', 'Operating Income'),
      net_profit: tr('归母净利润', 'Net Income'),
      operating_cashflow: tr('经营活动现金流净额', 'Operating Cash Flow'),
      rd_expense: tr('研发费用', 'R&D Expense'),
      total_assets: tr('总资产', 'Total Assets'),
      monetary_funds: tr('货币资金', 'Cash & Bank'),
      cash_and_equivalents: tr('现金及等价物', 'Cash & Equivalents'),
    };
    return { periods, byMetric, metricLabels, reportCurrency };
  }, [facts, tr]);

  return (
    <div className="studio-scroll h-full overflow-y-auto px-6 pt-5 pb-12">
      <div className="mx-auto max-w-[1180px] space-y-5">
        {/* Crisp Architectural Search & Ticker Control Bar */}
        <div className="studio-card flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative w-[256px]">
              <RiSearchLine className="pointer-events-none absolute top-2 left-3 size-4 text-foreground-icon-tertiary" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={tr('搜索代码、公司简称或美股代码…', 'Search US, A-share, or HK ticker…')}
                className="h-8 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-well)] pr-3 pl-9 text-body-2-regular text-text-primary transition-colors focus:border-accent-500 focus:bg-[var(--bg-surface)] focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
              />
              {hits.length > 0 && (
                <div className="studio-card absolute top-full left-0 z-20 mt-1.5 w-full p-1 shadow-xl">
                  {hits.map((h) => (
                    <button
                      key={h.instrument_id}
                      type="button"
                      onClick={() => {
                        setSelectedSymbol(h.instrument_id);
                        setSearchInput('');
                        setHits([]);
                      }}
                      className="flex w-full cursor-pointer items-center justify-between rounded-lg px-3 py-1.5 text-left text-body-2-regular transition-colors hover:bg-[var(--bg-well)]"
                    >
                      <span className="font-medium text-text-primary">
                        {h.name || h.instrument_id}
                      </span>
                      <span className="font-mono text-caption-2-medium text-text-tertiary">
                        {h.instrument_id}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-well)] p-1">
              {QUICK_SYMBOLS.map((item) => {
                const active = selectedSymbol === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSelectedSymbol(item.id)}
                    className={cx(
                      'cursor-pointer rounded-lg px-2.5 py-1 text-caption-1-medium transition-all duration-150',
                      active
                        ? 'bg-[var(--bg-surface)] font-semibold text-text-primary shadow-card ring-1 ring-[var(--border-card)]'
                        : 'text-text-secondary hover:text-text-primary',
                    )}
                  >
                    {locale === 'en' ? item.nameEn : item.nameZh} · {item.code}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {projects.length > 0 && (
              <div className="flex items-center gap-1.5">
                <label htmlFor="market-desk-target-project" className="sr-only">
                  {tr('选择目标项目', 'Select target project')}
                </label>
                <select
                  id="market-desk-target-project"
                  name="target_project"
                  value={targetProject}
                  onChange={(e) => setTargetProject(e.target.value)}
                  className="studio-select max-w-[200px]"
                >
                  {projects.map((p) => {
                    const shortName =
                      (p.title || p.slug).split(/\s*[：—–]\s*|:\s+(?![^()]*\))/)[0]?.trim() ||
                      p.title ||
                      p.slug;
                    return (
                      <option key={p.slug} value={p.slug}>
                        {shortName}
                      </option>
                    );
                  })}
                </select>
                <Button
                  variant="secondary"
                  size="sm"
                  isDisabled={!facts.length}
                  onPress={handleSendToProject}
                >
                  {tr('导入到项目', 'Import to Project')}
                </Button>
              </div>
            )}

            <Button
              variant="primary"
              size="sm"
              loading={loading}
              icon={<RiRefreshLine className="size-3.5" />}
              onPress={handleFetchNow}
            >
              {tr('更新数据', 'Refresh Data')}
            </Button>
          </div>
        </div>

        {/* Price Chart */}
        <ChartCard
          title={`${displaySecurityName} · ${tr('股价走势', 'Price History')}`}
          subtitle={`${tr('前复权日线', 'Adjusted Daily')} · ${barCurrency}`}
          sourceNote={barProviders.length ? `${tr('数据来源：', 'Providers: ')}${barProviders.join(', ').toUpperCase()}` : undefined}
          exportSlug={`${selectedSymbol}-price`}
        >
          <MarketPriceCanvas bars={bars} currency={barCurrency} />
        </ChartCard>

        {/* Financial Summary Matrix */}
        <ChartCard
          title={`${displaySecurityName} · ${tr('财务摘要', 'Financial Summary')}`}
          subtitle={pivoted.reportCurrency ? `${tr('报表币种：', 'Reporting Currency: ')}${pivoted.reportCurrency}` : undefined}
          sourceNote={factProviders.length ? `${tr('数据来源：', 'Providers: ')}${factProviders.join(', ').toUpperCase()}` : undefined}
          headerRight={
            <SegmentedControl
              ariaLabel={tr('财报口径', 'Reporting basis')}
              size="sm"
              value={section}
              onChange={(next) => setSection(next)}
              options={[
                { id: 'quarterly', label: tr('单季', 'Quarterly') },
                { id: 'annual', label: tr('年度', 'Annual') },
                { id: 'ttm', label: 'TTM' },
                { id: 'half_year', label: tr('半年度', 'Half-Year') },
              ]}
            />
          }
        >
          {pivoted.periods.length > 0 ? (
            <div className="studio-table-region">
              <table className="studio-table">
                <thead>
                  <tr>
                    <th>{tr('科目', 'Line Item')}</th>
                    {pivoted.periods.map((p) => (
                      <th key={p} data-numeric="true">
                        {p}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {Array.from(pivoted.byMetric.entries()).map(([metric, pMap]) => (
                    <tr key={metric}>
                      <th scope="row">{pivoted.metricLabels[metric] || metric}</th>
                      {pivoted.periods.map((p) => {
                        const cell = pMap.get(p);
                        if (!cell || cell.value === null) {
                          return (
                            <td key={p} data-numeric="true" className="text-text-tertiary">
                              {cell?.reason === 'not_reported' ? tr('未披露', 'N/R') : '—'}
                            </td>
                          );
                        }
                        return (
                          <td key={p} data-numeric="true">
                            {formatValue(cell.value, {
                              currency: cell.currency || pivoted.reportCurrency,
                              compact: true,
                            })}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="py-6 text-center text-body-2-regular text-text-tertiary">
              {tr(
                '本地暂无该标的财务数据，点击右上角「更新数据」即可获取。',
                'No cached financials for this ticker yet. Click "Refresh Data" to fetch.',
              )}
            </p>
          )}
        </ChartCard>

        {/* Filings */}
        <section className="studio-card overflow-hidden">
          <div className="border-b border-[var(--border-hairline)] px-5 py-3.5">
            <h3 className="text-headline-semibold text-text-primary">
              {tr('定期报告与公告', 'Primary Filings & Disclosures')}
            </h3>
          </div>
          <div className="px-5 py-3">
            {filings.length > 0 ? (
              <div className="divide-y divide-[var(--border-hairline)]">
                {filings.map((f) => {
                  const rid = String(f.release_id ?? '');
                  const sha =
                    cachedReleases[rid] ||
                    (typeof f.library_sha256 === 'string' ? f.library_sha256.slice(0, 8) : '');
                  return (
                    <div key={rid} className="flex items-center justify-between gap-4 py-3 text-body-2-regular">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          {Boolean(f.form) && (
                            <span className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2 py-0.5 font-mono text-caption-2-medium text-text-secondary">
                              {String(f.form)}
                            </span>
                          )}
                          <span className="truncate font-medium text-text-primary">
                            {String(f.title ?? rid)}
                          </span>
                        </div>
                        <div className="tabular-nums mt-0.5 text-caption-2-regular text-text-tertiary">
                          {String(f.filing_date ?? '')}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2.5">
                        {typeof f.original_url === 'string' && (
                          <a
                            href={f.original_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-caption-1-medium text-text-secondary hover:text-accent-600"
                          >
                            <span>{tr('查看原文', 'Original')}</span>
                            <RiExternalLinkLine className="size-3.5" />
                          </a>
                        )}
                        {sha ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-status-lime-background px-2.5 py-0.5 text-caption-2-semibold text-status-lime-text">
                            <RiCheckboxCircleFill className="size-3.5" />
                            <span>{tr('已下载', 'Cached')}</span>
                          </span>
                        ) : (
                          <Button
                            variant="secondary"
                            size="xs"
                            icon={<RiDownloadCloud2Line className="size-3.5" />}
                            onPress={() => handleCachePdf(rid)}
                          >
                            {tr('下载原文', 'Cache PDF')}
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="py-3 text-body-2-regular text-text-tertiary">
                {tr('点击「更新数据」后将列出最近公告。', 'Click "Refresh Data" to list recent filings.')}
              </p>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
