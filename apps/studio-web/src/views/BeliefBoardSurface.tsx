import { useMemo, useState } from 'react';
import {
  RiAddLine,
  RiAlertLine,
  RiArrowDownSLine,
  RiArrowRightLine,
  RiChatQuoteLine,
  RiCompass3Line,
  RiCrosshair2Line,
  RiDeleteBinLine,
  RiEditLine,
  RiFileTextLine,
  RiGitBranchLine,
  RiHistoryLine,
  RiLinkM,
  RiQuestionLine,
  RiSparkling2Line,
} from '@remixicon/react';
import { cx } from '@/utils/cx';
import { studioApi } from '../api/client';
import type {
  BeliefItem,
  BeliefKind,
  ProjectShow,
  SourceAnchor,
  SourceContent,
  ThreadSummary,
} from '../api/types';
import { BeliefEditorDialog, StanceEditorDialog } from '../components/beliefs/BeliefDialogs';
import { Button, useStudioToast } from '../components/ui';
import {
  BELIEF_EVIDENCE_META as EVIDENCE_META,
  BELIEF_KIND_META as KIND_META,
  CONVICTION_LABEL,
  parseSourceRefLabel,
  type BeliefFilterMode as FilterMode,
} from '../lib/beliefMeta';
import { resolveProjectStance } from '../lib/format';
import { useI18n } from '../lib/i18n';
import { buildRsUri, friendlyErrorMessage } from '../lib/rsLinks';

interface BeliefBoardSurfaceProps {
  projectSlug: string;
  projectData: ProjectShow;
  beliefs: BeliefItem[];
  threads: ThreadSummary[];
  highlightedBeliefId: string | null;
  resolveUriLabel: (uri: string, fallback?: string) => string;
  resolveSourceLabel: (rawRef: string) => string;
  onPinToFocus: (uri: string, label: string, quote?: string) => void;
  onAnnotateTarget: (uri: string, label: string, quote?: string) => void;
  onOpenSourceRef: (ref: string) => void;
  onNavigateRsUri: (uri: string) => void;
  onOpenThread: (roundId: string) => void;
  onOpenCitation?: (source: SourceContent, anchor?: SourceAnchor | null) => void;
  onMutated: () => void;
}

export function BeliefBoardSurface({
  projectSlug,
  projectData,
  beliefs,
  threads,
  highlightedBeliefId,
  resolveUriLabel,
  resolveSourceLabel,
  onPinToFocus,
  onAnnotateTarget,
  onOpenSourceRef,
  onNavigateRsUri,
  onOpenThread,
  onMutated,
}: BeliefBoardSurfaceProps) {
  const { notify } = useStudioToast();
  const { tr } = useI18n();
  const [filter, setFilter] = useState<FilterMode>('active');

  // Create / Edit Belief Modal
  const [editorMode, setEditorMode] = useState<'create' | 'edit' | 'revise' | null>(null);
  const [defaultCreateKind, setDefaultCreateKind] = useState<BeliefKind>('my_call');
  const [editingBelief, setEditingBelief] = useState<BeliefItem | null>(null);

  // Edit Project Stance Modal
  const [stanceOpen, setStanceOpen] = useState(false);

  const byId = useMemo(() => new Map(beliefs.map((b) => [b.belief_id, b])), [beliefs]);

  const activeBeliefs = useMemo(
    () =>
      beliefs
        .filter((b) => !b.is_revised)
        .sort((a, b) => {
          const order: Record<BeliefKind, number> = { my_call: 0, hunch: 1, open_question: 2 };
          return order[a.kind] - order[b.kind] || b.updated_at.localeCompare(a.updated_at);
        }),
    [beliefs],
  );

  const revisedBeliefs = useMemo(
    () => beliefs.filter((b) => b.is_revised).sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
    [beliefs],
  );

  const counts = useMemo(
    () => ({
      active: activeBeliefs.length,
      my_call: activeBeliefs.filter((b) => b.kind === 'my_call').length,
      hunch: activeBeliefs.filter((b) => b.kind === 'hunch').length,
      open_question: activeBeliefs.filter((b) => b.kind === 'open_question').length,
      revised: revisedBeliefs.length,
    }),
    [activeBeliefs, revisedBeliefs],
  );

  const visibleBeliefs = useMemo(() => {
    if (filter === 'active') return activeBeliefs;
    if (filter === 'revised') return revisedBeliefs;
    return activeBeliefs.filter((b) => b.kind === filter);
  }, [activeBeliefs, revisedBeliefs, filter]);

  const pendingThreads = useMemo(
    () => threads.filter((t) => t.status === 'ready_for_review' && t.counts.pending > 0),
    [threads],
  );

  const getAncestors = (belief: BeliefItem): BeliefItem[] => {
    const chain: BeliefItem[] = [];
    const seen = new Set<string>([belief.belief_id]);
    let cursor = belief.supersedes;
    while (cursor && !seen.has(cursor)) {
      const prev = byId.get(cursor);
      if (!prev) break;
      chain.push(prev);
      seen.add(cursor);
      cursor = prev.supersedes;
    }
    return chain;
  };

  const stanceObj =
    typeof projectData.project.stance === 'object' && projectData.project.stance !== null
      ? projectData.project.stance
      : null;

  const parsedStance = resolveProjectStance(
    projectData.project.stance,
    projectData.project.summary,
  );
  const resolvedStanceDir = parsedStance.direction;
  const resolvedStanceThesis = parsedStance.thesis;

  const openStanceEditor = () => setStanceOpen(true);

  const openCreateModal = (defaultKind: BeliefKind = 'my_call') => {
    setDefaultCreateKind(defaultKind);
    setEditingBelief(null);
    setEditorMode('create');
  };

  const openEditModal = (belief: BeliefItem) => {
    setEditingBelief(belief);
    setEditorMode('edit');
  };

  const openReviseModal = (belief: BeliefItem) => {
    setEditingBelief(belief);
    setEditorMode('revise');
  };

  const handleDeleteBelief = async (belief: BeliefItem) => {
    try {
      await studioApi.deleteBelief(projectSlug, belief.belief_id, belief.etag);
      notify(tr('已删除该条目', 'Belief deleted'));
      onMutated();
    } catch (err) {
      notify(friendlyErrorMessage(err), 'error');
    }
  };

  const totalPendingItems = pendingThreads.reduce((sum, t) => sum + t.counts.pending, 0);

  return (
    <div className="studio-scroll h-full overflow-y-auto px-6 pt-5 pb-8">
      <div className="mx-auto max-w-[1060px] space-y-5">
        {/* Pending Review Alert Banner */}
        {pendingThreads.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-accent-200/80 bg-accent-50/85 px-4 py-3 shadow-2xs dark:border-accent-800/60 dark:bg-accent-950/55">
            <div className="flex items-center gap-2.5 text-body-2-medium text-accent-900 dark:text-accent-100">
              <span className="flex size-2 rounded-full bg-accent-600 dark:bg-accent-400" />
              <span>
                {tr(
                  `有 ${pendingThreads.length} 轮研究探索待审阅，共 ${totalPendingItems} 条建议等待你决定采纳、忽略或反驳`,
                  `${pendingThreads.length} exploration ${pendingThreads.length === 1 ? 'round' : 'rounds'} ready for review (${totalPendingItems} proposal ${totalPendingItems === 1 ? 'item' : 'items'} awaiting your decision)`,
                )}
              </span>
            </div>
            <Button
              variant="primary"
              size="sm"
              icon={<RiArrowRightLine className="size-3.5" />}
              onPress={() => onOpenThread(pendingThreads[0]!.round_id)}
            >
              {tr('前往审阅', 'Review Now')}
            </Button>
          </div>
        )}

        {/* Core Stance Hero Card */}
        <section aria-label={tr('核心立场', 'Core Stance')} className="studio-card-hero relative overflow-hidden p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] font-semibold tracking-widest uppercase text-accent-700 dark:text-accent-300">
                <RiCompass3Line className="size-4" />
                <span>{tr('核心投资立场', 'Core Thesis')}</span>
              </span>
              {resolvedStanceDir && (
                <span className="rounded-md border border-accent-300/70 bg-accent-100/85 px-2.5 py-0.5 text-caption-2-semibold text-accent-900 dark:border-accent-800/70 dark:bg-accent-950 dark:text-accent-200">
                  {String(resolvedStanceDir)}
                </span>
              )}
              {stanceObj?.conviction && (
                <span className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2.5 py-0.5 text-caption-2-medium text-text-secondary">
                  {String(stanceObj.conviction)}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2.5">
              {/* Epistemic Ledger Telemetry Pills */}
              <div className="hidden items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)]/80 px-2.5 py-1 font-mono text-[10.5px] text-text-secondary md:inline-flex">
                <span className="inline-flex items-center gap-1">
                  <span className="size-1.5 rounded-full bg-accent-600 dark:bg-accent-400" />
                  {counts.my_call} {tr('判断', counts.my_call === 1 ? 'Call' : 'Calls')}
                </span>
                <span className="text-text-tertiary">·</span>
                <span className="inline-flex items-center gap-1">
                  <span className="size-1.5 rounded-full bg-violet-500" />
                  {counts.hunch} {tr('怀疑', counts.hunch === 1 ? 'Hunch' : 'Hunches')}
                </span>
                <span className="text-text-tertiary">·</span>
                <span className="inline-flex items-center gap-1">
                  <span className="size-1.5 rounded-full bg-amber-500" />
                  {counts.open_question} {tr('空白', counts.open_question === 1 ? 'Gap' : 'Gaps')}
                </span>
              </div>

              <button
                type="button"
                onClick={openStanceEditor}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-caption-1-medium text-text-secondary shadow-2xs transition-colors hover:bg-[var(--bg-well)] hover:text-text-primary"
              >
                <RiEditLine className="size-3.5" />
                <span>{tr('更新立场', 'Update Stance')}</span>
              </button>
            </div>
          </div>

          <p className="mt-3.5 font-editorial text-[1.14rem] leading-[1.6] font-normal text-text-primary">
            {resolvedStanceThesis ||
              tr(
                '尚未写下核心判断，点击右上角「更新立场」记录你此刻的观点。',
                'No core thesis recorded yet. Click "Update Stance" to capture your current call.',
              )}
          </p>

          {stanceObj?.falsifier && (
            <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-300/60 bg-[var(--assumption-soft)] px-3.5 py-2.5 text-caption-1-regular text-text-secondary dark:border-amber-800/50">
              <RiAlertLine className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-400" />
              <div>
                <span className="font-mono text-[10.5px] font-semibold tracking-wider uppercase text-amber-800 dark:text-amber-300">
                  {tr('关键证伪边界 · ', 'KEY FALSIFIER · ')}
                </span>
                <span className="text-text-primary/90">{String(stanceObj.falsifier)}</span>
              </div>
            </div>
          )}
        </section>

        {/* Filter & Action Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-well)] p-1">
            {(
              [
                ['active', tr('全部活跃', 'Active'), counts.active],
                ['my_call', tr('我的判断', 'My Calls'), counts.my_call],
                ['hunch', tr('我的怀疑', 'Hunches'), counts.hunch],
                ['open_question', tr('待补空白', 'Open Questions'), counts.open_question],
                ['revised', tr('演变记录', 'Revisions'), counts.revised],
              ] as const
            ).map(([id, label, count]) => (
              <button
                key={id}
                type="button"
                aria-pressed={filter === id}
                onClick={() => setFilter(id)}
                className={cx(
                  'inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-caption-1-medium transition-all',
                  filter === id
                    ? 'bg-[var(--bg-surface)] font-semibold text-text-primary shadow-card ring-1 ring-[var(--border-card)]'
                    : 'text-text-secondary hover:text-text-primary',
                )}
              >
                <span>{label}</span>
                <span
                  className={cx(
                    'tabular-nums rounded-full px-1.5 py-0 text-[10.5px]',
                    filter === id ? 'bg-accent-100/80 text-accent-700 dark:bg-accent-950 dark:text-accent-300' : 'text-text-tertiary',
                  )}
                >
                  {count}
                </span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              icon={<RiQuestionLine className="size-3.5" />}
              onPress={() => openCreateModal('open_question')}
            >
              {tr('记空白问题', 'Log Question')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              icon={<RiAddLine className="size-3.5" />}
              onPress={() => openCreateModal('my_call')}
            >
              {tr('记下判断 / 怀疑', 'Log Call / Hunch')}
            </Button>
          </div>
        </div>

        {/* Beliefs Grid / Feed */}
        {visibleBeliefs.length === 0 ? (
          <div className="studio-card px-6 py-12 text-center">
            <RiSparkling2Line className="mx-auto size-7 text-accent-500" />
            <h2 className="mt-3 text-body-semibold text-text-primary">
              {filter === 'revised'
                ? tr('暂无已修正的历史判断', 'No superseded beliefs yet')
                : tr('先把你此刻的真实想法落在这里', 'Record what you believe right now, first')}
            </h2>
            <p className="mx-auto mt-1.5 max-w-[440px] text-caption-1-regular leading-relaxed text-text-secondary">
              {filter === 'revised'
                ? tr(
                    '当你基于新证据点击某条判断的「修正想法」时，旧看法会自动沉淀在这里，留下完整的复盘轨迹。',
                    'When you revise a belief on new evidence, the prior version is preserved here as an immutable audit trail.',
                  )
                : tr(
                    '无论是你笃定的核心判断、隐约觉得不对劲的怀疑，还是尚待查证的关键空白，都可以先写下来，外部助手会自动围绕你的想法展开核验。',
                    'Record your high-conviction calls, nagging hunches, and open gaps. External agents read this ledger to target verification.',
                  )}
            </p>
            {filter !== 'revised' && (
              <div className="mt-4 flex justify-center gap-2">
                <Button variant="primary" size="sm" onPress={() => openCreateModal('my_call')}>
                  {tr('写第一条判断', 'Write First Call')}
                </Button>
                <Button variant="secondary" size="sm" onPress={() => openCreateModal('hunch')}>
                  {tr('记一条怀疑', 'Log a Hunch')}
                </Button>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3.5">
            {visibleBeliefs.map((belief, bIdx) => {
              const kMeta = KIND_META[belief.kind];
              const eMeta = EVIDENCE_META[belief.evidence_status];
              const ancestors = getAncestors(belief);
              const successor = belief.superseded_by ? byId.get(belief.superseded_by) : null;
              const beliefUri = buildRsUri(projectSlug, 'belief', belief.belief_id);
              const isHighlighted = highlightedBeliefId === belief.belief_id;
              const inChain = Boolean(belief.supersedes || belief.superseded_by);
              const stripeClass =
                belief.evidence_status === 'contested'
                  ? 'bg-rose-500 dark:bg-rose-400'
                  : kMeta.stripe;

              return (
                <article
                  key={belief.belief_id}
                  id={`belief-${belief.belief_id}`}
                  className={cx(
                    'studio-card relative overflow-hidden p-5 ps-6 transition-all',
                    belief.kind === 'open_question' && 'border-dashed',
                    isHighlighted && 'ring-2 ring-accent-500/70',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cx('absolute inset-y-3.5 start-0 w-[3.5px] rounded-e-full', stripeClass)}
                  />
                  <div>
                    {/* Top Meta Strip: Ledger Index + Subjective Stance vs Objective Evidence */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="tabular-nums font-mono text-[11px] font-semibold text-text-tertiary">
                          #{String(bIdx + 1).padStart(2, '0')}
                        </span>
                        <span className={cx('rounded-md px-2 py-0.5 text-caption-2-semibold', kMeta.badge)}>
                          {tr(kMeta.labelZh, kMeta.labelEn)}
                        </span>
                        {belief.conviction && (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2.5 py-0.5 text-caption-2-medium text-text-secondary">
                            <span className="inline-flex items-center gap-0.5" aria-hidden="true">
                              {[0, 1, 2].map((barIdx) => {
                                const level = belief.conviction === 'high' ? 3 : belief.conviction === 'medium' ? 2 : 1;
                                return (
                                  <span
                                    key={barIdx}
                                    className={cx(
                                      'h-2 w-1 rounded-[1px]',
                                      barIdx < level ? 'bg-accent-600 dark:bg-accent-400' : 'bg-neutral-300 dark:bg-neutral-700',
                                    )}
                                  />
                                );
                              })}
                            </span>
                            <span>{tr(CONVICTION_LABEL[belief.conviction][0], CONVICTION_LABEL[belief.conviction][1])}</span>
                          </span>
                        )}
                        <span className="mx-0.5 text-text-tertiary">·</span>
                        <span className={cx('rounded-full px-2.5 py-0.5 text-caption-2-medium', eMeta.badge)}>
                          {tr(eMeta.labelZh, eMeta.labelEn)}
                        </span>
                        {belief.is_revised && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-well)] px-2.5 py-0.5 text-caption-2-medium text-text-tertiary">
                            <RiHistoryLine className="size-3" />
                            <span>{tr('已被后续判断替代', 'Superseded')}</span>
                          </span>
                        )}
                      </div>

                      <span className="tabular-nums text-caption-2-regular text-text-tertiary">
                        {tr('更新于 ', 'Updated ')}
                        {belief.updated_at.slice(0, 10)}
                      </span>
                    </div>

                    {/* Title & Sovereign Statement */}
                    <h3 className="mt-3 text-[16px] font-semibold tracking-tight text-text-primary">
                      {belief.title || tr('未命名认知条目', 'Untitled Belief')}
                    </h3>
                    {belief.statement && belief.statement !== belief.title && (
                      <p className="mt-2 text-body-2-regular leading-relaxed text-text-secondary">
                        {belief.statement}
                      </p>
                    )}

                    {/* Reasoning & Falsifier */}
                    {(belief.reasoning || belief.falsifier) && (
                      <div className="mt-3.5 grid grid-cols-1 gap-2.5 md:grid-cols-2">
                        {belief.reasoning && (
                          <div className="studio-well px-3.5 py-2.5 text-caption-1-regular text-text-secondary">
                            <div className="text-[11px] font-semibold tracking-wide text-text-primary">
                              {tr('为什么这么想', 'Reasoning')}
                            </div>
                            <p className="mt-1 leading-relaxed">{belief.reasoning}</p>
                          </div>
                        )}
                        {belief.falsifier && (
                          <div className="studio-well px-3.5 py-2.5 text-caption-1-regular text-text-secondary">
                            <div className="text-[11px] font-semibold tracking-wide text-amber-700 dark:text-amber-300">
                              {tr('什么情况会让我认错', 'What Would Prove Me Wrong')}
                            </div>
                            <p className="mt-1 leading-relaxed">{belief.falsifier}</p>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Counter-Evidence Callout */}
                    {belief.counter_evidence && belief.counter_evidence.length > 0 && (
                      <div className="mt-3.5 rounded-xl border border-rose-200/80 bg-rose-50/80 px-3.5 py-2.5 text-caption-1-regular text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-200">
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                          <RiAlertLine className="size-3.5" />
                          <span>
                            {tr(
                              `已记录反证 (${belief.counter_evidence.length})`,
                              `Recorded Counter-Evidence (${belief.counter_evidence.length})`,
                            )}
                          </span>
                        </div>
                        <div className="mt-1.5 space-y-1.5">
                          {belief.counter_evidence.map((ce, idx) => (
                            <div key={idx} className="leading-relaxed">
                              {ce.counter_evidence}
                              {ce.round_id && (
                                <button
                                  type="button"
                                  onClick={() => onOpenThread(ce.round_id!)}
                                  className="ms-2 cursor-pointer text-caption-2-semibold underline hover:opacity-80"
                                >
                                  {tr('查看来源回合', 'View Thread')}
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Source Refs & Linked Symmetric URI Pills */}
                    {(belief.source_refs.length > 0 || belief.linked_targets.length > 0 || successor) && (
                      <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
                        {belief.source_refs.map((ref, idx) => {
                          const parsed = parseSourceRefLabel(ref);
                          const friendly = resolveSourceLabel(parsed.raw);
                          return (
                            <button
                              key={`${parsed.raw}-${idx}`}
                              type="button"
                              title={friendly}
                              onClick={() => onOpenSourceRef(parsed.raw)}
                              className="inline-flex max-w-[340px] cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2.5 py-1 text-caption-2-medium text-text-secondary transition-colors hover:border-accent-300 hover:bg-accent-50 hover:text-accent-700 dark:hover:border-accent-800 dark:hover:bg-accent-950/50 dark:hover:text-accent-300"
                            >
                              <RiFileTextLine className="size-3 shrink-0" />
                              <span className="truncate">{friendly}</span>
                            </button>
                          );
                        })}
                        {belief.linked_targets.map((uri) => {
                          const friendly = resolveUriLabel(uri);
                          return (
                            <button
                              key={uri}
                              type="button"
                              title={friendly}
                              onClick={() => onNavigateRsUri(uri)}
                              className="inline-flex max-w-[340px] cursor-pointer items-center gap-1 rounded-lg border border-accent-200/70 bg-accent-50/75 px-2.5 py-1 text-caption-2-medium text-accent-700 transition-colors hover:bg-accent-100 dark:hover:bg-accent-900/60 dark:border-accent-800/60 dark:bg-accent-950/60 dark:text-accent-300"
                            >
                              <RiLinkM className="size-3 shrink-0" />
                              <span className="truncate">{friendly}</span>
                            </button>
                          );
                        })}
                        {successor && (
                          <button
                            type="button"
                            onClick={() => {
                              setFilter('active');
                              onNavigateRsUri(buildRsUri(projectSlug, 'belief', successor.belief_id));
                            }}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-emerald-200/80 bg-emerald-50 px-2.5 py-1 text-caption-2-semibold text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-300"
                          >
                            <RiArrowRightLine className="size-3" />
                            <span>
                              {tr('查看新版本：', 'Latest revision: ')}
                              {successor.title}
                            </span>
                          </button>
                        )}
                      </div>
                    )}

                    {/* Native Accessible <details> Revision History */}
                    {ancestors.length > 0 && (
                      <details className="studio-disclosure studio-well mt-3.5 px-3.5 py-2.5">
                        <summary className="text-caption-1-medium text-text-secondary hover:text-text-primary">
                          <RiArrowDownSLine className="disclosure-chevron size-4 shrink-0 text-text-tertiary" />
                          <span>
                            {tr(
                              `演变轨迹 · 历经 ${ancestors.length} 次修正${belief.revision_note ? `（最近：${belief.revision_note}）` : ''}`,
                              `Evolution Chain · ${ancestors.length} revision(s)${belief.revision_note ? ` (Latest: ${belief.revision_note})` : ''}`,
                            )}
                          </span>
                        </summary>
                        <div className="mt-2.5 space-y-2 border-s-2 border-[var(--border-strong)] ps-3">
                          {ancestors.map((old) => (
                            <div key={old.belief_id} className="text-caption-1-regular text-text-secondary">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-text-primary">{old.title}</span>
                                <span className="tabular-nums text-[11px] text-text-tertiary">
                                  {old.updated_at.slice(0, 10)}
                                </span>
                              </div>
                              {old.statement && old.statement !== old.title && (
                                <p className="mt-0.5 leading-relaxed text-text-tertiary">{old.statement}</p>
                              )}
                            </div>
                          ))}
                        </div>
                      </details>
                    )}

                    {/* Footer Actions */}
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onPinToFocus(beliefUri, belief.title, belief.statement)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-caption-1-medium text-text-secondary transition-colors hover:bg-[var(--bg-well)] hover:text-accent-600 dark:hover:text-accent-400"
                        >
                          <RiCrosshair2Line className="size-3.5" />
                          <span>{tr('加入焦点', 'Pin')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onAnnotateTarget(beliefUri, belief.title, belief.statement)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-caption-1-medium text-text-secondary transition-colors hover:bg-[var(--bg-well)] hover:text-text-primary"
                        >
                          <RiChatQuoteLine className="size-3.5" />
                          <span>{tr('写批注', 'Note')}</span>
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {!belief.is_revised && (
                          <button
                            type="button"
                            onClick={() => openReviseModal(belief)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-caption-1-medium text-accent-700 transition-colors hover:bg-accent-50 dark:text-accent-300 dark:hover:bg-accent-950/60"
                          >
                            <RiGitBranchLine className="size-3.5" />
                            <span>{tr('修正想法', 'Revise')}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditModal(belief)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-caption-1-medium text-text-secondary transition-colors hover:bg-[var(--bg-well)] hover:text-text-primary"
                        >
                          <RiEditLine className="size-3.5" />
                          <span>{tr('编辑', 'Edit')}</span>
                        </button>
                        {!inChain && (
                          <button
                            type="button"
                            onClick={() => handleDeleteBelief(belief)}
                            aria-label={tr('删除条目', 'Delete belief')}
                            className="cursor-pointer rounded-lg p-1.5 text-text-tertiary transition-colors hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                          >
                            <RiDeleteBinLine className="size-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      <BeliefEditorDialog
        mode={editorMode}
        defaultKind={defaultCreateKind}
        belief={editingBelief}
        projectSlug={projectSlug}
        onClose={() => {
          setEditorMode(null);
          setEditingBelief(null);
        }}
        onSaved={onMutated}
      />

      <StanceEditorDialog
        open={stanceOpen}
        projectSlug={projectSlug}
        initialDirection={String(resolvedStanceDir || tr('持续跟踪', 'Active Tracking'))}
        initialConviction={String(stanceObj?.conviction || '')}
        initialThesis={String(resolvedStanceThesis || '')}
        initialFalsifier={String(stanceObj?.falsifier || '')}
        onClose={() => setStanceOpen(false)}
        onSaved={onMutated}
      />
    </div>
  );
}
