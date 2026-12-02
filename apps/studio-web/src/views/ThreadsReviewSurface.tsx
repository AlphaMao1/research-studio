import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  RiAddLine,
  RiAlertLine,
  RiArchiveLine,
  RiArrowGoBackLine,
  RiChatQuoteLine,
  RiCheckLine,
  RiCloseLine,
  RiCrosshair2Line,
  RiFileTextLine,
  RiGitBranchLine,
  RiLinkM,
  RiReplyLine,
} from '@remixicon/react';
import { cx } from '@/utils/cx';
import { ApiConflictError, studioApi } from '../api/client';
import type {
  BeliefItem,
  BeliefKind,
  ModelDiffResult,
  ProposalItem,
  ProposalOp,
  ReviewDecisionInput,
  ThreadDetail,
  ThreadRelationKind,
  ThreadStatus,
  ThreadSummary,
} from '../api/types';
import { Button, SegmentedControl, StudioDialog, useStudioToast } from '../components/ui';
import { CITATION_MATCH_RE, CITATION_SPLIT_RE, escapeApproxTildes } from '../lib/format';
import { useI18n } from '../lib/i18n';
import { buildRsUri, friendlyErrorMessage } from '../lib/rsLinks';

const ModelDiffPanel = lazy(() =>
  import('../components/model/ModelDiffPanel').then((m) => ({ default: m.ModelDiffPanel })),
);

interface ThreadsReviewSurfaceProps {
  projectSlug: string;
  threads: ThreadSummary[];
  beliefs: BeliefItem[];
  selectedRoundId: string | null;
  highlightedItemId: string | null;
  syncTick: number;
  resolveUriLabel: (uri: string, fallback?: string) => string;
  resolveSourceLabel: (rawRef: string) => string;
  onSelectRound: (rid: string | null) => void;
  onNavigateRsUri: (uri: string) => void;
  onOpenSourceRef: (ref: string) => void;
  onPinToFocus: (uri: string, label: string, quote?: string) => void;
  onAnnotateTarget: (uri: string, label: string, quote?: string) => void;
  onMutated: () => void;
}

const RELATION_LABEL: Record<ThreadRelationKind, [string, string]> = {
  opens: ['新开维度', 'New Angle'],
  supports: ['补充证据', 'Evidence Check'],
  drills_into: ['深挖追问', 'Deep Dive'],
  challenges: ['质疑证伪', 'Red-Team Challenge'],
};

const STATUS_META: Record<ThreadStatus, { labelZh: string; labelEn: string; dot: string; badge: string }> = {
  ready_for_review: {
    labelZh: '待审阅',
    labelEn: 'Ready for Review',
    dot: 'bg-accent-600 dark:bg-accent-400',
    badge: 'bg-accent-100 text-accent-700 dark:bg-accent-950 dark:text-accent-300',
  },
  open: {
    labelZh: '探索中',
    labelEn: 'In Progress',
    dot: 'bg-amber-500',
    badge: 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300',
  },
  reviewed: {
    labelZh: '已审毕',
    labelEn: 'Reviewed',
    dot: 'bg-emerald-500',
    badge: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300',
  },
  archived: {
    labelZh: '已归档',
    labelEn: 'Archived',
    dot: 'bg-neutral-400',
    badge: 'bg-background-secondary-default text-text-tertiary',
  },
};

const OP_LABELS: Record<ProposalOp, [string, string]> = {
  add_source: ['补充一手来源', 'Add Primary Source'],
  upsert_document: ['更新研究文稿', 'Update Research Memo'],
  upsert_table: ['更新数据表', 'Update Data Table'],
  upsert_chart: ['更新图表规格', 'Update Chart Spec'],
  attach_evidence_to_belief: ['为判断补充证据', 'Attach Evidence to Belief'],
  challenge_belief: ['对判断提出反证', 'Challenge Belief'],
  propose_belief: ['建议新增认知条目', 'Propose New Belief'],
  address_annotation: ['回应页边批注', 'Address Margin Note'],
  propose_model_revision: ['重构模型结构', 'Refactor Operating Model'],
};

interface DraftDecisionState {
  action: 'accept' | 'reject' | 'rebut';
  rebuttalText: string;
  overrideTitle: string;
  overrideStatement: string;
  overrideKind: BeliefKind;
  overrideRevisionNote: string;
  reviseOldBelief: boolean;
}

function makePromoteId(): string {
  return `pm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function ThreadsReviewSurface({
  projectSlug,
  threads,
  beliefs,
  selectedRoundId,
  highlightedItemId,
  syncTick,
  resolveUriLabel,
  resolveSourceLabel,
  onSelectRound,
  onNavigateRsUri,
  onOpenSourceRef,
  onPinToFocus,
  onAnnotateTarget,
  onMutated,
}: ThreadsReviewSurfaceProps) {
  const { notify } = useStudioToast();
  const { tr } = useI18n();
  const [detail, setDetail] = useState<ThreadDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [subTab, setSubTab] = useState<'proposal' | 'notes'>('proposal');
  const [decisions, setDecisions] = useState<Record<string, DraftDecisionState>>({});
  const [submittingReview, setSubmittingReview] = useState(false);
  const [driftConflict, setDriftConflict] = useState<string | null>(null);
  const [undoing, setUndoing] = useState(false);

  // New Thread Dialog
  const [newOpen, setNewOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newQuestion, setNewQuestion] = useState('');
  const [newRelation, setNewRelation] = useState<ThreadRelationKind>('opens');
  const [creating, setCreating] = useState(false);

  const orderedThreads = useMemo(() => {
    const rank: Record<ThreadStatus, number> = {
      ready_for_review: 0,
      open: 1,
      reviewed: 2,
      archived: 3,
    };
    return [...threads].sort(
      (a, b) => rank[a.status] - rank[b.status] || b.updated_at.localeCompare(a.updated_at),
    );
  }, [threads]);

  const activeRoundId = useMemo(() => {
    if (selectedRoundId && orderedThreads.some((t) => t.round_id === selectedRoundId)) {
      return selectedRoundId;
    }
    return orderedThreads[0]?.round_id ?? null;
  }, [selectedRoundId, orderedThreads]);

  useEffect(() => {
    if (!activeRoundId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setLoadingDetail(true);
    studioApi
      .getThread(projectSlug, activeRoundId)
      .then((res) => {
        if (cancelled) return;
        setDetail(res);
        setDriftConflict(null);
        // Auto-select proposal tab when items exist, otherwise notes
        if ((res.proposal?.items?.length ?? 0) > 0) {
          setSubTab('proposal');
        } else if (res.notes) {
          setSubTab('notes');
        }
      })
      .catch(() => {
        if (!cancelled) setDetail(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectSlug, activeRoundId, syncTick]);

  // Reset per-item draft decisions when switching round or proposal revision changes
  useEffect(() => {
    setDecisions({});
    setDriftConflict(null);
  }, [activeRoundId, detail?.proposal_etag]);

  const beliefsById = useMemo(() => new Map(beliefs.map((b) => [b.belief_id, b])), [beliefs]);

  const setItemDecision = (item: ProposalItem, action: 'accept' | 'reject' | 'rebut') => {
    setDecisions((prev) => {
      const existing = prev[item.item_id];
      if (existing && existing.action === action) {
        const copy = { ...prev };
        delete copy[item.item_id];
        return copy;
      }
      const p = item.payload ?? {};
      const targetBelief =
        typeof p.belief_id === 'string' ? beliefsById.get(p.belief_id) : undefined;
      return {
        ...prev,
        [item.item_id]: {
          action,
          rebuttalText: existing?.rebuttalText ?? '',
          overrideTitle:
            existing?.overrideTitle ??
            String(p.title ?? targetBelief?.title ?? item.title ?? ''),
          overrideStatement:
            existing?.overrideStatement ??
            String(p.statement ?? p.suggested_statement ?? ''),
          overrideKind: (existing?.overrideKind ??
            (p.kind as BeliefKind | undefined) ??
            targetBelief?.kind ??
            'hunch') as BeliefKind,
          overrideRevisionNote: existing?.overrideRevisionNote ?? item.summary ?? '',
          reviseOldBelief: existing?.reviseOldBelief ?? false,
        },
      };
    });
  };

  const patchItemDraft = (itemId: string, patch: Partial<DraftDecisionState>) => {
    setDecisions((prev) => {
      const cur = prev[itemId];
      if (!cur) return prev;
      return { ...prev, [itemId]: { ...cur, ...patch } };
    });
  };

  const selectedEntries = Object.entries(decisions);

  const handleSubmitReview = async (force = false) => {
    if (!detail || !detail.proposal_etag || selectedEntries.length === 0) return;

    const payloadDecisions: ReviewDecisionInput[] = [];
    for (const [itemId, draft] of selectedEntries) {
      const item = detail.proposal?.items.find((i) => i.item_id === itemId);
      if (!item) continue;

      if (draft.action === 'rebut') {
        if (!draft.rebuttalText.trim()) {
          notify(
            tr(
              `请为「${item.title || '待反驳建议'}」写一句你的反驳或追问`,
              `Please enter a rebuttal or follow-up for "${item.title || 'proposal item'}"`,
            ),
            'error',
          );
          return;
        }
        payloadDecisions.push({
          item_id: itemId,
          action: 'rebut',
          rebuttal_text: draft.rebuttalText.trim(),
        });
      } else if (draft.action === 'reject') {
        payloadDecisions.push({ item_id: itemId, action: 'reject' });
      } else {
        const humanOverride: Record<string, unknown> = {};
        if (item.op === 'propose_belief') {
          if (draft.overrideTitle.trim()) humanOverride.title = draft.overrideTitle.trim();
          if (draft.overrideStatement.trim()) humanOverride.statement = draft.overrideStatement.trim();
          humanOverride.kind = draft.overrideKind;
        } else if (item.op === 'challenge_belief' && draft.reviseOldBelief) {
          if (!draft.overrideStatement.trim()) {
            notify(
              tr('勾选同时修正原判断时，请亲笔填写新的判断正文', 'Write the revised belief statement in your own words'),
              'error',
            );
            return;
          }
          humanOverride.revise = true;
          humanOverride.new_belief_id = `b_${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 6)}`;
          humanOverride.statement = draft.overrideStatement.trim();
          if (draft.overrideTitle.trim()) humanOverride.title = draft.overrideTitle.trim();
          if (draft.overrideRevisionNote.trim()) {
            humanOverride.revision_note = draft.overrideRevisionNote.trim();
          }
        }
        payloadDecisions.push({
          item_id: itemId,
          action: 'accept',
          ...(Object.keys(humanOverride).length > 0 ? { human_override: humanOverride } : {}),
        });
      }
    }

    setSubmittingReview(true);
    setDriftConflict(null);
    try {
      const res = await studioApi.reviewThread(projectSlug, detail.round_id, {
        promote_id: makePromoteId(),
        proposal_etag: detail.proposal_etag,
        decisions: payloadDecisions,
        force,
      });
      setDecisions({});
      notify(tr(`已完成 ${res.item_ids.length} 项审阅决策`, `Committed ${res.item_ids.length} review decision(s)`));
      onMutated();
    } catch (err) {
      if (err instanceof ApiConflictError) {
        if (err.code === 'base_etag_mismatch' || err.code === 'base_etag_required') {
          setDriftConflict(friendlyErrorMessage(err));
        } else {
          notify(friendlyErrorMessage(err), 'error');
          onMutated();
        }
      } else {
        notify(friendlyErrorMessage(err), 'error');
      }
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleUndoLastPromote = async () => {
    if (!detail?.last_promote_id) return;
    setUndoing(true);
    try {
      await studioApi.undoThread(projectSlug, detail.round_id, detail.last_promote_id);
      notify(tr('已撤销本回合最近一次合入，所有改动均已恢复', 'Undid last promote batch — workspace atomically restored'));
      onMutated();
    } catch (err) {
      notify(friendlyErrorMessage(err), 'error');
    } finally {
      setUndoing(false);
    }
  };

  const handleArchive = async () => {
    if (!detail) return;
    try {
      await studioApi.archiveThread(projectSlug, detail.round_id);
      notify(tr('探索回合已归档', 'Exploration round archived'));
      onMutated();
    } catch (err) {
      notify(friendlyErrorMessage(err), 'error');
    }
  };

  const handleCreateThread = async () => {
    if (!newTitle.trim() && !newQuestion.trim()) {
      notify(tr('请写下这轮探索想弄清的问题', 'Please describe the question for this exploration round'), 'error');
      return;
    }
    setCreating(true);
    try {
      const created = await studioApi.openThread(projectSlug, {
        title: newTitle.trim() || newQuestion.trim().slice(0, 32),
        question: newQuestion.trim() || newTitle.trim(),
        relation_kind: newRelation,
      });
      setNewOpen(false);
      setNewTitle('');
      setNewQuestion('');
      onSelectRound(created.round_id);
      notify(tr('已开启新的探索回合', 'Opened new exploration round'));
      onMutated();
    } catch (err) {
      notify(friendlyErrorMessage(err), 'error');
    } finally {
      setCreating(false);
    }
  };

  const renderRichChildren = (children: ReactNode): ReactNode => {
    const items = Array.isArray(children) ? children : [children];
    return items.map((child, idx) => {
      if (typeof child !== 'string') return child;
      const pieces = child.split(CITATION_SPLIT_RE);
      return pieces.map((part, pIdx) => {
        const match = part.match(CITATION_MATCH_RE);
        if (match) {
          const [, sid, aid] = match;
          const raw = `${sid}#${aid}`;
          const friendly = resolveSourceLabel(raw);
          return (
            <button
              key={`${idx}-${pIdx}`}
              type="button"
              title={friendly}
              onClick={() => onOpenSourceRef(raw)}
              className="mx-0.5 inline-flex max-w-[260px] cursor-pointer items-center gap-1 rounded-full bg-accent-50 px-2 py-0.5 text-[12px] font-medium text-accent-700 align-baseline hover:bg-accent-100 dark:hover:bg-accent-900/60 dark:bg-accent-950/70 dark:text-accent-300"
            >
              <RiFileTextLine className="size-3 shrink-0" />
              <span className="truncate">{friendly}</span>
            </button>
          );
        }
        return part;
      });
    });
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Top Horizontal Round Switcher */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/55 px-6 py-2.5">
        <div className="studio-scroll-fade-x no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 py-0.5">
          {orderedThreads.map((t) => {
            const active = t.round_id === activeRoundId;
            const sMeta = STATUS_META[t.status];
            return (
              <button
                key={t.round_id}
                type="button"
                aria-pressed={active}
                onClick={() => onSelectRound(t.round_id)}
                className={cx(
                  'inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-xl px-3.5 py-1.5 text-caption-1-medium transition-all',
                  active
                    ? 'bg-[var(--bg-surface)] font-semibold text-text-primary shadow-card ring-1 ring-[var(--border-card)]'
                    : 'bg-[var(--bg-well)] text-text-secondary hover:bg-[var(--bg-hover)] hover:text-text-primary',
                )}
              >
                <span className={cx('size-2 rounded-full', sMeta.dot)} />
                <span className="max-w-[220px] truncate">{t.title || t.question || tr('未命名探索', 'Untitled Round')}</span>
                {t.counts.pending > 0 && (
                  <span className="tabular-nums rounded-full bg-[var(--accent)] px-1.5 py-0 text-[10px] font-semibold text-[var(--accent-contrast)]">
                    {t.counts.pending}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <Button
          variant="secondary"
          size="sm"
          icon={<RiAddLine className="size-3.5" />}
          onPress={() => setNewOpen(true)}
        >
          {tr('新开探索', 'New Round')}
        </Button>
      </div>

      {/* Main Thread Stage */}
      <div className="studio-scroll min-h-0 flex-1 overflow-y-auto px-6 pt-5 pb-8">
        {!activeRoundId || !detail ? (
          <div className="studio-card mx-auto mt-6 max-w-[540px] px-7 py-10 text-center">
            <RiGitBranchLine className="mx-auto size-7 text-accent-500" />
            <h2 className="mt-3 text-body-semibold text-text-primary">
              {loadingDetail ? tr('加载探索回合中…', 'Loading exploration round…') : tr('还没有多轮探索记录', 'No exploration threads yet')}
            </h2>
            <p className="mt-1.5 text-caption-1-regular leading-relaxed text-text-secondary">
              {tr(
                '当你圈选判断或写下批注后，外部助手会把每轮调研的草稿和结构化建议投递到这里；只有经你逐条审阅确认的内容才会升级进入常备工作区。',
                'External agents (Kiro, Codex, Claude Code) submit isolated research drafts and atomic proposals here. Nothing enters your workspace until you review and adopt it.',
              )}
            </p>
            <div className="mt-4 flex justify-center">
              <Button variant="primary" size="sm" onPress={() => setNewOpen(true)}>
                {tr('手动新开一轮探索', 'Open Exploration Round')}
              </Button>
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-[1060px] space-y-4">
            {/* Thread Header Card */}
            <section className="studio-card-hero p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={cx(
                        'rounded-full px-2.5 py-0.5 text-caption-2-semibold',
                        STATUS_META[detail.status].badge,
                      )}
                    >
                      {tr(STATUS_META[detail.status].labelZh, STATUS_META[detail.status].labelEn)}
                    </span>
                    <span className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2.5 py-0.5 text-caption-2-medium text-text-secondary">
                      {tr(RELATION_LABEL[detail.relation_kind][0], RELATION_LABEL[detail.relation_kind][1])}
                    </span>
                    <span className="tabular-nums text-caption-2-regular text-text-tertiary">
                      {tr(
                        `待审 ${detail.counts.pending} · 已采纳 ${detail.counts.accepted} · 已反驳 ${detail.counts.rebutted}`,
                        `Pending ${detail.counts.pending} · Adopted ${detail.counts.accepted} · Rebutted ${detail.counts.rebutted}`,
                      )}
                    </span>
                  </div>

                  <h2 className="mt-2.5 text-[18px] font-semibold tracking-tight text-text-primary">
                    {detail.title || tr('探索回合', 'Exploration Round')}
                  </h2>
                  {detail.question && (
                    <p className="mt-1.5 text-body-2-regular leading-relaxed text-text-secondary">
                      {detail.question}
                    </p>
                  )}

                  {detail.parent_uris.length > 0 && (
                    <div className="mt-3 flex flex-wrap items-center gap-1.5">
                      <span className="text-caption-2-medium text-text-tertiary">
                        {tr('关联上文：', 'Anchored to: ')}
                      </span>
                      {detail.parent_uris.map((uri) => {
                        const friendly = resolveUriLabel(uri);
                        return (
                          <button
                            key={uri}
                            type="button"
                            title={friendly}
                            onClick={() => onNavigateRsUri(uri)}
                            className="inline-flex max-w-[260px] cursor-pointer items-center gap-1 rounded-lg border border-accent-200/70 bg-accent-50/80 px-2.5 py-0.5 text-caption-2-medium text-accent-700 hover:bg-accent-100 dark:hover:bg-accent-900/60 dark:border-accent-800/60 dark:bg-accent-950/60 dark:text-accent-300"
                          >
                            <RiLinkM className="size-3 shrink-0" />
                            <span className="truncate">{friendly}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      onPinToFocus(
                        buildRsUri(projectSlug, 'thread', detail.round_id),
                        `${tr('探索', 'Thread')} · ${detail.title || detail.round_id}`,
                        detail.question,
                      )
                    }
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1.5 text-caption-1-medium text-text-secondary hover:bg-[var(--bg-well)] hover:text-accent-600 dark:hover:text-accent-400"
                  >
                    <RiCrosshair2Line className="size-3.5" />
                    <span>{tr('加入焦点', 'Pin')}</span>
                  </button>
                  {detail.last_promote_id && (
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={undoing}
                      icon={<RiArrowGoBackLine className="size-3.5" />}
                      onPress={handleUndoLastPromote}
                    >
                      {tr('撤销上次合入', 'Atomic Undo')}
                    </Button>
                  )}
                  {detail.status !== 'archived' && (
                    <button
                      type="button"
                      onClick={handleArchive}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1.5 text-caption-1-medium text-text-tertiary hover:bg-[var(--bg-well)] hover:text-text-primary"
                    >
                      <RiArchiveLine className="size-3.5" />
                      <span>{tr('归档', 'Archive')}</span>
                    </button>
                  )}
                </div>
              </div>
            </section>

            {/* Sub-Tab Switcher: Proposal Review vs Exploration Notes */}
            <div className="flex items-center justify-between gap-3">
              <SegmentedControl
                ariaLabel={tr('探索内容切换', 'Switch round tab')}
                size="sm"
                value={subTab}
                onChange={setSubTab}
                options={[
                  {
                    id: 'proposal',
                    label: `${tr('审阅提案', 'Proposal Review')} (${detail.proposal?.items.length ?? 0})`,
                    icon: <RiCheckLine className="size-3.5" />,
                  },
                  {
                    id: 'notes',
                    label: tr('探索全文', 'Draft Notes'),
                    icon: <RiFileTextLine className="size-3.5" />,
                  },
                ]}
              />

              {selectedEntries.length > 0 && subTab === 'proposal' && (
                <div className="flex items-center gap-2">
                  <span className="text-caption-1-medium text-text-secondary">
                    {tr(`已选 ${selectedEntries.length} 项决策`, `${selectedEntries.length} decision(s) staged`)}
                  </span>
                  <Button
                    variant="primary"
                    size="sm"
                    loading={submittingReview}
                    onPress={() => handleSubmitReview(false)}
                  >
                    {tr('确认提交审阅', 'Commit Review')}
                  </Button>
                </div>
              )}
            </div>

            {/* Drift Conflict Recovery Notice */}
            {driftConflict && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-amber-50 px-4 py-3 text-caption-1-medium text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
                <div className="flex items-center gap-2">
                  <RiAlertLine className="size-4 shrink-0" />
                  <span>{driftConflict}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Button variant="secondary" size="sm" onPress={onMutated}>
                    {tr('刷新核对', 'Refresh')}
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    loading={submittingReview}
                    onPress={() => handleSubmitReview(true)}
                  >
                    {tr('忽略冲突强制合入', 'Force Promote')}
                  </Button>
                </div>
              </div>
            )}

            {/* Proposal Atomic Review Cards */}
            {subTab === 'proposal' ? (
              !detail.proposal || detail.proposal.items.length === 0 ? (
                <div className="studio-card p-8 text-center text-caption-1-regular text-text-tertiary">
                  {tr(
                    '本轮尚未提交结构化合入提案。你可以先查看「探索全文」，或让外部助手将核验结论整理为提案后提交审阅。',
                    'No structured proposal submitted yet. Check Draft Notes or ask your external agent to package findings into an atomic proposal.',
                  )}
                </div>
              ) : (
                <div className="space-y-3.5">
                  {detail.proposal.summary && (
                    <div className="studio-well px-4 py-3 text-body-2-regular leading-relaxed text-text-secondary">
                      <span className="font-semibold text-text-primary">
                        {tr('本轮提案总览：', 'Proposal Summary: ')}
                      </span>
                      {detail.proposal.summary}
                    </div>
                  )}

                  {detail.proposal.items.map((item) => {
                    const draft = decisions[item.item_id];
                    const isPending = item.status === 'pending';
                    const isHighlighted = highlightedItemId === item.item_id;
                    const itemUri = buildRsUri(projectSlug, 'thread', detail.round_id, {
                      fragment: `item=${item.item_id}`,
                    });
                    const opPair = OP_LABELS[item.op];
                    const opLabel = opPair ? tr(opPair[0], opPair[1]) : item.op;
                    const opStripe =
                      item.op === 'challenge_belief'
                        ? 'bg-rose-500 dark:bg-rose-400'
                        : item.op === 'propose_model_revision'
                          ? 'bg-violet-500 dark:bg-violet-400'
                          : item.op === 'add_source' || item.op === 'attach_evidence_to_belief'
                            ? 'bg-emerald-500 dark:bg-emerald-400'
                            : 'bg-accent-600 dark:bg-accent-400';

                    return (
                      <article
                        key={item.item_id}
                        className={cx(
                          'studio-card relative overflow-hidden p-5 ps-6 transition-all',
                          isHighlighted && 'ring-2 ring-accent-500/70',
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cx('absolute inset-y-3.5 start-0 w-[3.5px] rounded-e-full', opStripe)}
                        />
                        <div>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2.5 py-0.5 text-caption-2-semibold text-text-primary">
                                {opLabel}
                              </span>
                              {item.status === 'accepted' && (
                                <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-caption-2-semibold text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300">
                                  {tr('已采纳合入', 'Adopted')}
                                </span>
                              )}
                              {item.status === 'rejected' && (
                                <span className="rounded-full bg-background-secondary-default px-2.5 py-0.5 text-caption-2-medium text-text-tertiary">
                                  {tr('已忽略', 'Dismissed')}
                                </span>
                              )}
                              {item.status === 'rebutted' && (
                                <span className="rounded-full bg-rose-100 px-2.5 py-0.5 text-caption-2-semibold text-rose-700 dark:bg-rose-950/70 dark:text-rose-300">
                                  {tr('已反驳追问', 'Rebutted')}
                                </span>
                              )}
                            </div>

                            {item.rebuttal_annotation_id && (
                              <button
                                type="button"
                                onClick={() =>
                                  onNavigateRsUri(
                                    buildRsUri(projectSlug, 'annotation', item.rebuttal_annotation_id!),
                                  )
                                }
                                className="inline-flex cursor-pointer items-center gap-1 text-caption-2-semibold text-rose-700 hover:underline dark:text-rose-300"
                              >
                                <RiChatQuoteLine className="size-3.5" />
                                <span>{tr('查看我的反驳批注', 'View My Rebuttal Note')}</span>
                              </button>
                            )}
                          </div>

                          <h3 className="mt-2.5 text-[15px] font-semibold text-text-primary">
                            {item.title || opLabel}
                          </h3>
                          {item.summary && (
                            <p className="mt-1.5 text-body-2-regular leading-relaxed text-text-secondary">
                              {item.summary}
                            </p>
                          )}

                          {/* Structured Payload Preview */}
                          <ProposalPayloadPreview
                            projectSlug={projectSlug}
                            roundId={detail.round_id}
                            item={item}
                            beliefsById={beliefsById}
                            resolveSourceLabel={resolveSourceLabel}
                            onNavigateRsUri={onNavigateRsUri}
                            onOpenSourceRef={onOpenSourceRef}
                          />

                          {/* Pending Decision Controls */}
                          {isPending && detail.status !== 'archived' && (
                            <div className="mt-4 border-t border-separator-border/60 pt-3">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    aria-pressed={draft?.action === 'accept'}
                                    onClick={() => setItemDecision(item, 'accept')}
                                    className={cx(
                                      'inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-caption-1-semibold transition-all',
                                      draft?.action === 'accept'
                                        ? 'bg-emerald-700 text-white shadow-xs'
                                        : 'bg-background-secondary-default text-text-primary hover:bg-emerald-50 hover:text-emerald-700 dark:hover:bg-emerald-950/60',
                                    )}
                                  >
                                    <RiCheckLine className="size-3.5" />
                                    <span>{tr('采纳', 'Adopt')}</span>
                                  </button>
                                  <button
                                    type="button"
                                    aria-pressed={draft?.action === 'reject'}
                                    onClick={() => setItemDecision(item, 'reject')}
                                    className={cx(
                                      'inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-caption-1-semibold transition-all',
                                      draft?.action === 'reject'
                                        ? 'bg-neutral-800 text-white dark:bg-neutral-200 dark:text-neutral-900'
                                        : 'bg-background-secondary-default text-text-secondary hover:text-text-primary',
                                    )}
                                  >
                                    <RiCloseLine className="size-3.5" />
                                    <span>{tr('忽略', 'Dismiss')}</span>
                                  </button>
                                  <button
                                    type="button"
                                    aria-pressed={draft?.action === 'rebut'}
                                    onClick={() => setItemDecision(item, 'rebut')}
                                    className={cx(
                                      'inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-caption-1-semibold transition-all',
                                      draft?.action === 'rebut'
                                        ? 'bg-rose-600 text-white shadow-xs'
                                        : 'bg-background-secondary-default text-text-secondary hover:bg-rose-50 hover:text-rose-700 dark:hover:bg-rose-950/60',
                                    )}
                                  >
                                    <RiReplyLine className="size-3.5" />
                                    <span>{tr('不同意 / 追问', 'Rebut / Follow Up')}</span>
                                  </button>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => onAnnotateTarget(itemUri, item.title || tr('提案条目', 'Proposal Item'), item.summary)}
                                  className="inline-flex cursor-pointer items-center gap-1 text-caption-2-medium text-text-tertiary hover:text-text-primary"
                                >
                                  <RiChatQuoteLine className="size-3.5" />
                                  <span>{tr('留页边批注', 'Add Margin Note')}</span>
                                </button>
                              </div>

                              {/* Human Sovereignty Inline Editor for Accept on propose_belief */}
                              {draft?.action === 'accept' && item.op === 'propose_belief' && (
                                <div className="mt-3 space-y-2.5 rounded-xl bg-emerald-50/60 p-3.5 dark:bg-emerald-950/30">
                                  <div className="text-caption-2-semibold text-emerald-800 dark:text-emerald-200">
                                    {tr(
                                      '用你的话确认这条新认知（可改写后入账）',
                                      'Confirm or rewrite this belief in your own words before promoting',
                                    )}
                                  </div>
                                  <div className="flex flex-wrap gap-1.5">
                                    {(
                                      [
                                        ['my_call', tr('我的判断', 'My Call')],
                                        ['hunch', tr('我的怀疑', 'Hunch')],
                                        ['open_question', tr('待补空白', 'Open Question')],
                                      ] as const
                                    ).map(([k, lbl]) => (
                                      <button
                                        key={k}
                                        type="button"
                                        aria-pressed={draft.overrideKind === k}
                                        onClick={() => patchItemDraft(item.item_id, { overrideKind: k })}
                                        className={cx(
                                          'cursor-pointer rounded-lg px-2.5 py-1 text-caption-2-semibold',
                                          draft.overrideKind === k
                                            ? 'bg-emerald-700 text-white'
                                            : 'bg-background-inner-default text-text-secondary',
                                        )}
                                      >
                                        {lbl}
                                      </button>
                                    ))}
                                  </div>
                                  <input
                                    type="text"
                                    value={draft.overrideTitle}
                                    onChange={(e) =>
                                      patchItemDraft(item.item_id, { overrideTitle: e.target.value })
                                    }
                                    placeholder={tr('一句话标题', 'Headline')}
                                    className="w-full rounded-xl border border-border-button-default bg-background-inner-default px-3 py-1.5 text-body-2-regular text-text-primary focus:border-accent-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
                                  />
                                  <textarea
                                    rows={2}
                                    value={draft.overrideStatement}
                                    onChange={(e) =>
                                      patchItemDraft(item.item_id, { overrideStatement: e.target.value })
                                    }
                                    placeholder={tr('你的判断正文', 'Your belief statement')}
                                    className="w-full rounded-xl border border-border-button-default bg-background-inner-default px-3 py-1.5 text-body-2-regular text-text-primary focus:border-accent-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
                                  />
                                </div>
                              )}

                              {/* Human Sovereignty Inline Editor for Accept on challenge_belief */}
                              {draft?.action === 'accept' && item.op === 'challenge_belief' && (
                                <div className="mt-3 space-y-2.5 rounded-xl bg-amber-50/70 p-3.5 dark:bg-amber-950/30">
                                  <label className="flex cursor-pointer items-center gap-2 text-caption-1-semibold text-amber-900 dark:text-amber-200">
                                    <input
                                      type="checkbox"
                                      checked={draft.reviseOldBelief}
                                      onChange={(e) =>
                                        patchItemDraft(item.item_id, { reviseOldBelief: e.target.checked })
                                      }
                                      className="size-4 rounded accent-accent-600"
                                    />
                                    <span>
                                      {tr(
                                        '同时用我亲笔确认的新措辞修正原判断（旧判断保留在演变链中）',
                                        'Also revise the original belief in my own words (prior version preserved)',
                                      )}
                                    </span>
                                  </label>
                                  {draft.reviseOldBelief && (
                                    <div className="space-y-2 pt-1">
                                      <input
                                        type="text"
                                        value={draft.overrideTitle}
                                        onChange={(e) =>
                                          patchItemDraft(item.item_id, { overrideTitle: e.target.value })
                                        }
                                        placeholder={tr('新判断标题', 'Revised headline')}
                                        className="w-full rounded-xl border border-border-button-default bg-background-inner-default px-3 py-1.5 text-body-2-regular text-text-primary focus:border-accent-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
                                      />
                                      <textarea
                                        rows={2}
                                        value={draft.overrideStatement}
                                        onChange={(e) =>
                                          patchItemDraft(item.item_id, { overrideStatement: e.target.value })
                                        }
                                        placeholder={tr('请亲笔写下修正后的判断正文', 'Write your revised belief statement')}
                                        className="w-full rounded-xl border border-border-button-default bg-background-inner-default px-3 py-1.5 text-body-2-regular text-text-primary focus:border-accent-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
                                      />
                                      <input
                                        type="text"
                                        value={draft.overrideRevisionNote}
                                        onChange={(e) =>
                                          patchItemDraft(item.item_id, {
                                            overrideRevisionNote: e.target.value,
                                          })
                                        }
                                        placeholder={tr('修正原因（可选）', 'Revision rationale (optional)')}
                                        className="w-full rounded-xl border border-border-button-default bg-background-inner-default px-3 py-1.5 text-body-2-regular text-text-primary focus:border-accent-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
                                      />
                                    </div>
                                  )}
                                </div>
                              )}

                              {/* Inline Rebuttal Box */}
                              {draft?.action === 'rebut' && (
                                <div className="mt-3 rounded-xl bg-rose-50/70 p-3.5 dark:bg-rose-950/30">
                                  <div className="text-caption-2-semibold text-rose-800 dark:text-rose-200">
                                    {tr(
                                      '写下你的反驳或追问（提交后将直接转为活跃批注进入下一轮焦点）',
                                      'Write your rebuttal or follow-up (automatically converts to an active margin note)',
                                    )}
                                  </div>
                                  <textarea
                                    rows={2}
                                    value={draft.rebuttalText}
                                    onChange={(e) =>
                                      patchItemDraft(item.item_id, { rebuttalText: e.target.value })
                                    }
                                    placeholder={tr(
                                      '例如：这里没有考虑海外二供降价，请补充毛利率压力测算',
                                      'e.g., This ignores prompt-caching cost savings — re-run margin sensitivity',
                                    )}
                                    className="mt-2 w-full rounded-xl border border-rose-200 bg-background-inner-default px-3 py-2 text-body-2-regular text-text-primary focus:border-rose-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25 dark:border-rose-900"
                                  />
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )
            ) : (
              /* Exploration Notes Markdown Reader with Symmetric rs:// Pills */
              <div className="studio-card px-7 py-6 sm:px-9 sm:py-8">
                {detail.notes ? (
                  <div className="studio-prose">
                    <ReactMarkdown
                      remarkPlugins={[[remarkGfm, { singleTilde: false }]]}
                      urlTransform={(url) => (url.startsWith('rs://') ? url : defaultUrlTransform(url))}
                      components={{
                        p: ({ children }) => <p>{renderRichChildren(children)}</p>,
                        li: ({ children }) => <li>{renderRichChildren(children)}</li>,
                        td: ({ children }) => <td>{renderRichChildren(children)}</td>,
                        a: ({ href, children }) => {
                          if (href && href.startsWith('rs://')) {
                            return (
                              <button
                                type="button"
                                onClick={() => onNavigateRsUri(href)}
                                className="mx-0.5 inline-flex cursor-pointer items-center gap-1 rounded-full bg-accent-50 px-2.5 py-0.5 text-[12.5px] font-medium text-accent-700 hover:bg-accent-100 dark:hover:bg-accent-900/60 dark:bg-accent-950/70 dark:text-accent-300"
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
                      {escapeApproxTildes(detail.notes)}
                    </ReactMarkdown>
                  </div>
                ) : (
                  <div className="py-8 text-center text-caption-1-regular text-text-tertiary">
                    {tr('本轮探索暂未写入长文笔记。', 'No long-form draft notes written for this round yet.')}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* New Exploration Round Modal */}
      <StudioDialog
        open={newOpen}
        onClose={() => setNewOpen(false)}
        title={tr('开启新一轮探索', 'Open Exploration Round')}
        subtitle={tr(
          '所有中间草稿与候选结论均在隔离区推进，经你审阅后才升级入主线',
          'Draft notes and proposals stay isolated until you selectively adopt them',
        )}
      >
        <div className="space-y-3.5">
          <div>
            <label className="block text-caption-1-medium text-text-secondary">
              {tr('与现有研究的关系', 'Relation to Existing Thesis')}
            </label>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {(['opens', 'supports', 'drills_into', 'challenges'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  aria-pressed={newRelation === r}
                  onClick={() => setNewRelation(r)}
                  className={cx(
                    'cursor-pointer rounded-xl px-3 py-1.5 text-caption-1-medium',
                    newRelation === r
                      ? 'bg-accent-100 font-semibold text-accent-700 dark:bg-accent-950 dark:text-accent-300'
                      : 'bg-background-secondary-default text-text-secondary',
                  )}
                >
                  {tr(RELATION_LABEL[r][0], RELATION_LABEL[r][1])}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-caption-1-medium text-text-secondary">
              {tr('本轮主题', 'Round Title')}
            </label>
            <input
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder={tr(
                '例如：核查 AEC 铜缆对 PCIe Retimer 用量的替代边界',
                'e.g., Stress-test AWS Trainium2 inference cost savings vs. GPU cluster lease',
              )}
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
            />
          </div>

          <div>
            <label className="block text-caption-1-medium text-text-secondary">
              {tr('具体要弄清的问题', 'Specific Research Question')}
            </label>
            <textarea
              rows={3}
              value={newQuestion}
              onChange={(e) => setNewQuestion(e.target.value)}
              placeholder={tr('写清想验证的事实、数据口径或分歧点', 'Specify the facts, definitions, or debate to investigate')}
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular leading-relaxed text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
            />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" onPress={() => setNewOpen(false)}>
              {tr('取消', 'Cancel')}
            </Button>
            <Button variant="primary" loading={creating} onPress={handleCreateThread}>
              {tr('创建回合', 'Create Round')}
            </Button>
          </div>
        </div>
      </StudioDialog>
    </div>
  );
}

function ProposalPayloadPreview({
  projectSlug,
  roundId,
  item,
  beliefsById,
  resolveSourceLabel,
  onNavigateRsUri,
  onOpenSourceRef,
}: {
  projectSlug: string;
  roundId: string;
  item: ProposalItem;
  beliefsById: Map<string, BeliefItem>;
  resolveSourceLabel: (rawRef: string) => string;
  onNavigateRsUri: (uri: string) => void;
  onOpenSourceRef: (ref: string) => void;
}) {
  const { tr } = useI18n();
  const [diffOpen, setDiffOpen] = useState(false);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffScenario, setDiffScenario] = useState('base');
  const [diffData, setDiffData] = useState<ModelDiffResult | null>(null);
  const [diffError, setDiffError] = useState<string | null>(null);
  const p = item.payload ?? {};

  if (item.op === 'challenge_belief' || item.op === 'attach_evidence_to_belief') {
    const bid = typeof p.belief_id === 'string' ? p.belief_id : '';
    const target = bid ? beliefsById.get(bid) : undefined;
    const refs = Array.isArray(p.source_refs) ? p.source_refs : [];
    return (
      <div className="mt-3 space-y-2 rounded-xl bg-background-secondary-default/65 p-3.5 text-caption-1-regular">
        {bid && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-text-tertiary">{tr('目标判断：', 'Target Belief: ')}</span>
            <button
              type="button"
              onClick={() => onNavigateRsUri(buildRsUri(projectSlug, 'belief', bid))}
              className="inline-flex cursor-pointer items-center gap-1 font-semibold text-accent-700 hover:underline dark:text-accent-300"
            >
              <RiLinkM className="size-3" />
              <span>{target?.title || bid}</span>
            </button>
          </div>
        )}
        {typeof p.counter_evidence === 'string' && p.counter_evidence && (
          <p className="leading-relaxed text-rose-800 dark:text-rose-200">{p.counter_evidence}</p>
        )}
        {typeof p.suggested_statement === 'string' && p.suggested_statement && (
          <div className="rounded-lg bg-background-inner-default px-3 py-2 text-text-secondary">
            <span className="font-semibold text-text-primary">
              {tr('参考替代措辞：', 'Suggested Alternative Wording: ')}
            </span>
            {p.suggested_statement}
          </div>
        )}
        {refs.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {refs.map((r, i) => {
              const raw = typeof r === 'string' ? r.replace(/^@?source:/, '') : String(r);
              const friendly = resolveSourceLabel(raw);
              return (
                <button
                  key={i}
                  type="button"
                  title={friendly}
                  onClick={() => onOpenSourceRef(raw)}
                  className="inline-flex max-w-[260px] cursor-pointer items-center gap-1 rounded-md bg-background-inner-default px-2 py-0.5 text-caption-2-medium text-text-secondary hover:text-accent-600"
                >
                  <RiFileTextLine className="size-3 shrink-0" />
                  <span className="truncate">{friendly}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  if (item.op === 'propose_belief') {
    return (
      <div className="mt-3 space-y-1.5 rounded-xl bg-background-secondary-default/65 p-3.5 text-caption-1-regular text-text-secondary">
        {typeof p.statement === 'string' && p.statement && (
          <p className="leading-relaxed text-text-primary">{p.statement}</p>
        )}
        {typeof p.reasoning === 'string' && p.reasoning && (
          <p>
            <strong className="text-text-primary">{tr('依据：', 'Reasoning: ')}</strong>
            {p.reasoning}
          </p>
        )}
        {typeof p.falsifier === 'string' && p.falsifier && (
          <p>
            <strong className="text-text-primary">{tr('证伪条件：', 'Falsifier: ')}</strong>
            {p.falsifier}
          </p>
        )}
      </div>
    );
  }

  if (item.op === 'add_source') {
    const anchors = Array.isArray(p.anchors) ? (p.anchors as Array<Record<string, unknown>>) : [];
    return (
      <div className="mt-3 space-y-1.5 rounded-xl bg-background-secondary-default/65 p-3.5 text-caption-1-regular text-text-secondary">
        <div className="font-semibold text-text-primary">
          {String(p.title || p.source_id || tr('新来源', 'New Source'))}
        </div>
        {anchors.slice(0, 3).map((anc, i) => (
          <div key={i} className="border-s-2 border-accent-500/40 ps-2.5">
            <span className="font-medium text-text-primary">
              {String(anc.label || tr('摘录', 'Excerpt'))}:{' '}
            </span>
            <span>“{String(anc.quote || '')}”</span>
          </div>
        ))}
      </div>
    );
  }

  if (item.op === 'upsert_document') {
    const md = typeof p.markdown === 'string' ? p.markdown : '';
    const isLong = md.length > 260 || md.split('\n').length > 4;
    return (
      <div className="mt-3 rounded-xl bg-background-secondary-default/65 p-3.5 text-caption-1-regular text-text-secondary">
        <div className="mb-1 text-[11px] font-semibold text-text-primary">
          {p.mode === 'append' ? tr('追加文稿段落', 'Append Memo Section') : tr('更新研究文稿', 'Update Research Memo')}
        </div>
        {isLong ? (
          <details className="studio-disclosure">
            <summary className="text-caption-1-medium text-accent-700 hover:underline dark:text-accent-300">
              <span>{tr(`展开查看完整提案正文（${md.length} 字）`, `Expand full proposal text (${md.length} chars)`)}</span>
            </summary>
            <div className="mt-2 max-h-[320px] overflow-y-auto whitespace-pre-wrap rounded-lg bg-background-inner-default p-3 leading-relaxed text-text-primary">
              {md}
            </div>
          </details>
        ) : (
          <p className="whitespace-pre-wrap leading-relaxed text-text-primary">{md}</p>
        )}
      </div>
    );
  }

  if (item.op === 'upsert_table' || item.op === 'upsert_chart') {
    const title =
      typeof p.metadata === 'object' && p.metadata && 'title' in p.metadata
        ? String((p.metadata as Record<string, unknown>).title || '')
        : typeof p.spec === 'object' && p.spec && 'title' in p.spec
          ? String((p.spec as Record<string, unknown>).title || '')
          : '';
    const rawPreview =
      item.op === 'upsert_table'
        ? String(p.csv || '')
        : JSON.stringify(p.spec ?? {}, null, 2);
    return (
      <div className="mt-3 rounded-xl bg-background-secondary-default/65 p-3.5 text-caption-1-regular text-text-secondary">
        {title && <div className="mb-1 font-semibold text-text-primary">{title}</div>}
        <details className="studio-disclosure">
          <summary className="text-caption-1-medium text-accent-700 hover:underline dark:text-accent-300">
            <span>
              {item.op === 'upsert_table'
                ? tr('展开查看完整表格数据', 'Expand full table CSV')
                : tr('展开查看完整图表定义', 'Expand full chart spec')}
            </span>
          </summary>
          <pre className="mt-2 max-h-[260px] overflow-auto rounded-lg bg-background-inner-default p-3 font-mono text-[11.5px] leading-relaxed text-text-primary">
            {rawPreview}
          </pre>
        </details>
      </div>
    );
  }

  if (item.op === 'address_annotation') {
    const annId = typeof p.annotation_id === 'string' ? p.annotation_id : '';
    return (
      <div className="mt-3 space-y-1.5 rounded-xl bg-background-secondary-default/65 p-3.5 text-caption-1-regular text-text-secondary">
        {annId && (
          <button
            type="button"
            onClick={() => onNavigateRsUri(buildRsUri(projectSlug, 'annotation', annId))}
            className="inline-flex cursor-pointer items-center gap-1 font-semibold text-accent-700 hover:underline dark:text-accent-300"
          >
            <RiChatQuoteLine className="size-3.5" />
            <span>{tr('定位到原批注', 'Jump to Margin Note')}</span>
          </button>
        )}
        {typeof p.response_summary === 'string' && p.response_summary && (
          <p className="leading-relaxed text-text-primary">{p.response_summary}</p>
        )}
      </div>
    );
  }

  if (item.op === 'propose_model_revision') {
    const mid = typeof p.model_id === 'string' ? p.model_id : '';
    const changeSummary = typeof p.change_summary === 'string' ? p.change_summary : '';
    const candidate =
      typeof p.model === 'object' && p.model !== null ? (p.model as Record<string, unknown>) : null;
    const candidateTitle =
      candidate && typeof candidate.title === 'string' ? candidate.title : mid;
    const assumptionCount = Array.isArray(candidate?.assumptions) ? candidate.assumptions.length : 0;
    const nodeCount = Array.isArray(candidate?.nodes) ? candidate.nodes.length : 0;

    const fetchScenarioDiff = async (sid: string) => {
      if (!mid) return;
      setDiffScenario(sid);
      setDiffLoading(true);
      setDiffError(null);
      try {
        const res = await studioApi.diffModel(
          projectSlug,
          mid,
          item.status === 'pending'
            ? { round_id: roundId, item_id: item.item_id, scenario_id: sid }
            : { candidate: candidate ?? {}, scenario_id: sid },
        );
        setDiffData(res);
      } catch (err) {
        setDiffError(friendlyErrorMessage(err));
      } finally {
        setDiffLoading(false);
      }
    };

    const handleToggleDiff = async () => {
      if (diffOpen) {
        setDiffOpen(false);
        return;
      }
      setDiffOpen(true);
      if (diffData || !mid) return;
      await fetchScenarioDiff(diffScenario);
    };

    const scenarioOptions = diffData
      ? [
          { id: 'base', label: tr('基准情景', 'Base') },
          ...diffData.affected_scenarios
            .filter((s) => s.scenario_id !== 'base')
            .map((s) => ({
              id: s.scenario_id,
              label: (s.title || s.scenario_id).split(/[：:]/)[0]?.trim() || s.scenario_id,
            })),
        ]
      : undefined;

    return (
      <div className="mt-3 space-y-2.5 rounded-xl bg-background-secondary-default/65 p-3.5 text-caption-1-regular text-text-secondary">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {mid && (
              <button
                type="button"
                onClick={() => onNavigateRsUri(buildRsUri(projectSlug, 'model', mid))}
                className="inline-flex cursor-pointer items-center gap-1 font-semibold text-accent-700 hover:underline dark:text-accent-300"
              >
                <RiGitBranchLine className="size-3.5" />
                <span>
                  {tr('目标模型：', 'Target Model: ')}
                  {candidateTitle || mid}
                </span>
              </button>
            )}
            <span className="rounded-full bg-background-inner-default px-2 py-0.5 text-[11px] text-text-tertiary">
              {tr(`${assumptionCount} 项假设 · ${nodeCount} 个节点`, `${assumptionCount} assumptions · ${nodeCount} nodes`)}
            </span>
          </div>

          {mid && (
            <Button variant="secondary" size="xs" onPress={handleToggleDiff}>
              {diffOpen
                ? tr('收起沙盘对比', 'Hide Sandbox Diff')
                : tr('查看沙盘结构与结果对比', 'Preview Sandbox Diff')}
            </Button>
          )}
        </div>

        {changeSummary && <p className="leading-relaxed text-text-primary">{changeSummary}</p>}

        {diffOpen && (
          <div className="pt-1">
            {diffLoading ? (
              <div className="rounded-xl bg-background-inner-default py-6 text-center text-caption-1-regular text-text-tertiary">
                {tr('正在同一份底表数据上测算结构与结果差异…', 'Computing same-data structural & output diff…')}
              </div>
            ) : diffError ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50/70 px-3 py-2 text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
                {tr('无法生成沙盘预览：', 'Failed to compute sandbox diff: ')}
                {diffError}
              </div>
            ) : diffData ? (
              <Suspense fallback={null}>
                <ModelDiffPanel
                  diff={diffData}
                  compact
                  scenarioOptions={scenarioOptions}
                  onSelectScenario={(sid) => {
                    if (sid !== diffData.scenario_id) void fetchScenarioDiff(sid);
                  }}
                />
              </Suspense>
            ) : null}
          </div>
        )}
      </div>
    );
  }

  return null;
}
