import { useEffect, useMemo, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { AlertTriangle, BarChart3, BookOpen, Edit3, Eye, Plus, Table2 } from 'lucide-react';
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
import { Button, DataTableView, StudioDialog, useStudioToast } from '../components/ui';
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

function extractMarkdownTitle(md: string, fallback: string): string {
  const match = /^#\s+(.+)$/m.exec(md);
  if (!match) return fallback;
  const raw = match[1].trim();
  const short = raw.split(/[：:—–]/)[0]?.trim() || raw;
  return short.length > 18 ? `${short.slice(0, 17)}…` : short;
}

export function ResearchSurface({
  projectSlug,
  projectData,
  syncTick,
  onOpenCitation,
  onProjectMutated,
}: ResearchSurfaceProps) {
  const { notify } = useStudioToast();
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
  const [assetTitles, setAssetTitles] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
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

  // Load human-readable titles for sidebar entries instead of exposing raw snake_case filenames
  useEffect(() => {
    let cancelled = false;
    Promise.all(
      researchAssets.map(async (item) => {
        const fallback = item.aid
          .replace(/^research\/(tables|charts)\//, '')
          .replace(/^research\//, '')
          .replace(/\.(md|csv|json)$/, '');
        try {
          if (item.kind === 'document') {
            const env = await studioApi.getAsset<string>(projectSlug, item.aid);
            return [item.aid, extractMarkdownTitle(env.content, fallback)] as const;
          }
          if (item.kind === 'chart') {
            const env = await studioApi.getAsset<ChartSpec>(projectSlug, item.aid);
            return [item.aid, env.content.title || fallback] as const;
          }
          if (item.kind === 'table') {
            const tid = item.aid.replace(/^research\/tables\//, '').replace(/\.csv$/, '');
            const tbl = await studioApi.queryTable(projectSlug, tid, { limit: 1 }, 'research');
            return [item.aid, tbl.metadata?.title || fallback] as const;
          }
        } catch {}
        return [item.aid, fallback] as const;
      }),
    ).then((pairs) => {
      if (!cancelled) setAssetTitles(Object.fromEntries(pairs));
    });
    return () => {
      cancelled = true;
    };
  }, [projectSlug, researchAssets, syncTick]);

  const selectedKind = useMemo(
    () => researchAssets.find((a: AssetSummary) => a.aid === selectedAid)?.kind ?? null,
    [researchAssets, selectedAid],
  );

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
      notify('文稿已保存');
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
    const clean = newDocSlug.trim().replace(/\.md$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_');
    if (!clean) return;
    const aid = `research/${clean}.md`;
    const initial = `# ${newDocTitle.trim() || clean}\n\n在此记录核心判断、竞争拆解与待验证线索。\n`;
    await studioApi.putAsset(projectSlug, aid, initial);
    setNewDocOpen(false);
    setNewDocSlug('');
    setNewDocTitle('');
    notify('已新建文稿');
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
      {/* Left Research Outline & Assets */}
      <nav
        aria-label="研究内容目录"
        className="w-[232px] shrink-0 space-y-5 overflow-y-auto border-r border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4"
      >
        <div className="flex items-center justify-between">
          <span className="text-[11.5px] font-semibold text-[var(--ink-tertiary)]">
            文稿 ({docs.length})
          </span>
          <Button
            variant="ghost"
            size="xs"
            icon={<Plus className="h-3.5 w-3.5" />}
            onPress={() => setNewDocOpen(true)}
          >
            新建
          </Button>
        </div>

        <div className="space-y-1">
          {docs.map((d) => {
            const fallback = d.aid.replace(/^research\//, '').replace(/\.md$/, '');
            const displayTitle = assetTitles[d.aid] || fallback;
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
                className={`flex w-full min-w-0 items-center gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-[13px] transition-colors ${
                  active
                    ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                    : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <BookOpen className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{displayTitle}</span>
              </button>
            );
          })}
        </div>

        {tables.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11.5px] font-semibold text-[var(--ink-tertiary)]">
              对比表 ({tables.length})
            </div>
            {tables.map((t) => {
              const fallback = t.aid.replace(/^research\/tables\//, '').replace(/\.csv$/, '');
              const displayTitle = assetTitles[t.aid] || fallback;
              const active = selectedAid === t.aid;
              return (
                <button
                  key={t.aid}
                  type="button"
                  onClick={() => {
                    setSelectedAid(t.aid);
                    setEditing(false);
                  }}
                  className={`flex w-full min-w-0 items-center gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-[13px] transition-colors ${
                    active
                      ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                      : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <Table2 className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{displayTitle}</span>
                </button>
              );
            })}
          </div>
        )}

        {charts.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11.5px] font-semibold text-[var(--ink-tertiary)]">
              图表 ({charts.length})
            </div>
            {charts.map((c) => {
              const fallback = c.aid.replace(/^research\/charts\//, '').replace(/\.json$/, '');
              const displayTitle = assetTitles[c.aid] || fallback;
              const active = selectedAid === c.aid;
              return (
                <button
                  key={c.aid}
                  type="button"
                  onClick={() => {
                    setSelectedAid(c.aid);
                    setEditing(false);
                  }}
                  className={`flex w-full min-w-0 items-center gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-[13px] transition-colors ${
                    active
                      ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                      : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <BarChart3 className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{displayTitle}</span>
                </button>
              );
            })}
          </div>
        )}
      </nav>

      {/* Main Content Stage */}
      <div className="flex-1 overflow-y-auto px-8 py-6">
        {(stanceObj || typeof stance === 'string') && selectedKind === 'document' && (
          <div
            className="studio-squircle mb-6 max-w-[840px] rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-4"
            style={{ boxShadow: 'var(--shadow-card)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="h-2 w-2 rounded-full bg-[var(--accent)]" />
                <span className="text-[12px] font-semibold text-[var(--accent)]">
                  核心观点 · {stanceObj?.direction || '当前判断'}
                </span>
                {stanceObj?.conviction && (
                  <span className="text-[12px] text-[var(--ink-tertiary)]">
                    把握度：{String(stanceObj.conviction)}
                  </span>
                )}
              </div>
              {stanceObj?.updated_at && (
                <span className="tabular-nums text-[11.5px] text-[var(--ink-muted)]">
                  {String(stanceObj.updated_at)}
                </span>
              )}
            </div>
            <p className="mt-1.5 text-[13.5px] font-medium leading-relaxed text-[var(--ink-primary)]">
              {typeof stance === 'string' ? stance : String(stanceObj?.thesis || '')}
            </p>
            {stanceObj?.falsifier && (
              <p className="mt-1 text-[12px] text-[var(--ink-secondary)]">
                <span className="font-medium text-[var(--assumption)]">跟踪与证伪：</span>
                {String(stanceObj.falsifier)}
              </p>
            )}
          </div>
        )}

        {selectedKind === 'document' && (
          <div className="max-w-[1260px]">
            <div className="mb-4 flex max-w-[840px] items-center justify-end gap-2">
              {editing && (
                <Button
                  variant="primary"
                  size="sm"
                  loading={saving}
                  isDisabled={draftContent === docContent}
                  onPress={() => handleSaveDoc()}
                >
                  保存
                </Button>
              )}
              <Button
                variant="secondary"
                size="sm"
                icon={editing ? <Eye className="h-3.5 w-3.5" /> : <Edit3 className="h-3.5 w-3.5" />}
                onPress={() => {
                  if (!editing) setDraftContent(docContent);
                  setEditing(!editing);
                }}
              >
                {editing ? '退出编辑' : '编辑文稿'}
              </Button>
            </div>

            {conflictInfo && (
              <div className="mb-4 flex max-w-[840px] items-center justify-between gap-4 rounded-[10px] border border-[var(--assumption)] bg-[var(--assumption-soft)] px-4 py-3 text-[12.5px]">
                <div className="flex items-center gap-2 text-[var(--ink-primary)]">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--assumption)]" />
                  <span>该文稿在外部已被修改，请选择要保留的版本。</span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    variant="secondary"
                    size="xs"
                    onPress={() => {
                      setDocContent(conflictInfo.diskText);
                      setDraftContent(conflictInfo.diskText);
                      setDocEtag(conflictInfo.diskEtag);
                      setConflictInfo(null);
                    }}
                  >
                    加载外部更新
                  </Button>
                  <Button
                    variant="primary"
                    size="xs"
                    onPress={() => handleSaveDoc(conflictInfo.diskEtag)}
                  >
                    保留当前草稿
                  </Button>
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
                    aria-label="研究文稿编辑器"
                    className="h-[680px] w-full resize-y rounded-[12px] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 font-mono text-[13px] leading-relaxed text-[var(--ink-primary)] focus:border-[var(--accent)] focus:outline-none"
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
                            className="mx-0.5 inline-flex cursor-pointer items-center gap-1 rounded-[5px] border border-[var(--accent)]/25 bg-[var(--accent-soft)] px-1.5 py-0 text-[11.5px] font-medium text-[var(--accent)] align-baseline transition-colors hover:border-[var(--accent)]"
                          >
                            <span>{hit?.anchor?.label || `${sid}`} ↗</span>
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
        title="新建文稿"
        subtitle="支持标准 Markdown 语法及图表、表格、来源引用内嵌"
      >
        <div className="space-y-4">
          <div>
            <label className="block text-[12.5px] font-medium text-[var(--ink-secondary)]">
              标题
            </label>
            <input
              type="text"
              value={newDocTitle}
              onChange={(e) => setNewDocTitle(e.target.value)}
              placeholder="例如：四季度渠道库存与下游排产核实"
              className="mt-1 w-full rounded-[7px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-[13.5px]"
            />
          </div>
          <div>
            <label className="block text-[12.5px] font-medium text-[var(--ink-secondary)]">
              文件名（英文或拼音）
            </label>
            <input
              type="text"
              value={newDocSlug}
              onChange={(e) => setNewDocSlug(e.target.value)}
              placeholder="例如：channel_check_2026q4"
              className="mt-1 w-full rounded-[7px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-[13px]"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onPress={() => setNewDocOpen(false)}>
              取消
            </Button>
            <Button variant="primary" onPress={handleCreateDoc}>
              创建
            </Button>
          </div>
        </div>
      </StudioDialog>
    </div>
  );
}
