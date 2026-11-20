import { useEffect, useMemo, useState, type ReactNode } from 'react';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  RiAddLine,
  RiAlertLine,
  RiArticleLine,
  RiChatQuoteLine,
  RiCrosshair2Line,
  RiEditLine,
  RiEyeLine,
  RiLinkM,
  RiPieChart2Line,
  RiTableLine,
} from '@remixicon/react';
import { cx } from '@/utils/cx';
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
import { buildRsUri } from '../lib/rsLinks';
import { ResolvedEmbedRenderer, StandaloneChartView } from './ResolvedEmbedRenderer';

interface ResearchSurfaceProps {
  projectSlug: string;
  projectData: ProjectShow;
  syncTick: number;
  externalSelectedAid?: string | null;
  onOpenCitation: (source: SourceContent, anchor?: SourceAnchor | null) => void;
  onNavigateRsUri?: (uri: string) => void;
  onPinToFocus?: (uri: string, label: string, quote?: string) => void;
  onAnnotateTarget?: (uri: string, label: string, quote?: string) => void;
  onProjectMutated: () => void;
}

const DIRECTIVE_LINE_RE = /^ {0,3}::(table|chart|model-view)\{(.*)\}[ \t]*$/;
const CITATION_SPLIT_RE = /(\[@source:[^\s#\]]+#[^\s\]]+\])/g;
const CITATION_MATCH_RE = /^\[@source:([^\s#\]]+)#([^\s\]]+)\]$/;

function compactAssetTitle(rawTitle: string | null | undefined, fallback: string): string {
  const base = (rawTitle || fallback).trim();
  const short = base.split(/[：:·—–]/)[0]?.trim() || base;
  return short.length > 15 ? `${short.slice(0, 14)}…` : short;
}

export function ResearchSurface({
  projectSlug,
  projectData,
  syncTick,
  externalSelectedAid,
  onOpenCitation,
  onNavigateRsUri,
  onPinToFocus,
  onAnnotateTarget,
  onProjectMutated,
}: ResearchSurfaceProps) {
  const { notify } = useStudioToast();
  const researchAssets = projectData.assets.research ?? [];
  const docs = useMemo(() => researchAssets.filter((a) => a.kind === 'document'), [researchAssets]);
  const tables = useMemo(() => researchAssets.filter((a) => a.kind === 'table'), [researchAssets]);
  const charts = useMemo(() => researchAssets.filter((a) => a.kind === 'chart'), [researchAssets]);

  const orderedItems = useMemo(
    () => [...docs, ...charts, ...tables],
    [docs, charts, tables],
  );

  const [selectedAid, setSelectedAid] = useState<string>('');
  const [editing, setEditing] = useState(false);
  const [docContent, setDocContent] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [docEtag, setDocEtag] = useState<string | null>(null);
  const [resolved, setResolved] = useState<ResolveMarkdownResult | null>(null);
  const [tableView, setTableView] = useState<TableRowsResponse | null>(null);
  const [chartView, setChartView] = useState<{ spec: ChartSpec; table?: TableRowsResponse } | null>(null);
  const [saving, setSaving] = useState(false);
  const [conflictInfo, setConflictInfo] = useState<{ diskText: string; diskEtag: string | null } | null>(null);
  const [newDocOpen, setNewDocOpen] = useState(false);
  const [newDocSlug, setNewDocSlug] = useState('');
  const [newDocTitle, setNewDocTitle] = useState('');

  useEffect(() => {
    if (externalSelectedAid && orderedItems.some((a) => a.aid === externalSelectedAid)) {
      setSelectedAid(externalSelectedAid);
      setEditing(false);
    }
  }, [externalSelectedAid, orderedItems]);

  useEffect(() => {
    const allAids = orderedItems.map((a) => a.aid);
    if (!selectedAid || !allAids.includes(selectedAid)) {
      const firstDoc = docs[0]?.aid || charts[0]?.aid || tables[0]?.aid || '';
      setSelectedAid(firstDoc);
      setEditing(false);
    }
  }, [projectSlug, orderedItems, docs, tables, charts, selectedAid]);

  const selectedKind = useMemo(
    () => orderedItems.find((a: AssetSummary) => a.aid === selectedAid)?.kind ?? null,
    [orderedItems, selectedAid],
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
    <div className="h-full overflow-y-auto px-7 pb-12 pt-2">
      <div className={cx('mx-auto', editing ? 'max-w-[1320px]' : 'max-w-[920px]')}>
        {/* Single-Row Horizontal Content Switcher Bar */}
        <div className="mb-6 flex items-center justify-between gap-3">
          <nav
            aria-label="研究内容切换"
            className="no-scrollbar flex min-w-0 items-center gap-1 overflow-x-auto rounded-2xl bg-background-secondary-default p-1"
          >
            {orderedItems.map((item) => {
              const fallback = item.aid
                .replace(/^research\/(tables|charts)\//, '')
                .replace(/^research\//, '')
                .replace(/\.(md|csv|json)$/, '');
              const displayTitle = compactAssetTitle(item.title, fallback);
              const active = selectedAid === item.aid;
              const Icon =
                item.kind === 'document'
                  ? RiArticleLine
                  : item.kind === 'chart'
                    ? RiPieChart2Line
                    : RiTableLine;

              return (
                <button
                  key={item.aid}
                  type="button"
                  title={item.title || fallback}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => {
                    setSelectedAid(item.aid);
                    setEditing(false);
                  }}
                  className={cx(
                    'inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-1.5 text-caption-1-medium transition-all duration-150',
                    active
                      ? 'bg-background-inner-default font-semibold text-text-primary shadow-card'
                      : 'text-text-secondary hover:text-text-primary',
                  )}
                >
                  <Icon
                    className={cx(
                      'size-3.5 shrink-0',
                      active ? 'text-accent-600 dark:text-accent-400' : 'text-foreground-icon-secondary',
                    )}
                  />
                  <span className="max-w-[128px] truncate">{displayTitle}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            {selectedAid && selectedKind && (onPinToFocus || onAnnotateTarget) && (() => {
              const currentMeta = orderedItems.find((a) => a.aid === selectedAid);
              const slugId = selectedAid
                .replace(/^research\/(tables|charts)\//, '')
                .replace(/^research\//, '')
                .replace(/\.(md|csv|json)$/, '');
              const targetUri =
                selectedKind === 'document'
                  ? buildRsUri(projectSlug, 'doc', slugId)
                  : selectedKind === 'chart'
                    ? buildRsUri(projectSlug, 'chart', slugId)
                    : buildRsUri(projectSlug, 'table', slugId, { layer: 'research' });
              const targetLabel = currentMeta?.title || slugId;
              return (
                <>
                  {onPinToFocus && (
                    <button
                      type="button"
                      onClick={() => onPinToFocus(targetUri, targetLabel)}
                      title="将当前内容加入协同焦点"
                      className="inline-flex cursor-pointer items-center gap-1 rounded-xl px-2.5 py-1.5 text-caption-1-medium text-text-secondary transition-colors hover:bg-background-secondary-default hover:text-accent-600 dark:hover:text-accent-400"
                    >
                      <RiCrosshair2Line className="size-3.5" />
                      <span>加入焦点</span>
                    </button>
                  )}
                  {onAnnotateTarget && (
                    <button
                      type="button"
                      onClick={() => onAnnotateTarget(targetUri, targetLabel)}
                      title="针对当前内容写页边批注"
                      className="inline-flex cursor-pointer items-center gap-1 rounded-xl px-2.5 py-1.5 text-caption-1-medium text-text-secondary transition-colors hover:bg-background-secondary-default hover:text-text-primary"
                    >
                      <RiChatQuoteLine className="size-3.5" />
                      <span>写批注</span>
                    </button>
                  )}
                </>
              );
            })()}
            {selectedKind === 'document' && editing && (
              <Button
                variant="primary"
                size="sm"
                loading={saving}
                isDisabled={draftContent === docContent}
                onPress={() => handleSaveDoc()}
              >
                保存修改
              </Button>
            )}
            {selectedKind === 'document' && (
              <Button
                variant="secondary"
                size="sm"
                icon={editing ? <RiEyeLine className="size-3.5" /> : <RiEditLine className="size-3.5" />}
                onPress={() => {
                  if (!editing) setDraftContent(docContent);
                  setEditing(!editing);
                }}
              >
                {editing ? '退出编辑' : '编辑文稿'}
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              icon={<RiAddLine className="size-3.5" />}
              onPress={() => setNewDocOpen(true)}
            >
              新建文稿
            </Button>
          </div>
        </div>

        {/* Core Thesis Callout Card (BoardUI Nested Soft Surface) */}
        {(stanceObj || typeof stance === 'string') && selectedKind === 'document' && !editing && (
          <div className="mb-7 rounded-3xl bg-background-secondary-default p-2">
            <div className="rounded-2xl bg-background-inner-default px-5 py-4 shadow-card">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="size-2 rounded-full bg-accent-500" />
                  <span className="text-caption-1-semibold text-accent-600 dark:text-accent-400">
                    核心观点 · {stanceObj?.direction || '当前判断'}
                  </span>
                  {stanceObj?.conviction && (
                    <span className="rounded-full bg-background-secondary-default px-2 py-0.5 text-caption-2-medium text-text-secondary">
                      把握度：{String(stanceObj.conviction)}
                    </span>
                  )}
                </div>
                {stanceObj?.updated_at && (
                  <span className="tabular-nums text-caption-2-regular text-text-tertiary">
                    更新于 {String(stanceObj.updated_at)}
                  </span>
                )}
              </div>
              <p className="mt-2 text-body-medium leading-relaxed text-text-primary">
                {typeof stance === 'string' ? stance : String(stanceObj?.thesis || '')}
              </p>
              {stanceObj?.falsifier && (
                <p className="mt-1.5 text-caption-1-regular text-text-secondary">
                  <span className="font-semibold text-indigo-600 dark:text-indigo-400">跟踪与证伪：</span>
                  {String(stanceObj.falsifier)}
                </p>
              )}
            </div>
          </div>
        )}

        {selectedKind === 'document' && (
          <div>
            {conflictInfo && (
              <div className="mb-5 flex items-center justify-between gap-4 rounded-2xl bg-status-yellow-background/60 px-4 py-3 text-body-2-regular">
                <div className="flex items-center gap-2 text-text-primary">
                  <RiAlertLine className="size-4 shrink-0 text-amber-600" />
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

            <div className={editing ? 'grid grid-cols-1 gap-6 xl:grid-cols-2' : ''}>
              {editing && (
                <div className="rounded-3xl bg-background-secondary-default p-2">
                  <textarea
                    value={draftContent}
                    onChange={(e) => setDraftContent(e.target.value)}
                    spellCheck={false}
                    aria-label="研究文稿编辑器"
                    className="h-[680px] w-full resize-y rounded-2xl bg-background-inner-default p-4 font-mono text-[13px] leading-relaxed text-text-primary shadow-card focus:ring-2 focus:ring-accent-500 focus:outline-none"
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
                            className="mx-0.5 inline-flex cursor-pointer items-center gap-1 rounded-full bg-accent-100 px-2 py-0.5 text-[11.5px] font-medium text-accent-700 align-baseline transition-colors hover:bg-accent-200 dark:bg-accent-950 dark:text-accent-300"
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
                      urlTransform={(url) => (url.startsWith('rs://') ? url : defaultUrlTransform(url))}
                      components={{
                        p: ({ children }) => <p>{renderWithCitations(children)}</p>,
                        li: ({ children }) => <li>{renderWithCitations(children)}</li>,
                        td: ({ children }) => <td>{renderWithCitations(children)}</td>,
                        a: ({ href, children }) => {
                          if (href && href.startsWith('rs://') && onNavigateRsUri) {
                            return (
                              <button
                                type="button"
                                onClick={() => onNavigateRsUri(href)}
                                className="mx-0.5 inline-flex cursor-pointer items-center gap-1 rounded-full bg-accent-50 px-2.5 py-0.5 text-[12.5px] font-medium text-accent-700 align-baseline transition-colors hover:bg-accent-100 dark:bg-accent-950/70 dark:text-accent-300"
                              >
                                <RiLinkM className="size-3" />
                                <span>{children}</span>
                              </button>
                            );
                          }
                          return (
                            <a
                              href={href}
                              target="_blank"
                              rel="noreferrer"
                              className="text-accent-600 underline hover:opacity-80 dark:text-accent-400"
                            >
                              {children}
                            </a>
                          );
                        },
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
          <DataTableView
            columns={tableView.columns}
            rows={tableView.rows}
            metadata={tableView.metadata}
            maxHeight={620}
          />
        )}

        {selectedKind === 'chart' && chartView && (
          <StandaloneChartView spec={chartView.spec} table={chartView.table} />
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
            <label className="block text-caption-1-medium text-text-secondary">
              标题
            </label>
            <input
              type="text"
              value={newDocTitle}
              onChange={(e) => setNewDocTitle(e.target.value)}
              placeholder="例如：四季度渠道库存与下游排产核实"
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-caption-1-medium text-text-secondary">
              文件名（英文或拼音）
            </label>
            <input
              type="text"
              value={newDocSlug}
              onChange={(e) => setNewDocSlug(e.target.value)}
              placeholder="例如：channel_check_2026q4"
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 font-mono text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none"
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
