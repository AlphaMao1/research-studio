import { useEffect, useMemo, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { BarChart3, BookOpen, Check, Edit3, Eye, FilePlus2, Table2, AlertTriangle } from 'lucide-react';
import { ApiConflictError, studioApi } from '../api/client';
import type {
  AssetSummary,
  ChartSpec,
  ProjectShow,
  ResolveMarkdownResult,
  SourceAnchor,
  SourceContent,
  TableRowsResponse,
} from '../api/types';
import { DataTableView } from '../components/ui/DataTableView';
import { StudioDialog } from '../components/ui/StudioDialog';
import { ResolvedEmbedRenderer, StandaloneChartView } from './ResolvedEmbedRenderer';

interface ResearchSurfaceProps {
  projectSlug: string;
  projectData: ProjectShow;
  syncTick: number;
  onOpenCitation: (source: SourceContent, anchor?: SourceAnchor | null) => void;
  onProjectMutated: () => void;
}

const DIRECTIVE_LINE_RE = /^ {0,3}::(table|chart|model-view)\{(.*)\}[ \t]*$/;
const CITATION_SPLIT_RE = /(\[@source:[^\s#\]]+#[^\s\]]+\])/g;
const CITATION_MATCH_RE = /^\[@source:([^\s#\]]+)#([^\s\]]+)\]$/;

export function ResearchSurface({
  projectSlug,
  projectData,
  syncTick,
  onOpenCitation,
  onProjectMutated,
}: ResearchSurfaceProps) {
  const researchAssets = projectData.assets.research ?? [];
  const docs = useMemo(() => researchAssets.filter((a) => a.kind === 'document'), [researchAssets]);
  const tables = useMemo(() => researchAssets.filter((a) => a.kind === 'table'), [researchAssets]);
  const charts = useMemo(() => researchAssets.filter((a) => a.kind === 'chart'), [researchAssets]);

  const [selectedAid, setSelectedAid] = useState<string>('');
  const [editing, setEditing] = useState(false);
  const [docContent, setDocContent] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [docEtag, setDocEtag] = useState<string | null>(null);
  const [resolved, setResolved] = useState<ResolveMarkdownResult | null>(null);
  const [tableView, setTableView] = useState<TableRowsResponse | null>(null);
  const [chartView, setChartView] = useState<{ spec: ChartSpec; table?: TableRowsResponse } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveDone, setSaveDone] = useState(false);
  const [conflictInfo, setConflictInfo] = useState<{ diskText: string; diskEtag: string | null } | null>(null);
  const [newDocOpen, setNewDocOpen] = useState(false);
  const [newDocSlug, setNewDocSlug] = useState('');
  const [newDocTitle, setNewDocTitle] = useState('');

  useEffect(() => {
    const allAids = researchAssets.map((a) => a.aid);
    if (!selectedAid || !allAids.includes(selectedAid)) {
      const firstDoc = docs[0]?.aid || tables[0]?.aid || charts[0]?.aid || '';
      setSelectedAid(firstDoc);
      setEditing(false);
    }
  }, [projectSlug, researchAssets, docs, tables, charts, selectedAid]);

  const selectedKind = useMemo(
    () => researchAssets.find((a: AssetSummary) => a.aid === selectedAid)?.kind ?? null,
    [researchAssets, selectedAid],
  );

  // Load selected research asset (and live re-fetch on external SSE change if not dirty)
  useEffect(() => {
    if (!selectedAid || !selectedKind) return;
    let cancelled = false;

    const load = async () => {
      if (selectedKind === 'document') {
        const asset = await studioApi.getAsset<string>(projectSlug, selectedAid);
        if (cancelled) return;
        const slug = selectedAid.replace(/^research\//, '').replace(/\.md$/, '');
        const res = await studioApi.resolveViews(projectSlug, { doc_slug: slug });
        if (cancelled) return;
        setDocContent(asset.content);
        setDocEtag(asset.etag);
        setResolved(res);
        setDraftContent((prev) => (editing && prev !== docContent ? prev : asset.content));
      } else if (selectedKind === 'table') {
        const tid = selectedAid.replace(/^research\/tables\//, '').replace(/\.csv$/, '');
        const tbl = await studioApi.queryTable(projectSlug, tid, { limit: 300 }, 'research');
        if (!cancelled) setTableView(tbl);
      } else if (selectedKind === 'chart') {
        const chartAsset = await studioApi.getAsset<ChartSpec>(projectSlug, selectedAid);
        let tbl: TableRowsResponse | undefined;
        if (chartAsset.content.table_ref) {
          tbl = await studioApi.queryTable(projectSlug, chartAsset.content.table_ref, { limit: 300 }).catch(
            () => undefined,
          );
        }
        if (!cancelled) setChartView({ spec: chartAsset.content, table: tbl });
      }
    };

    load().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [projectSlug, selectedAid, selectedKind, syncTick]);

  // Live preview resolve while editing markdown
  useEffect(() => {
    if (!editing || selectedKind !== 'document') return;
    const timer = window.setTimeout(() => {
      studioApi
        .resolveViews(projectSlug, { markdown: draftContent })
        .then((res) => setResolved(res))
        .catch(() => {});
    }, 260);
    return () => window.clearTimeout(timer);
  }, [editing, draftContent, projectSlug, selectedKind]);

  const handleSaveDoc = async (forceEtag?: string | null) => {
    if (!selectedAid) return;
    setSaving(true);
    try {
      const saved = await studioApi.putAsset<string>(
        projectSlug,
        selectedAid,
        draftContent,
        forceEtag !== undefined ? forceEtag : docEtag,
      );
      setDocContent(saved.content);
      setDocEtag(saved.etag);
      setConflictInfo(null);
      setSaveDone(true);
      window.setTimeout(() => setSaveDone(false), 1600);
      onProjectMutated();
    } catch (err) {
      if (err instanceof ApiConflictError) {
        setConflictInfo({
          diskText: typeof err.latest?.content === 'string' ? err.latest.content : '',
          diskEtag: err.etag,
        });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleCreateDoc = async () => {
    const clean = newDocSlug.trim().replace(/\.md$/, '');
    if (!clean) return;
    const aid = `research/${clean}.md`;
    const initial = `# ${newDocTitle.trim() || clean}\n\n> **核心倾向（Working Thesis）**：在此直接写下你当前的初步判断、依赖的合理工作假设，以及下一步最值得核实的胜负手。\n\n`;
    await studioApi.putAsset(projectSlug, aid, initial);
    setNewDocOpen(false);
    setNewDocSlug('');
    setNewDocTitle('');
    onProjectMutated();
    setSelectedAid(aid);
    setDraftContent(initial);
    setEditing(true);
  };

  const citationMap = useMemo(() => {
    const map = new Map<string, { source?: SourceContent; anchor?: SourceAnchor }>();
    for (const c of resolved?.citations ?? []) {
      map.set(`${c.source_id}#${c.anchor_id}`, {
        source: c.source?.content,
        anchor: c.anchor,
      });
    }
    return map;
  }, [resolved]);

  const viewByLine = useMemo(() => {
    const map = new Map<number, (typeof resolved extends null ? never : NonNullable<typeof resolved>['views'][number])>();
    for (const v of resolved?.views ?? []) {
      map.set(v.line, v);
    }
    return map;
  }, [resolved]);

  const activeMarkdown = editing ? draftContent : docContent;

  const segments = useMemo(() => {
    const lines = activeMarkdown.split(/\r?\n/);
    const blocks: Array<{ type: 'md'; text: string; key: string } | { type: 'embed'; line: number; key: string }> = [];
    let buffer: string[] = [];
    let inFence = false;

    lines.forEach((lineText, idx) => {
      const lineNum = idx + 1;
      if (/^ {0,3}(`{3,}|~{3,})/.test(lineText)) {
        inFence = !inFence;
      }
      if (!inFence && DIRECTIVE_LINE_RE.test(lineText)) {
        if (buffer.length) {
          blocks.push({ type: 'md', text: buffer.join('\n'), key: `md-${lineNum}` });
          buffer = [];
        }
        blocks.push({ type: 'embed', line: lineNum, key: `embed-${lineNum}` });
      } else {
        buffer.push(lineText);
      }
    });
    if (buffer.length) {
      blocks.push({ type: 'md', text: buffer.join('\n'), key: 'md-tail' });
    }
    return blocks;
  }, [activeMarkdown]);

  const stance = projectData.project.stance;
  const stanceObj = typeof stance === 'object' && stance !== null ? stance : null;

  return (
    <div className="flex h-full min-h-0">
      {/* Left Asset Index inside Independent Research Section */}
      <nav
        aria-label="研究资产目录"
        className="w-[228px] shrink-0 space-y-5 overflow-y-auto border-r border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4"
      >
        <div className="flex items-center justify-between">
          <span className="text-[11.5px] font-semibold tracking-wide text-[var(--ink-tertiary)]">
            研究文稿 ({docs.length})
          </span>
          <button
            type="button"
            onClick={() => setNewDocOpen(true)}
            title="新建 Markdown 研究笔记"
            className="inline-flex items-center gap-1 rounded-[5px] px-1.5 py-0.5 text-[11.5px] text-[var(--accent)] hover:bg-[var(--accent-soft)]"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            <span>新建</span>
          </button>
        </div>

        <div className="space-y-1">
          {docs.map((d) => {
            const name = d.aid.replace(/^research\//, '').replace(/\.md$/, '');
            const active = selectedAid === d.aid;
            return (
              <button
                key={d.aid}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  setSelectedAid(d.aid);
                  setEditing(false);
                }}
                className={`flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[13px] transition-colors ${
                  active
                    ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                    : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <BookOpen className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{name}</span>
              </button>
            );
          })}
        </div>

        {tables.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11.5px] font-semibold tracking-wide text-[var(--ink-tertiary)]">
              独立研究表 ({tables.length})
            </div>
            {tables.map((t) => {
              const name = t.aid.replace(/^research\/tables\//, '').replace(/\.csv$/, '');
              const active = selectedAid === t.aid;
              return (
                <button
                  key={t.aid}
                  type="button"
                  onClick={() => {
                    setSelectedAid(t.aid);
                    setEditing(false);
                  }}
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
        )}

        {charts.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11.5px] font-semibold tracking-wide text-[var(--ink-tertiary)]">
              独立研究图表 ({charts.length})
            </div>
            {charts.map((c) => {
              const name = c.aid.replace(/^research\/charts\//, '').replace(/\.json$/, '');
              const active = selectedAid === c.aid;
              return (
                <button
                  key={c.aid}
                  type="button"
                  onClick={() => {
                    setSelectedAid(c.aid);
                    setEditing(false);
                  }}
                  className={`flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[13px] transition-colors ${
                    active
                      ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                      : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <BarChart3 className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{name}</span>
                </button>
              );
            })}
          </div>
        )}
      </nav>

      {/* Main Content Stage */}
      <div className="flex-1 overflow-y-auto px-8 py-6">
        {/* Top Thesis Stance Banner (Editorial Signature Detail) */}
        {(stanceObj || typeof stance === 'string') && selectedKind === 'document' && (
          <div
            className="mb-6 max-w-[840px] rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-4"
            style={{ boxShadow: 'var(--shadow-card)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="h-2 w-2 rounded-full bg-[var(--accent)]" />
                <span className="text-[12px] font-semibold text-[var(--accent)]">
                  当前研究倾向 · {stanceObj?.direction || '研究判断'}
                </span>
                {stanceObj?.conviction && (
                  <span className="text-[12px] text-[var(--ink-tertiary)]">
                    把握度：{String(stanceObj.conviction)}
                  </span>
                )}
              </div>
              {stanceObj?.updated_at && (
                <span className="font-mono text-[11px] text-[var(--ink-muted)]">
                  更新于 {String(stanceObj.updated_at)}
                </span>
              )}
            </div>
            <p className="mt-1.5 text-[13.5px] font-medium leading-relaxed text-[var(--ink-primary)]">
              {typeof stance === 'string' ? stance : String(stanceObj?.thesis || '')}
            </p>
            {stanceObj?.falsifier && (
              <p className="mt-1 text-[12px] text-[var(--ink-secondary)]">
                <span className="font-medium text-[var(--assumption)]">关键证伪信号：</span>
                {String(stanceObj.falsifier)}
              </p>
            )}
          </div>
        )}

        {selectedKind === 'document' && (
          <div className="max-w-[1260px]">
            <div className="mb-4 flex items-center justify-between border-b border-[var(--border-hairline)] pb-3 max-w-[840px]">
              <div className="flex items-center gap-2 font-mono text-[11.5px] text-[var(--ink-tertiary)]">
                <span>{selectedAid}</span>
                {docEtag && <span>· ETag {docEtag.slice(0, 8)}</span>}
              </div>
              <div className="flex items-center gap-2">
                {editing && (
                  <button
                    type="button"
                    disabled={saving || draftContent === docContent}
                    onClick={() => handleSaveDoc()}
                    className="inline-flex items-center gap-1.5 rounded-[6px] bg-[var(--accent)] px-3 py-1 text-[12px] font-medium text-[var(--accent-contrast)] disabled:opacity-45"
                  >
                    {saveDone ? <Check className="h-3.5 w-3.5" /> : null}
                    <span>{saving ? '保存中…' : saveDone ? '已保存' : '保存修改'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (!editing) setDraftContent(docContent);
                    setEditing(!editing);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-[12px] text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]"
                >
                  {editing ? (
                    <>
                      <Eye className="h-3.5 w-3.5" />
                      <span>纯阅读视图</span>
                    </>
                  ) : (
                    <>
                      <Edit3 className="h-3.5 w-3.5" />
                      <span>双栏编辑</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {conflictInfo && (
              <div className="mb-4 flex items-center justify-between gap-4 rounded-[8px] border border-[var(--assumption)] bg-[var(--assumption-soft)] px-4 py-3 text-[12.5px]">
                <div className="flex items-center gap-2 text-[var(--ink-primary)]">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--assumption)]" />
                  <span>外部 Agent 刚刚更新了磁盘上的该文稿（乐观锁拦截了静默覆盖）。</span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDocContent(conflictInfo.diskText);
                      setDraftContent(conflictInfo.diskText);
                      setDocEtag(conflictInfo.diskEtag);
                      setConflictInfo(null);
                    }}
                    className="rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[12px] font-medium"
                  >
                    采用外部新版
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSaveDoc(conflictInfo.diskEtag)}
                    className="rounded-[6px] bg-[var(--accent)] px-2.5 py-1 text-[12px] font-medium text-[var(--accent-contrast)]"
                  >
                    保留我的草稿并覆盖
                  </button>
                </div>
              </div>
            )}

            <div className={editing ? 'grid grid-cols-1 gap-6 xl:grid-cols-2' : 'max-w-[840px]'}>
              {editing && (
                <div>
                  <textarea
                    value={draftContent}
                    onChange={(e) => setDraftContent(e.target.value)}
                    spellCheck={false}
                    aria-label="Markdown 研究正文编辑器"
                    className="h-[680px] w-full resize-y rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 font-mono text-[13px] leading-relaxed text-[var(--ink-primary)] focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>
              )}

              <article className="studio-prose max-w-none">
                {segments.map((seg) => {
                  if (seg.type === 'embed') {
                    const item = viewByLine.get(seg.line);
                    return item ? <ResolvedEmbedRenderer key={seg.key} item={item} /> : null;
                  }
                  const renderWithCitations = (children: ReactNode) => {
                    const transformed = Array.isArray(children) ? children : [children];
                    return transformed.map((child, idx) => {
                      if (typeof child !== 'string') return child;
                      return child.split(CITATION_SPLIT_RE).map((part, pIdx) => {
                        const m = CITATION_MATCH_RE.exec(part);
                        if (!m) return part;
                        const [, sid, aid] = m;
                        const hit = citationMap.get(`${sid}#${aid}`);
                        return (
                          <button
                            key={`${idx}-${pIdx}`}
                            type="button"
                            onClick={() => {
                              if (hit?.source) onOpenCitation(hit.source, hit.anchor ?? null);
                            }}
                            className="mx-0.5 inline-flex items-center gap-1 rounded-[4px] border border-[var(--accent)]/25 bg-[var(--accent-soft)] px-1.5 py-0 text-[11.5px] font-medium text-[var(--accent)] align-baseline hover:border-[var(--accent)]"
                          >
                            <span>出处 · {hit?.anchor?.label || `${sid}#${aid}`}</span>
                          </button>
                        );
                      });
                    });
                  };

                  return (
                    <ReactMarkdown
                      key={seg.key}
                      remarkPlugins={[remarkGfm]}
                      components={{
                        p: ({ children }) => <p>{renderWithCitations(children)}</p>,
                        li: ({ children }) => <li>{renderWithCitations(children)}</li>,
                        td: ({ children }) => <td>{renderWithCitations(children)}</td>,
                      }}
                    >
                      {seg.text}
                    </ReactMarkdown>
                  );
                })}
              </article>
            </div>
          </div>
        )}

        {selectedKind === 'table' && tableView && (
          <div className="max-w-[1080px]">
            <DataTableView
              columns={tableView.columns}
              rows={tableView.rows}
              metadata={tableView.metadata}
              maxHeight={620}
            />
          </div>
        )}

        {selectedKind === 'chart' && chartView && (
          <div className="max-w-[920px]">
            <StandaloneChartView spec={chartView.spec} table={chartView.table} />
          </div>
        )}
      </div>

      <StudioDialog
        open={newDocOpen}
        onClose={() => setNewDocOpen(false)}
        title="新建独立研究文稿"
        subtitle="以原生 Markdown 保存于 research/ 目录，支持随时插入表格、图表、模型快照与出处锚点"
      >
        <div className="space-y-4">
          <div>
            <label className="block text-[12.5px] font-medium text-[var(--ink-secondary)]">
              文件标识 (英文/拼音 slug)
            </label>
            <input
              type="text"
              value={newDocSlug}
              onChange={(e) => setNewDocSlug(e.target.value)}
              placeholder="例如：channel_check_2026q4"
              className="mt-1 w-full rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-[13.5px]"
            />
          </div>
          <div>
            <label className="block text-[12.5px] font-medium text-[var(--ink-secondary)]">
              标题
            </label>
            <input
              type="text"
              value={newDocTitle}
              onChange={(e) => setNewDocTitle(e.target.value)}
              placeholder="例如：四季度渠道库存与下游排产交叉核验"
              className="mt-1 w-full rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-[13.5px]"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setNewDocOpen(false)}
              className="rounded-[6px] px-3 py-1.5 text-[13px] text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)]"
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleCreateDoc}
              className="rounded-[6px] bg-[var(--accent)] px-4 py-1.5 text-[13px] font-medium text-[var(--accent-contrast)]"
            >
              创建文稿
            </button>
          </div>
        </div>
      </StudioDialog>
    </div>
  );
}
