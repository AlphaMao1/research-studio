import { useMemo, useState } from 'react';
import {
  RiAddLine,
  RiAlertLine,
  RiArrowDownSLine,
  RiArrowRightLine,
  RiChatQuoteLine,
  RiCheckDoubleLine,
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
  ConvictionLevel,
  EvidenceStatus,
  ProjectShow,
  SourceAnchor,
  SourceContent,
  ThreadSummary,
} from '../api/types';
import { Button, StudioDialog, useStudioToast } from '../components/ui';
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

type FilterMode = 'active' | 'my_call' | 'hunch' | 'open_question' | 'revised';

const KIND_META: Record<BeliefKind, { labelZh: string; labelEn: string; badge: string; stripe: string }> = {
  my_call: {
    labelZh: '我的判断',
    labelEn: 'My Call',
    badge: 'bg-accent-100 text-accent-700 dark:bg-accent-950 dark:text-accent-300',
    stripe: 'bg-accent-600 dark:bg-accent-400',
  },
  hunch: {
    labelZh: '我的怀疑',
    labelEn: 'Hunch',
    badge: 'bg-violet-100 text-violet-700 dark:bg-violet-950/70 dark:text-violet-300',
    stripe: 'bg-violet-500 dark:bg-violet-400',
  },
  open_question: {
    labelZh: '待补空白',
    labelEn: 'Open Question',
    badge: 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300',
    stripe: 'bg-amber-500 dark:bg-amber-400',
  },
};

const EVIDENCE_META: Record<EvidenceStatus, { labelZh: string; labelEn: string; badge: string }> = {
  verified: {
    labelZh: '一手证实',
    labelEn: 'Verified',
    badge: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300',
  },
  partial: {
    labelZh: '部分支撑',
    labelEn: 'Partial',
    badge: 'bg-[var(--accent-soft)] text-accent-700 dark:text-accent-300',
  },
  contested: {
    labelZh: '出现反证',
    labelEn: 'Contested',
    badge: 'bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300',
  },
  unverified: {
    labelZh: '尚无一手证据',
    labelEn: 'Unverified',
    badge: 'bg-[var(--bg-well)] text-text-tertiary',
  },
};

const CONVICTION_LABEL: Record<ConvictionLevel, [string, string]> = {
  high: ['高确信', 'High Conviction'],
  medium: ['中确信', 'Medium Conviction'],
  low: ['低确信', 'Low Conviction'],
};

function parseSourceRefLabel(ref: string | Record<string, unknown>): { raw: string; display: string } {
  if (typeof ref === 'string') {
    const clean = ref.replace(/^@?source:/, '');
    const [sid, anc] = clean.split('#');
    return { raw: clean, display: anc ? `${sid} · ${anc}` : sid };
  }
  const sid = String(ref.source_id || '');
  const anc = ref.anchor_id ? String(ref.anchor_id) : '';
  return { raw: anc ? `${sid}#${anc}` : sid, display: anc ? `${sid} · ${anc}` : sid };
}

function makeShortId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 7);
  return `${prefix}_${Date.now().toString(36).slice(-4)}${rand}`;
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
  const [editingBelief, setEditingBelief] = useState<BeliefItem | null>(null);
  const [formTitle, setFormTitle] = useState('');
  const [formKind, setFormKind] = useState<BeliefKind>('my_call');
  const [formStatement, setFormStatement] = useState('');
  const [formReasoning, setFormReasoning] = useState('');
  const [formFalsifier, setFormFalsifier] = useState('');
  const [formConviction, setFormConviction] = useState<ConvictionLevel | ''>('medium');
  const [formEvidenceStatus, setFormEvidenceStatus] = useState<EvidenceStatus>('unverified');
  const [formRevisionNote, setFormRevisionNote] = useState('');
  const [savingBelief, setSavingBelief] = useState(false);

  // Edit Project Stance Modal
  const [stanceOpen, setStanceOpen] = useState(false);
  const [stanceDirection, setStanceDirection] = useState('');
  const [stanceConviction, setStanceConviction] = useState('');
  const [stanceThesis, setStanceThesis] = useState('');
  const [stanceFalsifier, setStanceFalsifier] = useState('');
  const [savingStance, setSavingStance] = useState(false);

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

  const openStanceEditor = () => {
    setStanceDirection(String(resolvedStanceDir || tr('持续跟踪', 'Active Tracking')));
    setStanceConviction(String(stanceObj?.conviction || ''));
    setStanceThesis(String(resolvedStanceThesis || ''));
    setStanceFalsifier(String(stanceObj?.falsifier || ''));
    setStanceOpen(true);
  };

  const handleSaveStance = async () => {
    setSavingStance(true);
    try {
      const latest = await studioApi.getAsset<Record<string, unknown>>(projectSlug, 'project.json');
      const nextProject = {
        ...latest.content,
        updated_at: new Date().toISOString(),
        stance: {
          direction: stanceDirection.trim() || tr('持续跟踪', 'Active Tracking'),
          conviction: stanceConviction.trim() || undefined,
          thesis: stanceThesis.trim(),
          falsifier: stanceFalsifier.trim() || undefined,
          updated_at: new Date().toISOString().slice(0, 10),
        },
      };
      await studioApi.putAsset(projectSlug, 'project.json', nextProject, latest.etag);
      setStanceOpen(false);
      notify(tr('已更新核心立场', 'Core stance updated'));
      onMutated();
    } catch (err) {
      notify(friendlyErrorMessage(err), 'error');
    } finally {
      setSavingStance(false);
    }
  };

  const openCreateModal = (defaultKind: BeliefKind = 'my_call') => {
    setEditorMode('create');
    setEditingBelief(null);
    setFormTitle('');
    setFormKind(defaultKind);
    setFormStatement('');
    setFormReasoning('');
    setFormFalsifier('');
    setFormConviction(defaultKind === 'my_call' ? 'medium' : '');
    setFormEvidenceStatus('unverified');
    setFormRevisionNote('');
  };

  const openEditModal = (belief: BeliefItem) => {
    setEditorMode('edit');
    setEditingBelief(belief);
    setFormTitle(belief.title);
    setFormKind(belief.kind);
    setFormStatement(belief.statement);
    setFormReasoning(belief.reasoning);
    setFormFalsifier(belief.falsifier);
    setFormConviction(belief.conviction ?? '');
    setFormEvidenceStatus(belief.evidence_status);
    setFormRevisionNote(belief.revision_note ?? '');
  };

  const openReviseModal = (belief: BeliefItem) => {
    setEditorMode('revise');
    setEditingBelief(belief);
    setFormTitle(belief.title);
    setFormKind(belief.kind);
    setFormStatement(belief.statement);
    setFormReasoning(belief.reasoning);
    setFormFalsifier(belief.falsifier);
    setFormConviction(belief.conviction ?? '');
    setFormEvidenceStatus(belief.evidence_status);
    setFormRevisionNote('');
  };

  const handleSaveBelief = async () => {
    if (!formTitle.trim() && !formStatement.trim()) {
      notify(tr('请至少写下标题或判断正文', 'Please enter a title or belief statement'), 'error');
      return;
    }
    setSavingBelief(true);
    try {
      if (editorMode === 'create') {
        await studioApi.createBelief(projectSlug, {
          title: formTitle.trim() || formStatement.trim().slice(0, 36),
          kind: formKind,
          statement: formStatement.trim() || formTitle.trim(),
          reasoning: formReasoning.trim(),
          falsifier: formFalsifier.trim(),
          conviction: formConviction || null,
          evidence_status: formEvidenceStatus,
        });
        notify(tr('已记入认知地图', 'Added to belief ledger'));
      } else if (editorMode === 'edit' && editingBelief) {
        await studioApi.updateBelief(
          projectSlug,
          editingBelief.belief_id,
          {
            title: formTitle.trim(),
            kind: formKind,
            statement: formStatement.trim(),
            reasoning: formReasoning.trim(),
            falsifier: formFalsifier.trim(),
            conviction: formConviction || null,
            evidence_status: formEvidenceStatus,
          },
          editingBelief.etag,
        );
        notify(tr('已更新条目', 'Belief updated'));
      } else if (editorMode === 'revise' && editingBelief) {
        await studioApi.reviseBelief(
          projectSlug,
          editingBelief.belief_id,
          {
            new_belief_id: makeShortId('b'),
            title: formTitle.trim(),
            kind: formKind,
            statement: formStatement.trim(),
            reasoning: formReasoning.trim(),
            falsifier: formFalsifier.trim(),
            conviction: formConviction || null,
            evidence_status: formEvidenceStatus,
            revision_note: formRevisionNote.trim() || tr('依据新研究推进更新看法', 'Updated view based on new evidence'),
          },
          editingBelief.etag,
        );
        notify(tr('已修正想法，旧判断保留在演变轨迹中', 'Belief revised; prior version preserved in history chain'));
      }
      setEditorMode(null);
      setEditingBelief(null);
      onMutated();
    } catch (err) {
      notify(friendlyErrorMessage(err), 'error');
    } finally {
      setSavingBelief(false);
    }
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

      {/* Create / Edit / Revise Belief Dialog */}
      <StudioDialog
        open={editorMode !== null}
        onClose={() => setEditorMode(null)}
        title={
          editorMode === 'create'
            ? tr('记下你的想法', 'Log a Belief or Hunch')
            : editorMode === 'revise'
              ? tr('修正判断（保留演变记录）', 'Revise Belief (Preserves History)')
              : tr('编辑认知条目', 'Edit Belief')
        }
        subtitle={
          editorMode === 'revise'
            ? tr(
                '旧判断会完整保留在历史轨迹里，不会丢失你曾经的思考路径',
                'The previous version stays immutable in the supersedes chain for post-mortems',
              )
            : tr(
                '这是你的判断账本，外部助手只能读取和提出建议，不会擅自覆写',
                'Your belief ledger. External agents can read and propose, never overwrite',
              )
        }
      >
        <div className="space-y-3.5">
          <div>
            <label className="block text-caption-1-medium text-text-secondary">
              {tr('条目类型', 'Belief Kind')}
            </label>
            <div className="mt-1.5 flex flex-wrap gap-2">
              {(['my_call', 'hunch', 'open_question'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={formKind === k}
                  onClick={() => setFormKind(k)}
                  className={cx(
                    'cursor-pointer rounded-xl px-3 py-1.5 text-caption-1-semibold transition-all',
                    formKind === k
                      ? KIND_META[k].badge
                      : 'bg-background-secondary-default text-text-secondary hover:text-text-primary',
                  )}
                >
                  {tr(KIND_META[k].labelZh, KIND_META[k].labelEn)}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-caption-1-medium text-text-secondary">
              {tr('一句话断言 / 问题标题', 'Headline Claim / Question')}
            </label>
            <input
              type="text"
              value={formTitle}
              onChange={(e) => setFormTitle(e.target.value)}
              placeholder={tr(
                '例如：Q4 收入波动主要是海外签收跨季，而非云厂砍单',
                'e.g., Enterprise API margins expand as Trainium2/3 inference share crosses 40%',
              )}
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
            />
          </div>

          <div>
            <label className="block text-caption-1-medium text-text-secondary">
              {tr('我的完整想法', 'Full Statement')}
            </label>
            <textarea
              rows={3}
              value={formStatement}
              onChange={(e) => setFormStatement(e.target.value)}
              placeholder={tr(
                '写下你此刻的判断、直觉怀疑或待查核心问题',
                'Articulate your current call, hunch, or open research question',
              )}
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular leading-relaxed text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
            />
          </div>

          {editorMode === 'revise' && (
            <div>
              <label className="block text-caption-1-medium text-text-secondary">
                {tr('为什么改了主意（修正说明）', 'Why Did My View Change? (Revision Note)')}
              </label>
              <input
                type="text"
                value={formRevisionNote}
                onChange={(e) => setFormRevisionNote(e.target.value)}
                placeholder={tr(
                  '例如：北美云厂新方案拆分后，AEC 铜缆替代率高于原预期',
                  'e.g., New Bedrock pricing disclosures show steeper token discounting than modeled',
                )}
                className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
              />
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-caption-1-medium text-text-secondary">
                {tr('客观证据支撑', 'Objective Evidence Status')}
              </label>
              <select
                value={formEvidenceStatus}
                onChange={(e) => setFormEvidenceStatus(e.target.value as EvidenceStatus)}
                className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
              >
                <option value="unverified">{tr('尚无一手证据', 'Unverified')}</option>
                <option value="partial">{tr('部分支撑', 'Partial Support')}</option>
                <option value="verified">{tr('一手证实', 'Verified by Primary Source')}</option>
                <option value="contested">{tr('出现反证', 'Contested')}</option>
              </select>
            </div>
            <div>
              <label className="block text-caption-1-medium text-text-secondary">
                {tr('确信程度（可选）', 'Conviction Level (Optional)')}
              </label>
              <select
                value={formConviction}
                onChange={(e) => setFormConviction(e.target.value as ConvictionLevel | '')}
                className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
              >
                <option value="">{tr('暂不标注', 'Unspecified')}</option>
                <option value="high">{tr('高确信', 'High Conviction')}</option>
                <option value="medium">{tr('中确信', 'Medium Conviction')}</option>
                <option value="low">{tr('低确信', 'Low Conviction')}</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-caption-1-medium text-text-secondary">
              {tr('判断依据（可选）', 'Reasoning (Optional)')}
            </label>
            <textarea
              rows={2}
              value={formReasoning}
              onChange={(e) => setFormReasoning(e.target.value)}
              placeholder={tr('支撑这个想法的产业机制或财务线索', 'Industry mechanisms or financial clues behind this view')}
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
            />
          </div>

          <div>
            <label className="block text-caption-1-medium text-text-secondary">
              {tr('什么情况会让我认错（可选）', 'Falsifier — What Would Prove Me Wrong? (Optional)')}
            </label>
            <input
              type="text"
              value={formFalsifier}
              onChange={(e) => setFormFalsifier(e.target.value)}
              placeholder={tr(
                '例如：连续两季合同负债与毛利率同步下滑',
                'e.g., Inference gross margin stalls below 55% for two consecutive quarters',
              )}
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
            />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" onPress={() => setEditorMode(null)}>
              {tr('取消', 'Cancel')}
            </Button>
            <Button
              variant="primary"
              loading={savingBelief}
              icon={<RiCheckDoubleLine className="size-4" />}
              onPress={handleSaveBelief}
            >
              {editorMode === 'revise' ? tr('确认修正并入账', 'Commit Revision') : tr('保存', 'Save')}
            </Button>
          </div>
        </div>
      </StudioDialog>

      {/* Edit Project Core Stance Dialog */}
      <StudioDialog
        open={stanceOpen}
        onClose={() => setStanceOpen(false)}
        title={tr('更新项目核心立场', 'Update Core Research Stance')}
        subtitle={tr('随时记录你对这个标的或专题的最新总判断', 'Maintain your top-level call and falsifier for this project')}
      >
        <div className="space-y-3.5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-caption-1-medium text-text-secondary">
                {tr('方向倾向', 'Stance Direction')}
              </label>
              <input
                type="text"
                value={stanceDirection}
                onChange={(e) => setStanceDirection(e.target.value)}
                placeholder={tr('偏多 / 谨慎 / 持续跟踪', 'Constructive / Cautious / Active Watch')}
                className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
              />
            </div>
            <div>
              <label className="block text-caption-1-medium text-text-secondary">
                {tr('确信与跟踪重点', 'Conviction & Focus')}
              </label>
              <input
                type="text"
                value={stanceConviction}
                onChange={(e) => setStanceConviction(e.target.value)}
                placeholder={tr('例如：中高（跟踪 Retimer 出货）', 'e.g., Medium-High (Tracking Enterprise API Margin)')}
                className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
              />
            </div>
          </div>

          <div>
            <label className="block text-caption-1-medium text-text-secondary">
              {tr('核心观点', 'Core Thesis')}
            </label>
            <textarea
              rows={3}
              value={stanceThesis}
              onChange={(e) => setStanceThesis(e.target.value)}
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular leading-relaxed text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
            />
          </div>

          <div>
            <label className="block text-caption-1-medium text-text-secondary">
              {tr('关键证伪条件', 'Key Falsifier')}
            </label>
            <textarea
              rows={2}
              value={stanceFalsifier}
              onChange={(e) => setStanceFalsifier(e.target.value)}
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular leading-relaxed text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
            />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" onPress={() => setStanceOpen(false)}>
              {tr('取消', 'Cancel')}
            </Button>
            <Button variant="primary" loading={savingStance} onPress={handleSaveStance}>
              {tr('保存立场', 'Save Stance')}
            </Button>
          </div>
        </div>
      </StudioDialog>
    </div>
  );
}
