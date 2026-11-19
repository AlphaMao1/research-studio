import { useEffect, useMemo, useState } from 'react';
import { CloudDownload, ExternalLink, FileCheck2, RefreshCw, Search } from 'lucide-react';
import { studioApi } from '../api/client';
import type { InstrumentInfo, ProjectMeta } from '../api/types';
import { formatValue } from '../lib/format';
import { ChartCard, MarketPriceCanvas, type PriceBarItem } from '../components/charts';
import { Button, SegmentedControl, useStudioToast } from '../components/ui';

interface MarketDataDeskProps {
  projects: ProjectMeta[];
  onImportedToProject: (slug: string) => void;
}

const QUICK_SYMBOLS = [
  { id: 'CN.SH.688008', name: '澜起科技', code: '688008.SH' },
  { id: 'US.NVDA', name: 'NVIDIA', code: 'NVDA' },
  { id: 'HK.00700', name: '腾讯控股', code: '00700.HK' },
  { id: 'HK.00016', name: '新鸿基地产', code: '00016.HK' },
  { id: 'CN.BJ.920123', name: '芭薇股份', code: '920123.BJ' },
];

export function MarketDataDesk({ projects, onImportedToProject }: MarketDataDeskProps) {
  const { notify } = useStudioToast();
  const [searchInput, setSearchInput] = useState('');
  const [hits, setHits] = useState<InstrumentInfo[]>([]);
  const [selectedSymbol, setSelectedSymbol] = useState('CN.SH.688008');
  const [section, setSection] = useState<'quarterly' | 'annual' | 'ttm' | 'half_year'>('quarterly');
  const [bars, setBars] = useState<PriceBarItem[]>([]);
  const [barCurrency, setBarCurrency] = useState('CNY');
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

    const barRows = (bRes.rows as PriceBarItem[]) ?? [];
    setBars(barRows);
    setBarCurrency(barRows[0]?.currency || (sym.startsWith('US.') ? 'USD' : sym.startsWith('HK.') ? 'HKD' : 'CNY'));
    setBarProviders((bRes.provider_used as string[]) ?? []);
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
      notify('行情与财务数据已更新');
    } finally {
      setLoading(false);
    }
  };

  const handleCachePdf = async (releaseId: string) => {
    const res = await studioApi.cacheFiling(selectedSymbol, releaseId);
    setCachedReleases((prev) => ({ ...prev, [releaseId]: res.library_sha256.slice(0, 8) }));
    notify('公告原文已下载到本地');
  };

  const handleSendToProject = async () => {
    if (!targetProject) return;
    const cleanCode = selectedSymbol.replace(/\./g, '_').toLowerCase();
    const secLabel = { quarterly: '单季财报', annual: '年度财报', ttm: 'TTM 财报', half_year: '半年度财报' }[section];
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
    notify('已导入至项目资料');
    onImportedToProject(targetProject);
  };

  const activeQuick = QUICK_SYMBOLS.find((q) => q.id === selectedSymbol);
  const displaySecurityName = activeQuick
    ? `${activeQuick.name} (${activeQuick.code})`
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
    const metricLabels: Record<string, string> = {
      revenue: '营业总收入',
      operating_income: '营业利润',
      net_profit: '归母净利润',
      operating_cashflow: '经营活动现金流净额',
      rd_expense: '研发费用',
      total_assets: '总资产',
      monetary_funds: '货币资金',
      cash_and_equivalents: '现金及等价物',
    };
    return { periods, byMetric, metricLabels, reportCurrency };
  }, [facts]);

  return (
    <div className="h-full overflow-y-auto px-8 py-6">
      <div className="mx-auto max-w-[1180px] space-y-6">
        {/* Clean Security Search & Action Toolbar */}
        <div
          className="studio-squircle rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4"
          style={{ boxShadow: 'var(--shadow-card)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative w-[272px]">
                <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-[var(--ink-muted)]" />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="搜索代码、公司简称或美股代码…"
                  className="h-[32px] w-full rounded-[7px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] pr-3 pl-8 text-[13px] focus:border-[var(--accent)] focus:outline-none"
                />
                {hits.length > 0 && (
                  <div
                    className="absolute top-full left-0 z-20 mt-1 w-full rounded-[9px] border border-[var(--border-strong)] bg-[var(--bg-surface)] py-1"
                    style={{ boxShadow: 'var(--shadow-overlay)' }}
                  >
                    {hits.map((h) => (
                      <button
                        key={h.instrument_id}
                        type="button"
                        onClick={() => {
                          setSelectedSymbol(h.instrument_id);
                          setSearchInput('');
                          setHits([]);
                        }}
                        className="flex w-full items-center justify-between px-3 py-1.5 text-left text-[12.5px] hover:bg-[var(--bg-hover)]"
                      >
                        <span className="font-medium text-[var(--ink-primary)]">
                          {h.name || h.instrument_id}
                        </span>
                        <span className="font-mono text-[11px] text-[var(--ink-tertiary)]">
                          {h.instrument_id}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1">
                {QUICK_SYMBOLS.map((item) => {
                  const active = selectedSymbol === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedSymbol(item.id)}
                      className={`cursor-pointer rounded-[6px] px-2.5 py-1 text-[12px] transition-colors ${
                        active
                          ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                          : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      {item.name} · {item.code}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-2">
              {projects.length > 0 && (
                <div className="flex items-center gap-1.5">
                  <select
                    value={targetProject}
                    onChange={(e) => setTargetProject(e.target.value)}
                    aria-label="选择目标项目"
                    className="h-[30px] max-w-[200px] truncate rounded-[7px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 text-[12px]"
                  >
                    {projects.map((p) => (
                      <option key={p.slug} value={p.slug}>
                        {p.title}
                      </option>
                    ))}
                  </select>
                  <Button
                    variant="secondary"
                    size="sm"
                    isDisabled={!facts.length}
                    onPress={handleSendToProject}
                  >
                    导入到项目
                  </Button>
                </div>
              )}

              <Button
                variant="primary"
                size="sm"
                loading={loading}
                icon={<RefreshCw className="h-3.5 w-3.5" />}
                onPress={handleFetchNow}
              >
                更新数据
              </Button>
            </div>
          </div>
        </div>

        {/* Price Chart */}
        <ChartCard
          title={`${displaySecurityName} · 股价走势`}
          subtitle={`前复权日线 · ${barCurrency}`}
          sourceNote={barProviders.length ? `数据来源：${barProviders.join(', ').toUpperCase()}` : undefined}
          exportSlug={`${selectedSymbol}-price`}
        >
          <MarketPriceCanvas bars={bars} currency={barCurrency} />
        </ChartCard>

        {/* Financial Summary Matrix */}
        <ChartCard
          title={`${displaySecurityName} · 财务摘要`}
          subtitle={pivoted.reportCurrency ? `报表币种：${pivoted.reportCurrency}` : undefined}
          sourceNote={factProviders.length ? `数据来源：${factProviders.join(', ').toUpperCase()}` : undefined}
          headerRight={
            <SegmentedControl
              ariaLabel="财报口径"
              size="sm"
              value={section}
              onChange={(next) => setSection(next)}
              options={[
                { id: 'quarterly', label: '单季' },
                { id: 'annual', label: '年度' },
                { id: 'ttm', label: 'TTM' },
                { id: 'half_year', label: '半年度' },
              ]}
            />
          }
        >
          {pivoted.periods.length > 0 ? (
            <div className="studio-table-region">
              <table className="studio-table">
                <thead>
                  <tr>
                    <th>科目</th>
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
                            <td key={p} data-numeric="true" className="text-[var(--ink-muted)]">
                              {cell?.reason === 'not_reported' ? '未披露' : '—'}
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
            <p className="py-6 text-center text-[13px] text-[var(--ink-tertiary)]">
              本地暂无该标的财务数据，点击右上角「更新数据」即可获取。
            </p>
          )}
        </ChartCard>

        {/* Filings */}
        <div
          className="studio-squircle rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5"
          style={{ boxShadow: 'var(--shadow-card)' }}
        >
          <h3 className="text-[14.5px] font-semibold text-[var(--ink-primary)]">
            定期报告与公告
          </h3>
          {filings.length > 0 ? (
            <div className="mt-3 divide-y divide-[var(--border-hairline)]">
              {filings.map((f) => {
                const rid = String(f.release_id ?? '');
                const sha =
                  cachedReleases[rid] ||
                  (typeof f.library_sha256 === 'string' ? f.library_sha256.slice(0, 8) : '');
                return (
                  <div key={rid} className="flex items-center justify-between gap-4 py-2.5 text-[13px]">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        {Boolean(f.form) && (
                          <span className="rounded-[4px] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--ink-secondary)]">
                            {String(f.form)}
                          </span>
                        )}
                        <span className="truncate font-medium text-[var(--ink-primary)]">
                          {String(f.title ?? rid)}
                        </span>
                      </div>
                      <div className="tabular-nums mt-0.5 text-[11.5px] text-[var(--ink-tertiary)]">
                        {String(f.filing_date ?? '')}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2.5">
                      {typeof f.original_url === 'string' && (
                        <a
                          href={f.original_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[12px] text-[var(--ink-secondary)] hover:text-[var(--accent)]"
                        >
                          <span>查看原文</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                      {sha ? (
                        <span className="inline-flex items-center gap-1 text-[11.5px] text-[var(--positive)]">
                          <FileCheck2 className="h-3.5 w-3.5" />
                          <span>已下载</span>
                        </span>
                      ) : (
                        <Button
                          variant="secondary"
                          size="xs"
                          icon={<CloudDownload className="h-3.5 w-3.5" />}
                          onPress={() => handleCachePdf(rid)}
                        >
                          下载原文
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="mt-2.5 text-[12.5px] text-[var(--ink-tertiary)]">
              点击「更新数据」后将列出最近公告。
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
