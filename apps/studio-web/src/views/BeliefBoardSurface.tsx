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

const KIND_META: Record<BeliefKind, { label: string; badge: string }> = {
  my_call: {
    label: '我的判断',
    badge: 'bg-accent-100 text-accent-700 dark:bg-accent-950 dark:text-accent-300',
  },
  hunch: {
    label: '我的怀疑',
    badge: 'bg-violet-100 text-violet-700 dark:bg-violet-950/70 dark:text-violet-300',
  },
  open_question: {
    label: '待补空白',
    badge: 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300',
  },
};

const EVIDENCE_META: Record<EvidenceStatus, { label: string; badge: string }> = {
  verified: {
    label: '一手证实',
    badge: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300',
  },
  partial: {
    label: '部分支撑',
    badge: 'bg-sky-100 text-sky-700 dark:bg-sky-950/70 dark:text-sky-300',
  },
  contested: {
    label: '出现反证',
    badge: 'bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300',
  },
  unverified: {
    label: '尚无一手证据',
    badge: 'bg-background-secondary-default text-text-tertiary',
  },
};

const CONVICTION_LABEL: Record<ConvictionLevel, string> = {
  high: '高确信',
  medium: '中确信',
  low: '低确信',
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

  const openStanceEditor = () => {
    setStanceDirection(String(stanceObj?.direction || '持续跟踪'));
    setStanceConviction(String(stanceObj?.conviction || ''));
    setStanceThesis(
      String(
        stanceObj?.thesis ||
          (typeof projectData.project.stance === 'string' ? projectData.project.stance : '') ||
          '',
      ),
    );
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
          direction: stanceDirection.trim() || '持续跟踪',
          conviction: stanceConviction.trim() || undefined,
          thesis: stanceThesis.trim(),
          falsifier: stanceFalsifier.trim() || undefined,
          updated_at: new Date().toISOString().slice(0, 10),
        },
      };
      await studioApi.putAsset(projectSlug, 'project.json', nextProject, latest.etag);
      setStanceOpen(false);
      notify('已更新核心立场');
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
      notify('请至少写下标题或判断正文', 'error');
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
        notify('已记入认知地图');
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
        notify('已更新条目');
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
            revision_note: formRevisionNote.trim() || '依据新研究推进更新看法',
          },
          editingBelief.etag,
        );
        notify('已修正想法，旧判断保留在演变轨迹中');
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
      notify('已删除该条目');
      onMutated();
    } catch (err) {
      notify(friendlyErrorMessage(err), 'error');
    }
  };

  return (
    <div className="h-full overflow-y-auto px-7 pt-2 pb-6">
      <div className="mx-auto max-w-[1040px] space-y-5">
        {/* Pending Review Alert Banner (Non-blocking, driven by persisted thread status) */}
        {pendingThreads.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-accent-100/75 px-4 py-3 dark:bg-accent-950/60">
            <div className="flex items-center gap-2.5 text-body-2-medium text-accent-900 dark:text-accent-100">
              <span className="flex size-2 rounded-full bg-accent-600 dark:bg-accent-400" />
              <span>
                有 <strong>{pendingThreads.length}</strong> 轮研究探索待审阅，共{' '}
                <strong>
                  {pendingThreads.reduce((sum, t) => sum + t.counts.pending, 0)}
                </strong>{' '}
                条建议等待你决定采纳、忽略或反驳
              </span>
            </div>
            <Button
              variant="primary"
              size="sm"
              icon={<RiArrowRightLine className="size-3.5" />}
              onPress={() => onOpenThread(pendingThreads[0]!.round_id)}
            >
              前往审阅
            </Button>
          </div>
        )}

        {/* Core Stance Hero Card (BoardUI Nested Surface) */}
        <section aria-label="核心立场" className="rounded-3xl bg-background-secondary-default p-2">
          <div className="rounded-2xl bg-background-inner-default p-5 shadow-card">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 text-caption-1-semibold text-text-secondary">
                  <RiCompass3Line className="size-4 text-accent-600 dark:text-accent-400" />
                  <span>当前核心立场</span>
                </span>
                {stanceObj?.direction && (
                  <span className="rounded-full bg-accent-100 px-2.5 py-0.5 text-caption-2-semibold text-accent-700 dark:bg-accent-950 dark:text-accent-300">
                    {String(stanceObj.direction)}
                  </span>
                )}
                {stanceObj?.conviction && (
                  <span className="rounded-full bg-background-secondary-default px-2.5 py-0.5 text-caption-2-medium text-text-secondary">
                    {String(stanceObj.conviction)}
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={openStanceEditor}
                className="inline-flex cursor-pointer items-center gap-1 rounded-xl px-2.5 py-1 text-caption-1-medium text-text-secondary transition-colors hover:bg-background-secondary-default hover:text-text-primary"
              >
                <RiEditLine className="size-3.5" />
                <span>更新立场</span>
              </button>
            </div>

            <p className="mt-3 text-[15px] leading-relaxed font-medium text-text-primary">
              {stanceObj?.thesis
                ? String(stanceObj.thesis)
                : typeof projectData.project.stance === 'string' && projectData.project.stance
                  ? projectData.project.stance
                  : projectData.project.summary || '尚未写下核心判断，点击右上角「更新立场」记录你此刻的观点。'}
            </p>

            {stanceObj?.falsifier && (
              <div className="mt-3 flex items-start gap-2 rounded-xl bg-background-secondary-default/80 px-3.5 py-2.5 text-caption-1-regular text-text-secondary">
                <RiAlertLine className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                <div>
                  <span className="font-semibold text-text-primary">关键证伪条件：</span>
                  <span>{String(stanceObj.falsifier)}</span>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Filter & Action Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5 rounded-2xl bg-background-secondary-default p-1">
            {(
              [
                ['active', '全部活跃', counts.active],
                ['my_call', '我的判断', counts.my_call],
                ['hunch', '我的怀疑', counts.hunch],
                ['open_question', '待补空白', counts.open_question],
                ['revised', '演变记录', counts.revised],
              ] as const
            ).map(([id, label, count]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={cx(
                  'inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-caption-1-medium transition-all',
                  filter === id
                    ? 'bg-background-inner-default font-semibold text-text-primary shadow-card'
                    : 'text-text-secondary hover:text-text-primary',
                )}
              >
                <span>{label}</span>
                <span className="tabular-nums text-[11px] text-text-tertiary">{count}</span>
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
              记空白问题
            </Button>
            <Button
              variant="primary"
              size="sm"
              icon={<RiAddLine className="size-3.5" />}
              onPress={() => openCreateModal('my_call')}
            >
              记下判断 / 怀疑
            </Button>
          </div>
        </div>

        {/* Beliefs Grid / Feed */}
        {visibleBeliefs.length === 0 ? (
          <div className="rounded-3xl bg-background-secondary-default p-2">
            <div className="rounded-2xl bg-background-inner-default px-6 py-12 text-center shadow-card">
              <RiSparkling2Line className="mx-auto size-7 text-accent-500" />
              <h2 className="mt-3 text-body-semibold text-text-primary">
                {filter === 'revised' ? '暂无已修正的历史判断' : '先把你此刻的真实想法落在这里'}
              </h2>
              <p className="mx-auto mt-1.5 max-w-[440px] text-caption-1-regular leading-relaxed text-text-secondary">
                {filter === 'revised'
                  ? '当你基于新证据点击某条判断的「修正想法」时，旧看法会自动沉淀在这里，留下完整的复盘轨迹。'
                  : '无论是你笃定的核心判断、隐约觉得不对劲的怀疑，还是尚待查证的关键空白，都可以先写下来，外部助手会自动围绕你的想法展开核验。'}
              </p>
              {filter !== 'revised' && (
                <div className="mt-4 flex justify-center gap-2">
                  <Button variant="primary" size="sm" onPress={() => openCreateModal('my_call')}>
                    写第一条判断
                  </Button>
                  <Button variant="secondary" size="sm" onPress={() => openCreateModal('hunch')}>
                    记一条怀疑
                  </Button>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {visibleBeliefs.map((belief) => {
              const kMeta = KIND_META[belief.kind];
              const eMeta = EVIDENCE_META[belief.evidence_status];
              const ancestors = getAncestors(belief);
              const successor = belief.superseded_by ? byId.get(belief.superseded_by) : null;
              const beliefUri = buildRsUri(projectSlug, 'belief', belief.belief_id);
              const isHighlighted = highlightedBeliefId === belief.belief_id;
              const inChain = Boolean(belief.supersedes || belief.superseded_by);

              return (
                <article
                  key={belief.belief_id}
                  id={`belief-${belief.belief_id}`}
                  className={cx(
                    'rounded-3xl bg-background-secondary-default p-2 transition-all',
                    isHighlighted && 'ring-2 ring-accent-500/60',
                  )}
                >
                  <div className="rounded-2xl bg-background-inner-default p-5 shadow-card">
                    {/* Top Meta Strip: Subjective Stance vs Objective Evidence */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={cx('rounded-full px-2.5 py-0.5 text-caption-2-semibold', kMeta.badge)}>
                          {kMeta.label}
                        </span>
                        {belief.conviction && (
                          <span className="rounded-full bg-background-secondary-default px-2 py-0.5 text-caption-2-medium text-text-secondary">
                            {CONVICTION_LABEL[belief.conviction]}
                          </span>
                        )}
                        <span className="mx-0.5 text-text-tertiary">·</span>
                        <span className={cx('rounded-full px-2.5 py-0.5 text-caption-2-medium', eMeta.badge)}>
                          {eMeta.label}
                        </span>
                        {belief.is_revised && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-background-secondary-default px-2.5 py-0.5 text-caption-2-medium text-text-tertiary">
                            <RiHistoryLine className="size-3" />
                            <span>已被后续判断替代</span>
                          </span>
                        )}
                      </div>

                      <span className="tabular-nums text-caption-2-regular text-text-tertiary">
                        更新于 {belief.updated_at.slice(0, 10)}
                      </span>
                    </div>

                    {/* Title & Sovereign Statement */}
                    <h3 className="mt-3 text-[16px] font-semibold tracking-tight text-text-primary">
                      {belief.title || '未命名认知条目'}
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
                          <div className="rounded-xl bg-background-secondary-default/70 px-3.5 py-2.5 text-caption-1-regular text-text-secondary">
                            <div className="text-[11px] font-semibold text-text-primary">为什么这么想</div>
                            <p className="mt-1 leading-relaxed">{belief.reasoning}</p>
                          </div>
                        )}
                        {belief.falsifier && (
                          <div className="rounded-xl bg-background-secondary-default/70 px-3.5 py-2.5 text-caption-1-regular text-text-secondary">
                            <div className="text-[11px] font-semibold text-text-primary">什么情况会让我认错</div>
                            <p className="mt-1 leading-relaxed">{belief.falsifier}</p>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Counter-Evidence Callout (from accepted challenge_belief) */}
                    {belief.counter_evidence && belief.counter_evidence.length > 0 && (
                      <div className="mt-3.5 rounded-xl bg-rose-50/80 px-3.5 py-2.5 text-caption-1-regular text-rose-900 dark:bg-rose-950/35 dark:text-rose-200">
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                          <RiAlertLine className="size-3.5" />
                          <span>已记录反证 ({belief.counter_evidence.length})</span>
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
                                  查看来源回合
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
                              className="inline-flex max-w-[260px] cursor-pointer items-center gap-1 rounded-lg bg-background-secondary-default px-2.5 py-1 text-caption-2-medium text-text-secondary transition-colors hover:bg-accent-100/70 hover:text-accent-700 dark:hover:text-accent-300"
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
                              className="inline-flex max-w-[260px] cursor-pointer items-center gap-1 rounded-lg bg-accent-50 px-2.5 py-1 text-caption-2-medium text-accent-700 transition-colors hover:bg-accent-100 dark:bg-accent-950/60 dark:text-accent-300"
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
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-emerald-50 px-2.5 py-1 text-caption-2-semibold text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:text-emerald-300"
                          >
                            <RiArrowRightLine className="size-3" />
                            <span>查看新版本：{successor.title}</span>
                          </button>
                        )}
                      </div>
                    )}

                    {/* Native Accessible <details> Revision History (NO headings inside <summary>) */}
                    {ancestors.length > 0 && (
                      <details className="studio-disclosure mt-3.5 rounded-xl bg-background-secondary-default/55 px-3.5 py-2.5">
                        <summary className="text-caption-1-medium text-text-secondary hover:text-text-primary">
                          <RiArrowDownSLine className="disclosure-chevron size-4 shrink-0 text-text-tertiary" />
                          <span>
                            演变轨迹 · 历经 {ancestors.length} 次修正
                            {belief.revision_note ? `（最近：${belief.revision_note}）` : ''}
                          </span>
                        </summary>
                        <div className="mt-2.5 space-y-2 border-s-2 border-separator-border ps-3">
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
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-separator-border/60 pt-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onPinToFocus(beliefUri, belief.title, belief.statement)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-caption-1-medium text-text-secondary transition-colors hover:bg-background-secondary-default hover:text-accent-600 dark:hover:text-accent-400"
                        >
                          <RiCrosshair2Line className="size-3.5" />
                          <span>加入焦点</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onAnnotateTarget(beliefUri, belief.title, belief.statement)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-caption-1-medium text-text-secondary transition-colors hover:bg-background-secondary-default hover:text-text-primary"
                        >
                          <RiChatQuoteLine className="size-3.5" />
                          <span>写批注</span>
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
                            <span>修正想法</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditModal(belief)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-caption-1-medium text-text-secondary transition-colors hover:bg-background-secondary-default hover:text-text-primary"
                        >
                          <RiEditLine className="size-3.5" />
                          <span>编辑</span>
                        </button>
                        {!inChain && (
                          <button
                            type="button"
                            onClick={() => handleDeleteBelief(belief)}
                            aria-label="删除条目"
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
            ? '记下你的想法'
            : editorMode === 'revise'
              ? '修正判断（保留演变记录）'
              : '编辑认知条目'
        }
        subtitle={
          editorMode === 'revise'
            ? '旧判断会完整保留在历史轨迹里，不会丢失你曾经的思考路径'
            : '这是你的主权思考账本，外部助手仅读取与提出参考，不会擅自覆写'
        }
      >
        <div className="space-y-3.5">
          <div>
            <label className="block text-caption-1-medium text-text-secondary">条目类型</label>
            <div className="mt-1.5 flex flex-wrap gap-2">
              {(['my_call', 'hunch', 'open_question'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setFormKind(k)}
                  className={cx(
                    'cursor-pointer rounded-xl px-3 py-1.5 text-caption-1-semibold transition-all',
                    formKind === k
                      ? KIND_META[k].badge
                      : 'bg-background-secondary-default text-text-secondary hover:text-text-primary',
                  )}
                >
                  {KIND_META[k].label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-caption-1-medium text-text-secondary">一句话断言 / 问题标题</label>
            <input
              type="text"
              value={formTitle}
              onChange={(e) => setFormTitle(e.target.value)}
              placeholder="例如：Q4 收入波动主要是海外签收跨季，而非云厂砍单"
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-caption-1-medium text-text-secondary">我的完整想法</label>
            <textarea
              rows={3}
              value={formStatement}
              onChange={(e) => setFormStatement(e.target.value)}
              placeholder="写下你此刻的判断、直觉怀疑或待查核心问题"
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular leading-relaxed text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none"
            />
          </div>

          {editorMode === 'revise' && (
            <div>
              <label className="block text-caption-1-medium text-text-secondary">为什么改了主意（修正说明）</label>
              <input
                type="text"
                value={formRevisionNote}
                onChange={(e) => setFormRevisionNote(e.target.value)}
                placeholder="例如：北美云厂新方案拆分后，AEC 铜缆替代率高于原预期"
                className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none"
              />
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-caption-1-medium text-text-secondary">客观证据支撑</label>
              <select
                value={formEvidenceStatus}
                onChange={(e) => setFormEvidenceStatus(e.target.value as EvidenceStatus)}
                className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none"
              >
                <option value="unverified">尚无一手证据</option>
                <option value="partial">部分支撑</option>
                <option value="verified">一手证实</option>
                <option value="contested">出现反证</option>
              </select>
            </div>
            <div>
              <label className="block text-caption-1-medium text-text-secondary">确信程度（可选）</label>
              <select
                value={formConviction}
                onChange={(e) => setFormConviction(e.target.value as ConvictionLevel | '')}
                className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none"
              >
                <option value="">暂不标注</option>
                <option value="high">高确信</option>
                <option value="medium">中确信</option>
                <option value="low">低确信</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-caption-1-medium text-text-secondary">判断依据（可选）</label>
            <textarea
              rows={2}
              value={formReasoning}
              onChange={(e) => setFormReasoning(e.target.value)}
              placeholder="支撑这个想法的产业机制或财务线索"
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-caption-1-medium text-text-secondary">什么情况会让我认错（可选）</label>
            <input
              type="text"
              value={formFalsifier}
              onChange={(e) => setFormFalsifier(e.target.value)}
              placeholder="例如：连续两季合同负债与毛利率同步下滑"
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" onPress={() => setEditorMode(null)}>
              取消
            </Button>
            <Button
              variant="primary"
              loading={savingBelief}
              icon={<RiCheckDoubleLine className="size-4" />}
              onPress={handleSaveBelief}
            >
              {editorMode === 'revise' ? '确认修正并入账' : '保存'}
            </Button>
          </div>
        </div>
      </StudioDialog>

      {/* Edit Project Core Stance Dialog */}
      <StudioDialog
        open={stanceOpen}
        onClose={() => setStanceOpen(false)}
        title="更新项目核心立场"
        subtitle="随时记录你对这个标的或专题的最新总判断"
      >
        <div className="space-y-3.5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-caption-1-medium text-text-secondary">方向倾向</label>
              <input
                type="text"
                value={stanceDirection}
                onChange={(e) => setStanceDirection(e.target.value)}
                placeholder="偏多 / 谨慎 / 持续跟踪"
                className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-caption-1-medium text-text-secondary">确信与跟踪重点</label>
              <input
                type="text"
                value={stanceConviction}
                onChange={(e) => setStanceConviction(e.target.value)}
                placeholder="例如：中高（跟踪 Retimer 出货）"
                className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-caption-1-medium text-text-secondary">核心观点</label>
            <textarea
              rows={3}
              value={stanceThesis}
              onChange={(e) => setStanceThesis(e.target.value)}
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular leading-relaxed text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-caption-1-medium text-text-secondary">关键证伪条件</label>
            <textarea
              rows={2}
              value={stanceFalsifier}
              onChange={(e) => setStanceFalsifier(e.target.value)}
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular leading-relaxed text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" onPress={() => setStanceOpen(false)}>
              取消
            </Button>
            <Button variant="primary" loading={savingStance} onPress={handleSaveStance}>
              保存立场
            </Button>
          </div>
        </div>
      </StudioDialog>
    </div>
  );
}
