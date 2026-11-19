import { useEffect, useMemo, useState } from 'react';
import { Check, CloudDownload, ExternalLink, FileCheck2, RefreshCw, Search } from 'lucide-react';
import { studioApi } from '../api/client';
import type { InstrumentInfo, ProjectMeta } from '../api/types';
import { formatValue } from '../lib/format';
import { ChartCard } from '../components/charts/ChartCard';
import { MarketPriceCanvas, type PriceBarItem } from '../components/charts/MarketPriceCanvas';

interface MarketDataDeskProps {
  projects: ProjectMeta[];
  onImportedToProject: (slug: string) => void;
}

const QUICK_SYMBOLS = [
  { id: 'CN.SH.688008', label: '澜起科技 · 688008.SH' },
  { id: 'US.NVDA', label: 'NVIDIA · NVDA' },
  { id: 'HK.00700', label: '腾讯控股 · 00700.HK' },
  { id: 'HK.00016', label: '新鸿基地产 · 00016.HK' },
  { id: 'CN.BJ.920123', label: '芭薇股份 · 920123.BJ' },
];

export function MarketDataDesk({ projects, onImportedToProject }: MarketDataDeskProps) {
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
  const [catalogStatus, setCatalogStatus] = useState<Record<string, string>>({});
  const [targetProject, setTargetProject] = useState(projects[0]?.slug || '');
  const [importDone, setImportDone] = useState(false);

  useEffect(() => {
    if (!targetProject && projects[0]?.slug) setTargetProject(projects[0].slug);
  }, [projects, targetProject]);

  useEffect(() => {
    studioApi
      .catalog()
      .then((res) => setCatalogStatus((res.providers as Record<string, string>) ?? {}))
      .catch(() => {});
  }, []);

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
    } finally {
      setLoading(false);
    }
  };

  const handleCachePdf = async (releaseId: string) => {
    const res = await studioApi.cacheFiling(selectedSymbol, releaseId);
    setCachedReleases((prev) => ({ ...prev, [releaseId]: res.library_sha256.slice(0, 10) }));
  };

  const handleSendToProject = async () => {
    if (!targetProject) return;
    const cleanCode = selectedSymbol.replace(/\./g, '_').toLowerCase();
    await studioApi.importBaseTable(targetProject, {
      table_id: `${cleanCode}_${section}`,
      title: `${selectedSymbol} · ${section.toUpperCase()} 标准财务底表`,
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
    setImportDone(true);
    window.setTimeout(() => setImportDone(false), 1600);
    onImportedToProject(targetProject);
  };

  // Pivot facts by period_end x metric_id for clean financial statement matrix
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
      revenue: '营业总收入 / Revenue',
      operating_income: '营业利润 / Operating Income',
      net_profit: '归母净利润 / Net Income',
      operating_cashflow: '经营活动现金流净额 / OCF',
      rd_expense: '研发费用 / R&D',
      total_assets: '总资产 (期末余额)',
      monetary_funds: '货币资金 (期末余额)',
      cash_and_equivalents: '现金及等价物 (期末余额)',
    };
    return { periods, byMetric, metricLabels, reportCurrency };
  }, [facts]);

  return (
    <div className="h-full overflow-y-auto px-8 py-6">
      <div className="mx-auto max-w-[1180px] space-y-6">
        {/* Search & Quick Multi-Market Ticker Bar */}
        <div
          className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5"
          style={{ boxShadow: 'var(--shadow-card)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-[16px] font-semibold tracking-tight text-[var(--ink-primary)]">
                多市场纯免费数据台 · A股 / 美股 / 港股按需拉取
              </h2>
              <p className="mt-0.5 text-[12.5px] text-[var(--ink-secondary)]">
                零后台常驻爬虫 · 内存 DuckDB 读不可变 Parquet 分片 · 交易币种与报表币种严格分离
              </p>
            </div>

            <div className="flex items-center gap-2">
              {projects.length > 0 && (
                <div className="flex items-center gap-1.5">
                  <select
                    value={targetProject}
                    onChange={(e) => setTargetProject(e.target.value)}
                    aria-label="选择导入目标项目"
                    className="rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[12px]"
                  >
                    {projects.map((p) => (
                      <option key={p.slug} value={p.slug}>
                        导入至：{p.title}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!facts.length}
                    onClick={handleSendToProject}
                    className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[12px] font-medium hover:bg-[var(--bg-hover)] disabled:opacity-40"
                  >
                    {importDone ? <Check className="h-3.5 w-3.5 text-[var(--positive)]" /> : null}
                    <span>{importDone ? '已导入底表' : '送入项目底稿'}</span>
                  </button>
                </div>
              )}

              <button
                type="button"
                disabled={loading}
                onClick={handleFetchNow}
                className="inline-flex items-center gap-1.5 rounded-[6px] bg-[var(--accent)] px-3.5 py-1.5 text-[12.5px] font-medium text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] disabled:opacity-55"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>{loading ? '正在按需拉取…' : '联网增量同步该标的'}</span>
              </button>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <div className="relative w-[300px]">
              <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-[var(--ink-muted)]" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="搜索代码 / 拼音 / 美股 Ticker…"
                className="w-full rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] py-1.5 pr-3 pl-8 text-[13px] focus:border-[var(--accent)] focus:outline-none"
              />
              {hits.length > 0 && (
                <div
                  className="absolute top-full left-0 z-20 mt-1 w-full rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-surface)] py-1"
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
                        {h.instrument_id} · {h.trading_currency}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {QUICK_SYMBOLS.map((item) => {
                const active = selectedSymbol === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedSymbol(item.id)}
                    className={`rounded-[6px] px-2.5 py-1 text-[12px] transition-colors ${
                      active
                        ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                        : 'bg-[var(--bg-canvas)] text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-4 border-t border-[var(--border-hairline)] pt-2.5 text-[11px] text-[var(--ink-tertiary)]">
            <span>免费源状态：</span>
            {(['ftshare', 'baostock', 'edgar', 'tiingo', 'finnhub', 'fred'] as const).map((p) => {
              const st = catalogStatus[p] || 'public_no_key';
              const ready = st === 'configured' || st === 'public_no_key';
              return (
                <span key={p} className="inline-flex items-center gap-1.5 font-mono">
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: ready ? 'var(--positive)' : 'var(--assumption)' }}
                  />
                  <span>
                    {p}: {ready ? '就绪' : '免Key备胎生效'}
                  </span>
                </span>
              );
            })}
          </div>
        </div>

        {/* Price Canvas */}
        <ChartCard
          title={`${selectedSymbol} · 行情序列`}
          subtitle={
            barProviders.length
              ? `交易币种 ${barCurrency} · 实际命中源：${barProviders.join(', ')}`
              : '本地尚未缓存该标的行情，点击右上角「联网增量同步该标的」按需拉取'
          }
          exportSlug={`${selectedSymbol}-price`}
        >
          <MarketPriceCanvas bars={bars} currency={barCurrency} />
        </ChartCard>

        {/* Standardized Financial Matrix */}
        <ChartCard
          title={`${selectedSymbol} · 标准化财务主干与单季/TTM 推导`}
          subtitle={
            pivoted.reportCurrency
              ? `报表币种 ${pivoted.reportCurrency} · 命中源：${factProviders.join(', ') || '本地缓存'}`
              : '按需拉取后自动计算累计转单季 (Q_flow)、港股半年报 (H2) 与连续滚动 TTM'
          }
          headerRight={
            <div role="group" aria-label="财报期间截面" className="inline-flex items-center gap-1">
              {(
                [
                  { id: 'quarterly', label: '单季' },
                  { id: 'annual', label: '年度' },
                  { id: 'ttm', label: 'TTM' },
                  { id: 'half_year', label: '半年度' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSection(tab.id)}
                  className={`rounded-[5px] px-2.5 py-1 text-[11.5px] font-medium ${
                    section === tab.id
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'text-[var(--ink-tertiary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          }
        >
          {pivoted.periods.length > 0 ? (
            <div className="studio-table-region">
              <table className="studio-table">
                <thead>
                  <tr>
                    <th>核心财务科目</th>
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
                              {cell?.reason === 'not_reported'
                                ? '未披露季报'
                                : cell?.reason === 'period_gap'
                                  ? '缺前置期'
                                  : '—'}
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
              当前截面暂无本地缓存记录，点击上方「联网增量同步该标的」即可免费拉取。
            </p>
          )}
        </ChartCard>

        {/* Official Filings List & SHA-256 Library Cacher */}
        <div
          className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5"
          style={{ boxShadow: 'var(--shadow-card)' }}
        >
          <h3 className="text-[14px] font-semibold text-[var(--ink-primary)]">
            官方原始披露直连（巨潮 / SEC EDGAR / 港交所披露易）
          </h3>
          {filings.length > 0 ? (
            <div className="mt-3 divide-y divide-[var(--border-hairline)]">
              {filings.map((f) => {
                const rid = String(f.release_id ?? '');
                const sha = cachedReleases[rid] || (typeof f.library_sha256 === 'string' ? f.library_sha256.slice(0, 10) : '');
                return (
                  <div key={rid} className="flex items-center justify-between gap-4 py-2.5 text-[13px]">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--ink-secondary)]">
                          {String(f.form ?? '')}
                        </span>
                        <span className="truncate font-medium text-[var(--ink-primary)]">
                          {String(f.title ?? rid)}
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-[var(--ink-tertiary)]">
                        {String(f.filing_date ?? '')} · {rid}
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
                          <span>原链接</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                      {sha ? (
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[var(--positive)]">
                          <FileCheck2 className="h-3.5 w-3.5" />
                          <span>已归档 {sha}</span>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleCachePdf(rid)}
                          className="inline-flex items-center gap-1 rounded-[5px] border border-[var(--border-strong)] px-2 py-1 text-[11.5px] text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]"
                        >
                          <CloudDownload className="h-3.5 w-3.5" />
                          <span>按需归档原件</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="mt-3 text-[12.5px] text-[var(--ink-tertiary)]">
              同步标的时自动拉取最近官方公告索引；仅对你需要精读的报告按需下载至 <code className="font-mono">D:\Research_Cache\library</code>。
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
