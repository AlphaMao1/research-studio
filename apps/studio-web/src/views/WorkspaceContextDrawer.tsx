import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  RiAddLine,
  RiChatQuoteLine,
  RiCheckLine,
  RiCloseLine,
  RiCrosshair2Line,
  RiDeleteBinLine,
  RiDoubleQuotesL,
  RiExternalLinkLine,
  RiFileTextLine,
  RiLinkM,
} from '@remixicon/react';
import { cx } from '@/utils/cx';
import { studioApi } from '../api/client';
import type {
  AnnotationIntent,
  AnnotationItem,
  AnnotationStatus,
  SourceAnchor,
  SourceContent,
} from '../api/types';
import { Button, SegmentedControl, useStudioToast } from '../components/ui';
import { useI18n } from '../lib/i18n';
import { formatRsPillLabel, friendlyErrorMessage } from '../lib/rsLinks';

export type ContextDrawerTab = 'annotations' | 'source';

export interface AnnotationDraftTarget {
  target_uri: string;
  target_label: string;
  quote?: string;
}

interface WorkspaceContextDrawerProps {
  open: boolean;
  tab: ContextDrawerTab;
  onTabChange: (tab: ContextDrawerTab) => void;
  onClose: () => void;
  projectSlug: string;
  annotations: AnnotationItem[];
  highlightedAnnotationId: string | null;
  draftTarget: AnnotationDraftTarget | null;
  onClearDraftTarget: () => void;
  source: SourceContent | null;
  activeAnchor: SourceAnchor | null;
  onNavigateRsUri: (uri: string) => void;
  onPinToFocus: (uri: string, label: string, quote?: string) => void;
  onMutated: () => void;
}

const INTENT_META: Record<AnnotationIntent, { labelZh: string; labelEn: string; tone: string }> = {
  question: {
    labelZh: '追问',
    labelEn: 'Question',
    tone: 'bg-accent-100 text-accent-700 dark:bg-accent-950 dark:text-accent-300',
  },
  challenge: {
    labelZh: '质疑',
    labelEn: 'Challenge',
    tone: 'bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300',
  },
  note: {
    labelZh: '随手记',
    labelEn: 'Note',
    tone: 'bg-background-secondary-default text-text-secondary',
  },
  todo: {
    labelZh: '待核查',
    labelEn: 'Verify',
    tone: 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300',
  },
};

const STATUS_META: Record<AnnotationStatus, { labelZh: string; labelEn: string; tone: string }> = {
  active: {
    labelZh: '待消化',
    labelEn: 'Open',
    tone: 'bg-accent-100 text-accent-700 dark:bg-accent-950 dark:text-accent-300',
  },
  addressed: {
    labelZh: '已有回应',
    labelEn: 'Addressed',
    tone: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300',
  },
  resolved: {
    labelZh: '已解决',
    labelEn: 'Resolved',
    tone: 'bg-background-secondary-default text-text-tertiary',
  },
};

export function WorkspaceContextDrawer({
  open,
  tab,
  onTabChange,
  onClose,
  projectSlug,
  annotations,
  highlightedAnnotationId,
  draftTarget,
  onClearDraftTarget,
  source,
  activeAnchor,
  onNavigateRsUri,
  onPinToFocus,
  onMutated,
}: WorkspaceContextDrawerProps) {
  const { tr } = useI18n();

  // Escape closes the drawer while it floats over the stage (below the 2xl docked layout),
  // and restores focus to the trigger that opened it.
  const prevFocusRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!open) return;
    prevFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (window.matchMedia('(min-width: 96rem)').matches) return;
      if (document.querySelector('dialog[open]')) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (!window.matchMedia('(min-width: 96rem)').matches) {
        prevFocusRef.current?.focus();
      }
    };
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.aside
          key="workspace-context-drawer"
          aria-label={tr('批注与原文抽屉', 'Margin notes and source drawer')}
          initial={{ opacity: 0, x: 24 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: 20 }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          className="absolute inset-y-0 end-0 z-30 h-full w-[408px] max-w-[92vw] shrink-0 border-s border-[var(--border-card)] bg-[var(--bg-surface)] shadow-2xl 2xl:relative 2xl:w-[412px] 2xl:shadow-none"
        >
          <div className="flex h-full flex-col p-3.5">
            {/* Drawer Header */}
            <div className="flex items-center justify-between gap-2 px-1 pt-0.5 pb-2.5">
              <SegmentedControl
                ariaLabel={tr('侧栏切换', 'Switch drawer tab')}
                size="sm"
                value={tab}
                onChange={onTabChange}
                options={[
                  {
                    id: 'annotations',
                    label: `${tr('页边批注', 'Margin Notes')} (${annotations.filter((a) => a.status !== 'resolved').length})`,
                    icon: <RiChatQuoteLine className="size-3.5" />,
                  },
                  {
                    id: 'source',
                    label: tr('参考原文', 'Primary Source'),
                    icon: <RiFileTextLine className="size-3.5" />,
                  },
                ]}
              />
              <button
                type="button"
                onClick={onClose}
                aria-label={tr('关闭侧栏', 'Close drawer')}
                className="cursor-pointer rounded-xl p-1.5 text-foreground-icon-secondary transition-colors hover:bg-[var(--bg-hover)] hover:text-foreground-icon-primary"
              >
                <RiCloseLine className="size-4" />
              </button>
            </div>

            {tab === 'annotations' ? (
              <AnnotationsPane
                projectSlug={projectSlug}
                annotations={annotations}
                highlightedAnnotationId={highlightedAnnotationId}
                draftTarget={draftTarget}
                onClearDraftTarget={onClearDraftTarget}
                onNavigateRsUri={onNavigateRsUri}
                onPinToFocus={onPinToFocus}
                onMutated={onMutated}
              />
            ) : (
              <SourcePane
                projectSlug={projectSlug}
                source={source}
                activeAnchor={activeAnchor}
                onPinToFocus={onPinToFocus}
              />
            )}
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}

function AnnotationsPane({
  projectSlug,
  annotations,
  highlightedAnnotationId,
  draftTarget,
  onClearDraftTarget,
  onNavigateRsUri,
  onPinToFocus,
  onMutated,
}: {
  projectSlug: string;
  annotations: AnnotationItem[];
  highlightedAnnotationId: string | null;
  draftTarget: AnnotationDraftTarget | null;
  onClearDraftTarget: () => void;
  onNavigateRsUri: (uri: string) => void;
  onPinToFocus: (uri: string, label: string, quote?: string) => void;
  onMutated: () => void;
}) {
  const { notify } = useStudioToast();
  const { tr } = useI18n();
  const [filter, setFilter] = useState<'open' | 'all' | 'resolved'>('open');
  const [composerOpen, setComposerOpen] = useState(false);
  const [body, setBody] = useState('');
  const [intent, setIntent] = useState<AnnotationIntent>('question');
  const [quote, setQuote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (draftTarget) {
      setComposerOpen(true);
      setQuote(draftTarget.quote ?? '');
    }
  }, [draftTarget]);

  const filtered = useMemo(() => {
    const sorted = [...annotations].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    if (filter === 'open') return sorted.filter((a) => a.status !== 'resolved');
    if (filter === 'resolved') return sorted.filter((a) => a.status === 'resolved');
    return sorted;
  }, [annotations, filter]);

  const handleCreate = async () => {
    if (!body.trim()) {
      notify(tr('请先写下你的批注想法', 'Please write your margin note first'), 'error');
      return;
    }
    setSubmitting(true);
    try {
      await studioApi.createAnnotation(projectSlug, {
        target_uri: draftTarget?.target_uri ?? '',
        target_label: draftTarget?.target_label ?? tr('项目全局', 'Project-wide'),
        quote: quote.trim(),
        body: body.trim(),
        intent,
      });
      setBody('');
      setQuote('');
      onClearDraftTarget();
      setComposerOpen(false);
      notify(tr('已保存页边批注', 'Margin note saved'));
      onMutated();
    } catch (err) {
      notify(friendlyErrorMessage(err), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetStatus = async (ann: AnnotationItem, nextStatus: AnnotationStatus) => {
    try {
      await studioApi.updateAnnotation(projectSlug, ann.annotation_id, { status: nextStatus }, ann.etag);
      notify(
        nextStatus === 'resolved'
          ? tr('批注已标为解决', 'Note marked resolved')
          : tr('批注已重新激活', 'Note reopened'),
      );
      onMutated();
    } catch (err) {
      notify(friendlyErrorMessage(err), 'error');
    }
  };

  const handleDelete = async (ann: AnnotationItem) => {
    try {
      await studioApi.deleteAnnotation(projectSlug, ann.annotation_id, ann.etag);
      notify(tr('已删除批注', 'Note deleted'));
      onMutated();
    } catch (err) {
      notify(friendlyErrorMessage(err), 'error');
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden px-0.5">
      {/* Filter + Add Bar */}
      <div className="flex items-center justify-between gap-2 px-1">
        <div
          role="group"
          aria-label={tr('批注筛选', 'Filter notes')}
          className="flex items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-well)] p-0.5"
        >
          {(
            [
              ['open', tr('待消化', 'Open')],
              ['resolved', tr('已解决', 'Resolved')],
              ['all', tr('全部', 'All')],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
              className={cx(
                'cursor-pointer rounded-md px-2.5 py-0.5 text-caption-2-medium transition-colors',
                filter === id
                  ? 'bg-[var(--bg-surface)] font-semibold text-text-primary shadow-2xs'
                  : 'text-text-secondary hover:text-text-primary',
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-expanded={composerOpen}
          onClick={() => setComposerOpen((v) => !v)}
          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] px-2.5 py-1 text-caption-2-semibold text-accent-700 shadow-2xs transition-colors hover:bg-[var(--accent-soft)] dark:text-accent-300"
        >
          <RiAddLine className="size-3.5" />
          <span>{tr('写批注', 'New Note')}</span>
        </button>
      </div>

      {/* Inline Composer */}
      {composerOpen && (
        <div className="rounded-2xl border border-[color-mix(in_oklab,var(--accent)_28%,var(--border-card))] bg-[var(--bg-well)] p-3.5">
          {draftTarget && (
            <div className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-[var(--bg-surface)] px-2.5 py-1.5 text-caption-2-medium text-text-secondary">
              <span className="inline-flex min-w-0 items-center gap-1 truncate">
                <RiLinkM className="size-3 shrink-0 text-accent-600 dark:text-accent-400" />
                <span className="truncate">
                  {tr('关联：', 'Linked: ')}
                  {draftTarget.target_label}
                </span>
              </span>
              <button
                type="button"
                onClick={onClearDraftTarget}
                className="cursor-pointer text-text-tertiary hover:text-text-primary"
                aria-label={tr('取消关联目标', 'Clear target link')}
              >
                <RiCloseLine className="size-3.5" />
              </button>
            </div>
          )}

          <div className="mb-2 flex flex-wrap gap-1.5">
            {(['question', 'challenge', 'note', 'todo'] as const).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={intent === k}
                onClick={() => setIntent(k)}
                className={cx(
                  'cursor-pointer rounded-full px-2.5 py-0.5 text-caption-2-semibold transition-all',
                  intent === k
                    ? INTENT_META[k].tone
                    : 'bg-[var(--bg-surface)] text-text-tertiary ring-1 ring-[var(--border-hairline)] hover:text-text-primary',
                )}
              >
                {tr(INTENT_META[k].labelZh, INTENT_META[k].labelEn)}
              </button>
            ))}
          </div>

          <textarea
            rows={3}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={tr(
              '记下你的直觉、反驳或想让外部助手深挖的具体问题…',
              'Capture a hunch, challenge, or specific question for your external agent…',
            )}
            className="w-full resize-none rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular leading-relaxed text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
          />

          <div className="mt-2 flex items-center justify-end gap-1.5">
            <Button
              variant="ghost"
              size="sm"
              onPress={() => {
                setComposerOpen(false);
                onClearDraftTarget();
              }}
            >
              {tr('取消', 'Cancel')}
            </Button>
            <Button variant="primary" size="sm" loading={submitting} onPress={handleCreate}>
              {tr('保存批注', 'Save Note')}
            </Button>
          </div>
        </div>
      )}

      {/* Annotations Feed */}
      <div className="flex-1 space-y-2.5 overflow-y-auto px-0.5 pb-1">
        {filtered.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--border-card)] bg-[var(--bg-well)] p-5 text-center text-caption-1-regular leading-relaxed text-text-tertiary">
            {filter === 'open'
              ? tr(
                  '暂无待消化的页边批注。看判断、文稿或模型时，随时随手留一句你的想法。',
                  'No open margin notes. Jot down questions or challenges from any belief, memo, or model node.',
                )
              : tr('暂无批注记录。', 'No margin notes yet.')}
          </div>
        ) : (
          filtered.map((ann) => {
            const isHighlighted = highlightedAnnotationId === ann.annotation_id;
            const iMeta = INTENT_META[ann.intent] ?? INTENT_META.note;
            const sMeta = STATUS_META[ann.status] ?? STATUS_META.active;
            return (
              <article
                key={ann.annotation_id}
                className={cx(
                  'rounded-2xl border border-[var(--border-card)] bg-[var(--bg-surface)] p-3.5 shadow-2xs transition-shadow',
                  isHighlighted && 'ring-2 ring-accent-500/50',
                  ann.status === 'resolved' && 'opacity-70',
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5">
                    <span className={cx('rounded-full px-2 py-0.5 text-[11px] font-semibold', iMeta.tone)}>
                      {tr(iMeta.labelZh, iMeta.labelEn)}
                    </span>
                    <span className={cx('rounded-full px-2 py-0.5 text-[11px] font-medium', sMeta.tone)}>
                      {tr(sMeta.labelZh, sMeta.labelEn)}
                    </span>
                  </div>
                  <span className="tabular-nums text-[11px] text-text-tertiary">
                    {ann.updated_at.slice(5, 16).replace('T', ' ')}
                  </span>
                </div>

                {ann.target_uri && (
                  <button
                    type="button"
                    onClick={() => onNavigateRsUri(ann.target_uri)}
                    className="mt-2 inline-flex max-w-full cursor-pointer items-center gap-1 rounded-lg bg-background-secondary-default px-2 py-0.5 text-caption-2-medium text-accent-700 transition-colors hover:bg-[var(--accent-soft)] dark:text-accent-300"
                  >
                    <RiLinkM className="size-3 shrink-0" />
                    <span className="truncate">
                      {formatRsPillLabel(ann.target_uri, ann.target_label)}
                    </span>
                  </button>
                )}

                {ann.quote && (
                  <p className="mt-2 border-s-2 border-separator-border ps-2.5 text-caption-1-regular italic text-text-tertiary">
                    “{ann.quote}”
                  </p>
                )}

                <p className="mt-2 text-body-2-regular leading-relaxed text-text-primary">{ann.body}</p>

                {ann.response_summary && (
                  <div className="mt-2.5 rounded-xl bg-emerald-50/80 px-3 py-2 text-caption-1-regular text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
                    <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                      {tr('研究回应摘要', 'Agent Response Summary')}
                    </div>
                    <p className="mt-0.5 leading-relaxed">{ann.response_summary}</p>
                  </div>
                )}

                <div className="mt-2.5 flex items-center justify-between border-t border-separator-border/60 pt-2">
                  <button
                    type="button"
                    onClick={() =>
                      onPinToFocus(
                        `rs://${projectSlug}/annotation/${ann.annotation_id}`,
                        `${tr('批注', 'Note')} · ${ann.target_label || ann.body.slice(0, 12)}`,
                        ann.body,
                      )
                    }
                    className="inline-flex cursor-pointer items-center gap-1 text-caption-2-medium text-text-secondary hover:text-accent-600 dark:hover:text-accent-400"
                  >
                    <RiCrosshair2Line className="size-3.5" />
                    <span>{tr('加入焦点', 'Pin')}</span>
                  </button>

                  <div className="flex items-center gap-1.5">
                    {ann.status !== 'resolved' ? (
                      <button
                        type="button"
                        onClick={() => handleSetStatus(ann, 'resolved')}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-0.5 text-caption-2-medium text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-950/50"
                      >
                        <RiCheckLine className="size-3.5" />
                        <span>{tr('标为已解决', 'Resolve')}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleSetStatus(ann, 'active')}
                        className="cursor-pointer rounded-lg px-2 py-0.5 text-caption-2-medium text-text-secondary hover:bg-background-secondary-default"
                      >
                        {tr('重新激活', 'Reopen')}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDelete(ann)}
                      aria-label={tr('删除批注', 'Delete note')}
                      className="cursor-pointer rounded-lg p-1 text-text-tertiary hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                    >
                      <RiDeleteBinLine className="size-3.5" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })
        )}
      </div>
    </div>
  );
}

function SourcePane({
  projectSlug,
  source,
  activeAnchor,
  onPinToFocus,
}: {
  projectSlug: string;
  source: SourceContent | null;
  activeAnchor: SourceAnchor | null;
  onPinToFocus: (uri: string, label: string, quote?: string) => void;
}) {
  const { tr } = useI18n();
  if (!source) {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-center text-caption-1-regular leading-relaxed text-text-tertiary">
        {tr(
          '点击任意文稿、判断卡片或资料库中的引用标记，即可在此查看一手原文与摘录锚点。',
          'Click any citation pill in memos, beliefs, or sources to inspect primary excerpts here.',
        )}
      </div>
    );
  }

  const pdfPage =
    typeof activeAnchor?.pdf_page === 'number'
      ? activeAnchor.pdf_page
      : activeAnchor?.pdf_page?.pdf ?? activeAnchor?.pdf_page?.printed;

  const hasCachedFile = Boolean(source.library_sha256 || source.library_path);
  const fileUrl = hasCachedFile ? studioApi.sourceFileUrl(projectSlug, source.source_id, pdfPage) : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-1">
      <div className="pb-2.5">
        <h3 className="truncate text-body-semibold text-text-primary" title={source.title}>
          {source.title}
        </h3>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-caption-1-regular text-text-tertiary">
          {source.published_at && <span className="tabular-nums">{source.published_at}</span>}
          {source.url && (
            <a
              href={source.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-accent-600 hover:underline dark:text-accent-400"
            >
              <span>{tr('打开原文链接', 'Open Original')}</span>
              <RiExternalLinkLine className="size-3" />
            </a>
          )}
          <button
            type="button"
            onClick={() =>
              onPinToFocus(
                activeAnchor
                  ? `rs://${projectSlug}/source/${source.source_id}#${activeAnchor.anchor_id}`
                  : `rs://${projectSlug}/source/${source.source_id}`,
                activeAnchor?.label || source.title,
                activeAnchor?.quote,
              )
            }
            className="inline-flex cursor-pointer items-center gap-1 text-text-secondary hover:text-accent-600 dark:hover:text-accent-400"
          >
            <RiCrosshair2Line className="size-3" />
            <span>{tr('加入焦点', 'Pin')}</span>
          </button>
        </div>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto pb-1">
        {activeAnchor && (
          <div className="rounded-2xl border border-[color-mix(in_oklab,var(--accent)_32%,var(--border-card))] bg-[var(--accent-soft)] p-4">
            <div className="flex items-center justify-between gap-2 text-caption-1-semibold text-accent-600 dark:text-accent-400">
              <span className="inline-flex items-center gap-1.5">
                <RiDoubleQuotesL className="size-3.5" />
                <span>{activeAnchor.label || tr('引用片段', 'Cited Excerpt')}</span>
              </span>
              {pdfPage && <span className="tabular-nums">{tr(`第 ${pdfPage} 页`, `p. ${pdfPage}`)}</span>}
            </div>
            {activeAnchor.quote && (
              <p className="mt-2 text-body-2-regular leading-relaxed text-text-primary">
                “{activeAnchor.quote}”
              </p>
            )}
            {activeAnchor.note && (
              <p className="mt-1.5 text-caption-1-regular text-text-secondary">{activeAnchor.note}</p>
            )}
          </div>
        )}

        {fileUrl && (
          <div className="rounded-2xl border border-[var(--border-card)] bg-[var(--bg-surface)] p-3 shadow-2xs">
            <div className="mb-2 flex items-center justify-between px-1 text-caption-1-medium text-text-secondary">
              <span>{tr('PDF 预览', 'PDF Preview')}</span>
              <a
                href={fileUrl}
                target="_blank"
                rel="noreferrer"
                className="text-accent-600 hover:underline dark:text-accent-400"
              >
                {tr('新窗口查看', 'Open in Tab')}
              </a>
            </div>
            <iframe
              title={source.title}
              src={fileUrl}
              className="h-[320px] w-full rounded-xl border border-separator-border bg-background-full"
            />
          </div>
        )}

        {(source.anchors?.length ?? 0) > 0 && (
          <div className="space-y-2 pt-1">
            <div className="px-1 text-caption-1-semibold text-text-secondary">
              {tr(`全部摘录 (${source.anchors?.length ?? 0})`, `All Excerpts (${source.anchors?.length ?? 0})`)}
            </div>
            {(source.anchors ?? []).map((anc) => {
              const isSelected = activeAnchor?.anchor_id === anc.anchor_id;
              const p =
                typeof anc.pdf_page === 'number'
                  ? anc.pdf_page
                  : anc.pdf_page?.printed ?? anc.pdf_page?.pdf;
              return (
                <div
                  key={anc.anchor_id}
                  className={cx(
                    'rounded-2xl border border-[var(--border-card)] bg-[var(--bg-surface)] p-3.5 text-body-2-regular shadow-2xs transition-shadow',
                    isSelected && 'ring-1 ring-accent-500/40',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-body-2-semibold text-text-primary">
                      {anc.label || tr('摘录片段', 'Excerpt')}
                    </span>
                    {p && (
                      <span className="tabular-nums rounded-full bg-background-secondary-default px-2 py-0.5 text-caption-2-medium text-text-tertiary">
                        {tr(`第 ${p} 页`, `p. ${p}`)}
                      </span>
                    )}
                  </div>
                  {anc.quote && (
                    <p className="mt-1.5 text-caption-1-regular leading-relaxed text-text-secondary">
                      “{anc.quote}”
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
