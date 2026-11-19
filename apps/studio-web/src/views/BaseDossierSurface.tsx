import { useEffect, useMemo, useState } from 'react';
import { Database, ExternalLink, FileText, Plus, ShieldCheck, Table2 } from 'lucide-react';
import { studioApi } from '../api/client';
import type { ProjectShow, SourceAnchor, SourceContent, TableRowsResponse } from '../api/types';
import { measureBadgeLabel, scaleSuffix } from '../lib/format';
import { DataTableView } from '../components/ui/DataTableView';
import { StudioDialog } from '../components/ui/StudioDialog';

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
  const baseAssets = projectData.assets.base ?? [];
  const tables = useMemo(() => baseAssets.filter((a) => a.kind === 'table'), [baseAssets]);
  const sources = useMemo(() => baseAssets.filter((a) => a.kind === 'source'), [baseAssets]);

  const [selectedAid, setSelectedAid] = useState('');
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
    if (!selectedAid || !tableIds.includes(selectedAid)) {
      setSelectedAid(tableIds[0] || '');
    }
  }, [tables, selectedAid]);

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
      // Fetch into local cache first if missing, then import cleanly into base/tables/
      await studioApi.fetchMarketData(queryPayload);
      const saved = await studioApi.importBaseTable(projectSlug, {
        table_id: importTableId.trim(),
        title: `${importSymbol.trim()} · ${importDataset} 清洁底表`,
        query: queryPayload,
      });
      setImportOpen(false);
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
      {/* Left: Grounded Base Inventory */}
      <div className="w-[260px] shrink-0 space-y-5 overflow-y-auto border-r border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4">
        <div className="flex items-center justify-between">
          <span className="text-[11.5px] font-semibold tracking-wide text-[var(--ink-tertiary)]">
            清洁数据底表 ({tables.length})
          </span>
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex items-center gap-1 rounded-[5px] px-1.5 py-0.5 text-[11.5px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>拉取入底表</span>
          </button>
        </div>

        <div className="space-y-1">
          {tables.map((t) => {
            const name = t.aid.replace(/^base\/tables\//, '').replace(/\.csv$/, '');
            const active = selectedAid === t.aid;
            return (
              <button
                key={t.aid}
                type="button"
                onClick={() => setSelectedAid(t.aid)}
                className={`flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[13px] transition-colors ${
                  active
                    ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                    : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <Table2 className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{name}</span>
              </button>
            );
          })}
        </div>

        <div className="space-y-2 pt-2">
          <div className="text-[11.5px] font-semibold tracking-wide text-[var(--ink-tertiary)]">
            原始文献与出处索引 ({sourcesList.length})
          </div>
          {sourcesList.map((src) => (
            <button
              key={src.source_id}
              type="button"
              onClick={() => onInspectSource(src, src.anchors?.[0] ?? null)}
              className="block w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5 text-left transition-colors hover:border-[var(--border-strong)]"
            >
              <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--ink-primary)]">
                <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                <span className="truncate">{src.title}</span>
              </div>
              <div className="mt-1 flex items-center justify-between text-[11px] text-[var(--ink-tertiary)]">
                <span className="font-mono">{src.source_id}</span>
                <span>{src.anchors?.length ?? 0} 处锚点</span>
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Right: Table Schema Contract + Data Rows + Source Registry */}
      <div className="flex-1 space-y-6 overflow-y-auto px-7 py-6">
        {tableData ? (
          <>
            {/* Schema & Accounting Basis Contract Card */}
            <div
              className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4"
              style={{ boxShadow: 'var(--shadow-card)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--ink-primary)]">
                  <ShieldCheck className="h-4 w-4 text-[var(--positive)]" />
                  <span>底表口径与量纲契约 · {tableData.metadata?.title || tableData.aid}</span>
                </div>
                {tableData.metadata?.row_dimensions &&
                  Object.keys(tableData.metadata.row_dimensions).length > 0 && (
                    <span className="rounded-[5px] bg-[var(--assumption-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--assumption)]">
                      启用行级动态口径映射 (Row-level Basis)
                    </span>
                  )}
              </div>

              <div className="mt-3 flex flex-wrap gap-2">
                {(tableData.metadata?.columns ?? []).map((col) => {
                  const unitText = scaleSuffix(col.scale, col.currency, col.unit);
                  const mKind = measureBadgeLabel(col.measure_kind);
                  return (
                    <div
                      key={col.col_id}
                      className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[11.5px]"
                    >
                      <span className="font-medium text-[var(--ink-primary)]">
                        {col.label || col.col_id}
                      </span>
                      <span className="ml-1.5 font-mono text-[10.5px] text-[var(--ink-muted)]">
                        ({col.col_id})
                      </span>
                      {(mKind || unitText) && (
                        <div className="mt-0.5 text-[11px] text-[var(--ink-tertiary)]">
                          {[mKind, unitText].filter(Boolean).join(' · ')}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <DataTableView
              columns={tableData.columns}
              rows={tableData.rows}
              metadata={tableData.metadata}
              maxHeight={520}
            />
          </>
        ) : (
          <div className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 text-center">
            <Database className="mx-auto h-6 w-6 text-[var(--ink-muted)]" />
            <p className="mt-2 text-[13.5px] text-[var(--ink-secondary)]">
              暂无清洁底表，点击左侧「拉取入底表」可直接从免费多市场底座导入标准财报或行情。
            </p>
          </div>
        )}

        {sourcesList.length > 0 && (
          <div className="space-y-3">
            <h3 className="text-[14px] font-semibold text-[var(--ink-primary)]">
              项目原始出处与锚点台账
            </h3>
            <div className="grid gap-3 md:grid-cols-2">
              {sourcesList.map((src) => (
                <div
                  key={src.source_id}
                  className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4"
                  style={{ boxShadow: 'var(--shadow-card)' }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-mono text-[11px] text-[var(--accent)]">{src.source_id}</div>
                      <h4 className="mt-0.5 text-[13.5px] font-semibold text-[var(--ink-primary)]">
                        {src.title}
                      </h4>
                    </div>
                    {src.url && (
                      <a
                        href={src.url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[var(--ink-tertiary)] hover:text-[var(--accent)]"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>
                  <div className="mt-2 space-y-1.5">
                    {(src.anchors ?? []).slice(0, 3).map((anc) => (
                      <button
                        key={anc.anchor_id}
                        type="button"
                        onClick={() => onInspectSource(src, anc)}
                        className="block w-full rounded-[6px] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-left text-[12px] hover:bg-[var(--bg-hover)]"
                      >
                        <span className="font-medium text-[var(--ink-primary)]">
                          #{anc.anchor_id} · {anc.label || '原文摘录'}
                        </span>
                        {anc.quote && (
                          <p className="mt-0.5 line-clamp-2 text-[11.5px] text-[var(--ink-secondary)]">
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
        title="从免费多市场数据底座导入清洁底表"
        subtitle="支持 A 股（含北交所切码）、美股（SEC EDGAR XBRL）、港股行情与标准财报，自动锁定 data_version"
      >
        <div className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-medium text-[var(--ink-secondary)]">
                证券代码 / Ticker
              </label>
              <input
                type="text"
                value={importSymbol}
                onChange={(e) => setImportSymbol(e.target.value)}
                placeholder="688008.SH / NVDA / 00700.HK"
                className="mt-1 w-full rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[var(--ink-secondary)]">
                数据集口径
              </label>
              <select
                value={importDataset}
                onChange={(e) => setImportDataset(e.target.value as typeof importDataset)}
                className="mt-1 w-full rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[13px]"
              >
                <option value="annual">年度标准财报 (annual)</option>
                <option value="quarterly">单季差分财报 (quarterly)</option>
                <option value="ttm">滚动十二个月 (ttm)</option>
                <option value="bars">前复权日线行情 (bars)</option>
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
                className="mt-1 w-full rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[var(--ink-secondary)]">
                目标底表 ID (base/tables/)
              </label>
              <input
                type="text"
                value={importTableId}
                onChange={(e) => setImportTableId(e.target.value)}
                className="mt-1 w-full rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono text-[13px]"
              />
            </div>
          </div>

          {importError && (
            <p className="rounded-[6px] bg-[var(--assumption-soft)] px-3 py-2 text-[12px] text-[var(--negative)]">
              错误：{importError}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setImportOpen(false)}
              className="rounded-[6px] px-3 py-1.5 text-[13px] text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)]"
            >
              取消
            </button>
            <button
              type="button"
              disabled={importing}
              onClick={handleImportFromEngine}
              className="rounded-[6px] bg-[var(--accent)] px-4 py-1.5 text-[13px] font-medium text-[var(--accent-contrast)] disabled:opacity-50"
            >
              {importing ? '正在拉取并写入底表…' : '拉取并导入'}
            </button>
          </div>
        </div>
      </StudioDialog>
    </div>
  );
}
