import { useEffect, useMemo, useState } from 'react';
import {
  RiAddLine,
  RiDatabase2Line,
  RiExternalLinkLine,
  RiFileTextLine,
  RiTableLine,
} from '@remixicon/react';
import { cx } from '@/utils/cx';
import { studioApi } from '../api/client';
import type { ProjectShow, SourceAnchor, SourceContent, TableRowsResponse } from '../api/types';
import { Button, DataTableView, StudioDialog, useStudioToast } from '../components/ui';
import { useI18n } from '../lib/i18n';

interface BaseDossierSurfaceProps {
  projectSlug: string;
  projectData: ProjectShow;
  syncTick: number;
  externalSelectedAid?: string | null;
  onInspectSource: (source: SourceContent, anchor?: SourceAnchor | null) => void;
  onProjectMutated: () => void;
}

export function BaseDossierSurface({
  projectSlug,
  projectData,
  syncTick,
  externalSelectedAid,
  onInspectSource,
  onProjectMutated,
}: BaseDossierSurfaceProps) {
  const { notify } = useStudioToast();
  const { tr } = useI18n();
  const baseAssets = projectData.assets.base ?? [];
  const tables = useMemo(() => baseAssets.filter((a) => a.kind === 'table'), [baseAssets]);
  const sources = useMemo(() => baseAssets.filter((a) => a.kind === 'source'), [baseAssets]);

  const [selectedAid, setSelectedAid] = useState(() => tables[0]?.aid || '');
  const [tableData, setTableData] = useState<TableRowsResponse | null>(null);
  const [sourcesList, setSourcesList] = useState<SourceContent[]>([]);

  const [importOpen, setImportOpen] = useState(false);
  const [importSymbol, setImportSymbol] = useState('688008.SH');
  const [importDataset, setImportDataset] = useState<'quarterly' | 'annual' | 'ttm' | 'bars'>('annual');
  const [importStart, setImportStart] = useState('2023-01-01');
  const [importTableId, setImportTableId] = useState('financials_annual');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState('');

  useEffect(() => {
    const tableIds = tables.map((t) => t.aid);
    if (externalSelectedAid && tableIds.includes(externalSelectedAid)) {
      setSelectedAid(externalSelectedAid);
      return;
    }
    if (!selectedAid || !tableIds.includes(selectedAid)) {
      setSelectedAid(tableIds[0] || '');
    }
  }, [tables, selectedAid, externalSelectedAid]);

  useEffect(() => {
    if (!selectedAid) {
      setTableData(null);
      return;
    }
    const tid = selectedAid.replace(/^base\/tables\//, '').replace(/\.csv$/, '');
    studioApi
      .queryTable(projectSlug, tid, { limit: 400 }, 'base')
      .then((res) => setTableData(res))
      .catch(() => {});
  }, [projectSlug, selectedAid, syncTick]);

  useEffect(() => {
    Promise.all(
      sources.map((s) => studioApi.getAsset<SourceContent>(projectSlug, s.aid).then((r) => r.content)),
    )
      .then((items) => setSourcesList(items))
      .catch(() => {});
  }, [projectSlug, sources, syncTick]);

  const handleImportFromEngine = async () => {
    setImporting(true);
    setImportError('');
    try {
      const isBars = importDataset === 'bars';
      const queryPayload = isBars
        ? {
            dataset: 'bars',
            instrument_id: importSymbol.trim(),
            start: importStart,
            adjust: 'forward',
          }
        : {
            dataset: 'facts',
            section: importDataset,
            instrument_id: importSymbol.trim(),
            start: importStart,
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
          };
      await studioApi.fetchMarketData(queryPayload);
      const labelMap = {
        annual: tr('年度财报', 'Annual Financials'),
        quarterly: tr('单季财报', 'Quarterly Financials'),
        ttm: tr('TTM 财报', 'TTM Financials'),
        bars: tr('日线行情', 'Daily Prices'),
      };
      const saved = await studioApi.importBaseTable(projectSlug, {
        table_id: importTableId.trim(),
        title: `${importSymbol.trim()} · ${labelMap[importDataset]}`,
        query: queryPayload,
      });
      setImportOpen(false);
      notify(tr('数据表已导入', 'Table imported'));
      onProjectMutated();
      setSelectedAid(saved.aid);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : tr('导入失败', 'Import failed'));
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="studio-scroll h-full overflow-y-auto px-6 pt-5 pb-12">
      <div className="mx-auto max-w-[1140px] space-y-6">
        {/* Horizontal Data Table Switcher + Import Button */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          {tables.length > 0 ? (
            <nav
              aria-label={tr('项目数据表切换', 'Switch base tables')}
              className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-well)] p-1"
            >
              {tables.map((t) => {
                const fallback = t.aid.replace(/^base\/tables\//, '').replace(/\.csv$/, '');
                const display = (t.title || fallback).replace(/^.*·\s*/, '');
                const active = selectedAid === t.aid;
                return (
                  <button
                    key={t.aid}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSelectedAid(t.aid)}
                    className={cx(
                      'inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-caption-1-medium transition-all duration-150',
                      active
                        ? 'bg-[var(--bg-surface)] font-semibold text-text-primary shadow-card ring-1 ring-[var(--border-card)]'
                        : 'text-text-secondary hover:text-text-primary',
                    )}
                  >
                    <RiTableLine
                      className={cx(
                        'size-3.5 shrink-0',
                        active ? 'text-accent-600 dark:text-accent-400' : 'text-foreground-icon-secondary',
                      )}
                    />
                    <span>{display}</span>
                  </button>
                );
              })}
            </nav>
          ) : (
            <span className="text-body-2-medium text-text-secondary">
              {tr('项目基础数据表', 'Base Data Tables')}
            </span>
          )}

          <Button
            variant="secondary"
            size="sm"
            icon={<RiAddLine className="size-3.5" />}
            onPress={() => setImportOpen(true)}
          >
            {tr('导入财报或行情', 'Import Financials / Prices')}
          </Button>
        </div>

        {/* Active Data Table */}
        {tableData ? (
          <DataTableView
            columns={tableData.columns}
            rows={tableData.rows}
            metadata={tableData.metadata}
            maxHeight={520}
          />
        ) : tables.length === 0 ? (
          <div className="studio-card p-10 text-center">
            <RiDatabase2Line className="mx-auto size-7 text-foreground-icon-tertiary" />
            <p className="mt-2.5 text-body-2-regular text-text-secondary">
              {tr(
                '暂无数据表，点击右上角「导入财报或行情」即可获取公司财务与历史价格序列。',
                'No base tables yet. Click "Import Financials / Prices" to pull filings and price history.',
              )}
            </p>
          </div>
        ) : null}

        {/* Reference Sources & Excerpts */}
        {sourcesList.length > 0 && (
          <section className="space-y-3.5">
            <div className="flex items-center justify-between px-1">
              <h3 className="text-headline-semibold text-text-primary">
                {tr(`参考资料与关键摘录 (${sourcesList.length})`, `Primary Sources & Excerpts (${sourcesList.length})`)}
              </h3>
              <span className="text-caption-1-regular text-text-tertiary">
                {tr('点击任意摘录可在右侧打开原文与页码对照', 'Click any excerpt to inspect the original quote and page anchor')}
              </span>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              {sourcesList.map((src) => (
                <div
                  key={src.source_id}
                  className="studio-card flex h-full flex-col justify-between p-5"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <RiFileTextLine className="size-4 shrink-0 text-accent-600 dark:text-accent-400" />
                          <h4 className="line-clamp-2 text-body-2-semibold leading-snug text-text-primary">
                            {src.title}
                          </h4>
                        </div>
                        {src.published_at && (
                          <div className="tabular-nums mt-1 ps-5 text-caption-2-regular text-text-tertiary">
                            {tr(`发布日期：${src.published_at}`, `Published: ${src.published_at}`)}
                          </div>
                        )}
                      </div>
                      {src.url && (
                        <a
                          href={src.url}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={tr('查看原文链接', 'Open source URL')}
                          className="shrink-0 rounded-lg p-1 text-foreground-icon-secondary transition-colors hover:bg-[var(--bg-well)] hover:text-accent-600"
                        >
                          <RiExternalLinkLine className="size-3.5" />
                        </a>
                      )}
                    </div>

                    <div className="mt-3.5 space-y-2">
                      {(src.anchors ?? []).slice(0, 3).map((anc) => (
                        <button
                          key={anc.anchor_id}
                          type="button"
                          onClick={() => onInspectSource(src, anc)}
                          className="studio-well block w-full cursor-pointer px-3.5 py-2.5 text-left transition-colors hover:border-accent-300 hover:bg-[var(--bg-hover)] dark:hover:border-accent-800"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-caption-1-semibold text-text-primary">
                              {anc.label || tr('关键摘录', 'Key Excerpt')}
                            </span>
                            <span className="shrink-0 text-caption-2-medium text-accent-600 dark:text-accent-400">
                              {tr('查看原文 ↗', 'Inspect ↗')}
                            </span>
                          </div>
                          {anc.quote && (
                            <p className="mt-1 line-clamp-2 text-caption-1-regular leading-relaxed text-text-secondary">
                              “{anc.quote}”
                            </p>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      <StudioDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title={tr('导入公司财报或行情', 'Import Financials or Prices')}
        subtitle={tr('支持 A 股、美股与港股证券代码', 'Supports US, China A-share, and HK tickers')}
      >
        <div className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-caption-1-medium text-text-secondary">
                {tr('证券代码', 'Ticker / Symbol')}
              </label>
              <input
                type="text"
                value={importSymbol}
                onChange={(e) => setImportSymbol(e.target.value)}
                placeholder="NVDA / AMZN / 688008.SH / 00700.HK"
                className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 font-mono text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
              />
            </div>
            <div>
              <label className="block text-caption-1-medium text-text-secondary">
                {tr('数据类型', 'Dataset')}
              </label>
              <select
                value={importDataset}
                onChange={(e) => setImportDataset(e.target.value as typeof importDataset)}
                className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-2.5 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
              >
                <option value="annual">{tr('年度财报', 'Annual Financials')}</option>
                <option value="quarterly">{tr('单季财报', 'Quarterly Financials')}</option>
                <option value="ttm">{tr('滚动十二个月 (TTM)', 'Trailing 12M (TTM)')}</option>
                <option value="bars">{tr('日线行情（前复权）', 'Daily Adjusted Prices')}</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-caption-1-medium text-text-secondary">
                {tr('起始日期', 'Start Date')}
              </label>
              <input
                type="date"
                value={importStart}
                onChange={(e) => setImportStart(e.target.value)}
                className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 font-mono text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
              />
            </div>
            <div>
              <label className="block text-caption-1-medium text-text-secondary">
                {tr('保存表名', 'Target Table ID')}
              </label>
              <input
                type="text"
                value={importTableId}
                onChange={(e) => setImportTableId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 font-mono text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
              />
            </div>
          </div>

          {importError && (
            <p className="rounded-xl bg-status-rose-background/60 px-3 py-2 text-caption-1-medium text-status-rose-text">
              {tr('导入失败：', 'Import failed: ')}
              {importError}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onPress={() => setImportOpen(false)}>
              {tr('取消', 'Cancel')}
            </Button>
            <Button variant="primary" loading={importing} onPress={handleImportFromEngine}>
              {tr('确认导入', 'Import')}
            </Button>
          </div>
        </div>
      </StudioDialog>
    </div>
  );
}
