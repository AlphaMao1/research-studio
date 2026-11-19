import { useEffect, useMemo, useState } from 'react';
import { Database, ExternalLink, FileText, Plus, Table2 } from 'lucide-react';
import { studioApi } from '../api/client';
import type { ProjectShow, SourceAnchor, SourceContent, TableRowsResponse } from '../api/types';
import { Button, DataTableView, StudioDialog, useStudioToast } from '../components/ui';

interface BaseDossierSurfaceProps {
  projectSlug: string;
  projectData: ProjectShow;
  syncTick: number;
  onInspectSource: (source: SourceContent, anchor?: SourceAnchor | null) => void;
  onProjectMutated: () => void;
}

export function BaseDossierSurface({
  projectSlug,
  projectData,
  syncTick,
  onInspectSource,
  onProjectMutated,
}: BaseDossierSurfaceProps) {
  const { notify } = useStudioToast();
  const baseAssets = projectData.assets.base ?? [];
  const tables = useMemo(() => baseAssets.filter((a) => a.kind === 'table'), [baseAssets]);
  const sources = useMemo(() => baseAssets.filter((a) => a.kind === 'source'), [baseAssets]);

  const [selectedAid, setSelectedAid] = useState(() => tables[0]?.aid || '');
  const [tableData, setTableData] = useState<TableRowsResponse | null>(null);
  const [tableTitles, setTableTitles] = useState<Record<string, string>>({});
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
    if (!selectedAid || !tableIds.includes(selectedAid)) {
      setSelectedAid(tableIds[0] || '');
    }
  }, [tables, selectedAid]);

  useEffect(() => {
    let cancelled = false;
    Promise.all(
      tables.map(async (t) => {
        const tid = t.aid.replace(/^base\/tables\//, '').replace(/\.csv$/, '');
        try {
          const res = await studioApi.queryTable(projectSlug, tid, { limit: 1 }, 'base');
          const clean = (res.metadata?.title || tid).replace(/^.*·\s*/, '');
          return [t.aid, clean] as const;
        } catch {
          return [t.aid, tid] as const;
        }
      }),
    ).then((pairs) => {
      if (!cancelled) setTableTitles(Object.fromEntries(pairs));
    });
    return () => {
      cancelled = true;
    };
  }, [projectSlug, tables, syncTick]);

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
      const labelMap = { annual: '年度财报', quarterly: '单季财报', ttm: 'TTM 财报', bars: '日线行情' };
      const saved = await studioApi.importBaseTable(projectSlug, {
        table_id: importTableId.trim(),
        title: `${importSymbol.trim()} · ${labelMap[importDataset]}`,
        query: queryPayload,
      });
      setImportOpen(false);
      notify('数据表已导入');
      onProjectMutated();
      setSelectedAid(saved.aid);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : '导入失败');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="flex h-full min-h-0">
      {/* Left Inventory */}
      <div className="w-[248px] shrink-0 space-y-5 overflow-y-auto border-r border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4">
        <div className="flex items-center justify-between">
          <span className="text-[11.5px] font-semibold text-[var(--ink-tertiary)]">
            数据表 ({tables.length})
          </span>
          <Button
            variant="ghost"
            size="xs"
            icon={<Plus className="h-3.5 w-3.5" />}
            onPress={() => setImportOpen(true)}
          >
            导入
          </Button>
        </div>

        <div className="space-y-1">
          {tables.map((t) => {
            const fallback = t.aid.replace(/^base\/tables\//, '').replace(/\.csv$/, '');
            const display = tableTitles[t.aid] || fallback;
            const active = selectedAid === t.aid;
            return (
              <button
                key={t.aid}
                type="button"
                onClick={() => setSelectedAid(t.aid)}
                className={`flex w-full min-w-0 items-center gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-[13px] transition-colors ${
                  active
                    ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                    : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <Table2 className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{display}</span>
              </button>
            );
          })}
        </div>

        <div className="space-y-2 pt-2">
          <div className="text-[11.5px] font-semibold text-[var(--ink-tertiary)]">
            参考资料 ({sourcesList.length})
          </div>
          {sourcesList.map((src) => (
            <button
              key={src.source_id}
              type="button"
              onClick={() => onInspectSource(src, src.anchors?.[0] ?? null)}
              className="block w-full rounded-[9px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5 text-left transition-colors hover:border-[var(--border-strong)]"
            >
              <div className="flex min-w-0 items-center gap-1.5 text-[12.5px] font-medium text-[var(--ink-primary)]">
                <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                <span className="truncate">{src.title}</span>
              </div>
              <div className="mt-1 flex items-center justify-between text-[11px] text-[var(--ink-tertiary)]">
                <span>{src.published_at || src.type || '文献'}</span>
                <span>{src.anchors?.length ?? 0} 条摘录</span>
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Right: Clean Data Table + Source Excerpts */}
      <div className="flex-1 space-y-6 overflow-y-auto px-7 py-6">
        {tableData ? (
          <DataTableView
            columns={tableData.columns}
            rows={tableData.rows}
            metadata={tableData.metadata}
            maxHeight={540}
          />
        ) : tables.length === 0 ? (
          <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 text-center">
            <Database className="mx-auto h-6 w-6 text-[var(--ink-muted)]" />
            <p className="mt-2 text-[13.5px] text-[var(--ink-secondary)]">
              暂无数据表，点击左侧「导入」可获取公司财报或历史行情。
            </p>
          </div>
        ) : null}

        {sourcesList.length > 0 && (
          <div className="space-y-3">
            <h3 className="text-[14.5px] font-semibold text-[var(--ink-primary)]">
              资料与关键摘录
            </h3>
            <div className="grid gap-3.5 md:grid-cols-2">
              {sourcesList.map((src) => (
                <div
                  key={src.source_id}
                  className="studio-squircle rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4"
                  style={{ boxShadow: 'var(--shadow-card)' }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h4 className="truncate text-[13.5px] font-semibold text-[var(--ink-primary)]">
                        {src.title}
                      </h4>
                      {src.published_at && (
                        <div className="tabular-nums mt-0.5 text-[11.5px] text-[var(--ink-tertiary)]">
                          {src.published_at}
                        </div>
                      )}
                    </div>
                    {src.url && (
                      <a
                        href={src.url}
                        target="_blank"
                        rel="noreferrer"
                        aria-label="查看原文链接"
                        className="shrink-0 text-[var(--ink-tertiary)] hover:text-[var(--accent)]"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>
                  <div className="mt-2.5 space-y-1.5">
                    {(src.anchors ?? []).slice(0, 3).map((anc) => (
                      <button
                        key={anc.anchor_id}
                        type="button"
                        onClick={() => onInspectSource(src, anc)}
                        className="block w-full cursor-pointer rounded-[7px] bg-[var(--bg-canvas)] px-3 py-2 text-left text-[12px] transition-colors hover:bg-[var(--bg-hover)]"
                      >
                        <span className="font-medium text-[var(--ink-primary)]">
                          {anc.label || '关键摘录'}
                        </span>
                        {anc.quote && (
                          <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-relaxed text-[var(--ink-secondary)]">
                            “{anc.quote}”
                          </p>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <StudioDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="导入公司财报或行情"
        subtitle="支持 A 股、美股与港股证券代码"
      >
        <div className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-medium text-[var(--ink-secondary)]">
                证券代码
              </label>
              <input
                type="text"
                value={importSymbol}
                onChange={(e) => setImportSymbol(e.target.value)}
                placeholder="688008.SH / NVDA / 00700.HK"
                className="mt-1 w-full rounded-[7px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[var(--ink-secondary)]">
                数据类型
              </label>
              <select
                value={importDataset}
                onChange={(e) => setImportDataset(e.target.value as typeof importDataset)}
                className="mt-1 w-full rounded-[7px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[13px]"
              >
                <option value="annual">年度财报</option>
                <option value="quarterly">单季财报</option>
                <option value="ttm">滚动十二个月 (TTM)</option>
                <option value="bars">日线行情（前复权）</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-medium text-[var(--ink-secondary)]">
                起始日期
              </label>
              <input
                type="date"
                value={importStart}
                onChange={(e) => setImportStart(e.target.value)}
                className="mt-1 w-full rounded-[7px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[var(--ink-secondary)]">
                保存表名
              </label>
              <input
                type="text"
                value={importTableId}
                onChange={(e) => setImportTableId(e.target.value)}
                className="mt-1 w-full rounded-[7px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono text-[13px]"
              />
            </div>
          </div>

          {importError && (
            <p className="rounded-[7px] bg-[var(--assumption-soft)] px-3 py-2 text-[12px] text-[var(--negative)]">
              导入失败：{importError}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onPress={() => setImportOpen(false)}>
              取消
            </Button>
            <Button variant="primary" loading={importing} onPress={handleImportFromEngine}>
              确认导入
            </Button>
          </div>
        </div>
      </StudioDialog>
    </div>
  );
}
