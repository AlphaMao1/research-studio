import { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  RiAddLine,
  RiBookOpenLine,
  RiChatQuoteLine,
  RiCompass3Line,
  RiDatabase2Line,
  RiEqualizer2Line,
  RiGitBranchLine,
  RiLayoutGridLine,
  RiLineChartLine,
  RiStackFill,
} from '@remixicon/react';
import { DirectionProvider } from '@/components/foundations/direction/direction';
import { cx } from '@/utils/cx';
import { studioApi } from './api/client';
import type {
  AnnotationItem,
  BeliefItem,
  FocusState,
  ProjectMeta,
  ProjectShow,
  SourceAnchor,
  SourceContent,
  ThreadSummary,
} from './api/types';
import {
  Button,
  SegmentedControl,
  StudioDialog,
  ThemeSwitch,
  ToastProvider,
  useStudioToast,
} from './components/ui';
import {
  formatRsPillLabel,
  friendlyErrorMessage,
  normalizePinnedRef,
  parseRsUri,
} from './lib/rsLinks';
import { AssumptionLabSurface } from './views/AssumptionLabSurface';
import { BaseDossierSurface } from './views/BaseDossierSurface';
import { BeliefBoardSurface } from './views/BeliefBoardSurface';
import { ComponentSystemSurface } from './views/ComponentSystemSurface';
import { FocusBar } from './views/FocusBar';
import { MarketDataDesk } from './views/MarketDataDesk';
import { ResearchSurface } from './views/ResearchSurface';
import { ThreadsReviewSurface } from './views/ThreadsReviewSurface';
import {
  WorkspaceContextDrawer,
  type AnnotationDraftTarget,
  type ContextDrawerTab,
} from './views/WorkspaceContextDrawer';

type TopView = 'project' | 'market-desk' | 'components';
type ProjectSurface = 'beliefs' | 'threads' | 'research' | 'models' | 'base';

function readInitialUrlState(): { view: TopView; slug: string; surface: ProjectSurface } {
  const params = new URLSearchParams(window.location.search);
  const viewParam = params.get('view');
  const slug = params.get('project') || '';
  const tab = params.get('surface');
  const surface: ProjectSurface =
    tab === 'beliefs' ||
    tab === 'threads' ||
    tab === 'research' ||
    tab === 'models' ||
    tab === 'base'
      ? tab
      : 'beliefs';
  return {
    view:
      viewParam === 'market-desk'
        ? 'market-desk'
        : viewParam === 'components'
          ? 'components'
          : 'project',
    slug,
    surface,
  };
}

function formatEntityLabel(entity: string | Record<string, unknown>): string {
  if (typeof entity === 'string') return entity;
  const label = entity.label || entity.name || entity.ticker || entity.instrument_id || entity.id;
  return label ? String(label) : JSON.stringify(entity);
}

function StudioShell() {
  const { notify } = useStudioToast();
  const initial = useMemo(readInitialUrlState, []);
  const [activeView, setActiveView] = useState<TopView>(initial.view);
  const [projects, setProjects] = useState<ProjectMeta[]>([]);
  const [activeSlug, setActiveSlug] = useState<string>(initial.slug);
  const [activeSurface, setActiveSurface] = useState<ProjectSurface>(initial.surface);
  const [projectData, setProjectData] = useState<ProjectShow | null>(null);
  const [loadingProjects, setLoadingProjects] = useState(true);

  // Stage A Bidirectional State
  const [beliefs, setBeliefs] = useState<BeliefItem[]>([]);
  const [annotations, setAnnotations] = useState<AnnotationItem[]>([]);
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [focus, setFocus] = useState<FocusState | null>(null);
  const [sourceLabelMap, setSourceLabelMap] = useState<Record<string, string>>({});
  const [assumptionLabelMap, setAssumptionLabelMap] = useState<Record<string, string>>({});

  // Symmetric Navigation Focus Targets
  const [highlightedBeliefId, setHighlightedBeliefId] = useState<string | null>(null);
  const [selectedRoundId, setSelectedRoundId] = useState<string | null>(null);
  const [highlightedItemId, setHighlightedItemId] = useState<string | null>(null);
  const [externalResearchAid, setExternalResearchAid] = useState<string | null>(null);
  const [externalBaseAid, setExternalBaseAid] = useState<string | null>(null);
  const [externalModelId, setExternalModelId] = useState<string | null>(null);
  const [highlightedAssumptionId, setHighlightedAssumptionId] = useState<string | null>(null);
  const [highlightedNodeId, setHighlightedNodeId] = useState<string | null>(null);
  const [highlightedAnnotationId, setHighlightedAnnotationId] = useState<string | null>(null);

  const [syncTick, setSyncTick] = useState(0);

  // Unified Right Context Drawer (Margin Annotations + Source Inspector)
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<ContextDrawerTab>('annotations');
  const [draftAnnTarget, setDraftAnnTarget] = useState<AnnotationDraftTarget | null>(null);
  const [inspectedSource, setInspectedSource] = useState<SourceContent | null>(null);
  const [inspectedAnchor, setInspectedAnchor] = useState<SourceAnchor | null>(null);

  // Create Project Dialog
  const [createOpen, setCreateOpen] = useState(false);
  const [newSlug, setNewSlug] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newEntities, setNewEntities] = useState('');
  const [newDirection, setNewDirection] = useState('持续跟踪');
  const [newThesis, setNewThesis] = useState('');
  const [newFalsifier, setNewFalsifier] = useState('');
  const [createError, setCreateError] = useState('');
  const [creating, setCreating] = useState(false);

  const refreshProjects = useCallback(async () => {
    try {
      const res = await studioApi.listProjects();
      setProjects(res.projects);
      setActiveSlug((prev) => {
        if (prev && res.projects.some((p) => p.slug === prev)) return prev;
        return res.projects[0]?.slug || '';
      });
    } finally {
      setLoadingProjects(false);
    }
  }, []);

  useEffect(() => {
    refreshProjects().catch(() => setLoadingProjects(false));
  }, [refreshProjects]);

  useEffect(() => {
    const params = new URLSearchParams();
    if (activeView === 'market-desk') {
      params.set('view', 'market-desk');
    } else if (activeView === 'components') {
      params.set('view', 'components');
    } else if (activeSlug) {
      params.set('project', activeSlug);
      params.set('surface', activeSurface);
    }
    const qs = params.toString();
    const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}`;
    window.history.replaceState(null, '', nextUrl);
  }, [activeView, activeSlug, activeSurface]);

  const loadActiveProject = useCallback(async (slug: string) => {
    if (!slug) {
      setProjectData(null);
      setBeliefs([]);
      setAnnotations([]);
      setThreads([]);
      setFocus(null);
      return;
    }
    const [detail, beliefsRes, annsRes, threadsRes, focusRes] = await Promise.all([
      studioApi.getProject(slug, true),
      studioApi.listBeliefs(slug).catch(() => ({ beliefs: [] })),
      studioApi.listAnnotations(slug).catch(() => ({ annotations: [] })),
      studioApi.listThreads(slug).catch(() => ({ threads: [] })),
      studioApi.getFocus(slug).catch(() => null),
    ]);
    setProjectData(detail);
    setBeliefs(beliefsRes.beliefs);
    setAnnotations(annsRes.annotations);
    setThreads(threadsRes.threads);
    setFocus(focusRes);

    // Preload human-readable source anchor labels & model assumption labels (eliminates raw IDs in UI pills)
    const srcAids = detail.assets.base.filter((a) => a.kind === 'source').map((a) => a.aid);
    const modelAids = detail.assets.models.filter((a) => a.kind === 'model').map((a) => a.aid);
    Promise.all([
      Promise.all(
        srcAids.map((aid) => studioApi.getAsset<SourceContent>(slug, aid).then((r) => r.content).catch(() => null)),
      ),
      Promise.all(
        modelAids.map((aid) =>
          studioApi.getAsset<Record<string, unknown>>(slug, aid).then((r) => r.content).catch(() => null),
        ),
      ),
    ]).then(([sourcesLoaded, modelsLoaded]) => {
      const sMap: Record<string, string> = {};
      for (const s of sourcesLoaded) {
        if (!s) continue;
        sMap[s.source_id] = s.title || s.source_id;
        for (const anc of s.anchors ?? []) {
          sMap[`${s.source_id}#${anc.anchor_id}`] = anc.label || s.title || anc.anchor_id;
        }
      }
      setSourceLabelMap(sMap);

      const aMap: Record<string, string> = {};
      for (const m of modelsLoaded) {
        if (!m || typeof m !== 'object') continue;
        const mid = String(m.model_id || '');
        if (mid && typeof m.title === 'string') aMap[mid] = m.title;
        const assumptions = Array.isArray(m.assumptions)
          ? (m.assumptions as Array<Record<string, unknown>>)
          : [];
        for (const a of assumptions) {
          if (typeof a.id === 'string' && typeof a.label === 'string') {
            aMap[`${mid}#assumption=${a.id}`] = a.label;
          }
        }
        const nodes = Array.isArray(m.nodes) ? (m.nodes as Array<Record<string, unknown>>) : [];
        for (const n of nodes) {
          if (typeof n.id === 'string' && typeof n.label === 'string') {
            aMap[`${mid}#node=${n.id}`] = n.label;
          }
        }
      }
      setAssumptionLabelMap(aMap);
    });
  }, []);

  useEffect(() => {
    if (!activeSlug) {
      setProjectData(null);
      return;
    }
    loadActiveProject(activeSlug).catch(() => {});
  }, [activeSlug, syncTick, loadActiveProject]);

  useEffect(() => {
    setInspectedSource(null);
    setInspectedAnchor(null);
    setDraftAnnTarget(null);
    setSelectedRoundId(null);
    setHighlightedBeliefId(null);
    setHighlightedItemId(null);
    setHighlightedAnnotationId(null);
    setHighlightedAssumptionId(null);
  }, [activeSlug]);

  // Silent real-time SSE file-watcher sync (re-fetches persisted status on open/reconnect too)
  useEffect(() => {
    if (!activeSlug) return;
    const es = new EventSource(`/api/v1/projects/${encodeURIComponent(activeSlug)}/events`);
    const triggerRefresh = () => {
      setSyncTick((t) => t + 1);
      refreshProjects().catch(() => {});
    };
    es.addEventListener('change', triggerRefresh);
    es.addEventListener('open', triggerRefresh);
    return () => {
      es.removeEventListener('change', triggerRefresh);
      es.removeEventListener('open', triggerRefresh);
      es.close();
    };
  }, [activeSlug, refreshProjects]);

  const resolveSourceLabel = useCallback(
    (rawRef: string): string => {
      const clean = rawRef.replace(/^@?source:/, '');
      if (sourceLabelMap[clean]) return sourceLabelMap[clean];
      const [sid] = clean.split('#');
      if (sid && sourceLabelMap[sid]) return sourceLabelMap[sid];
      return '参考来源';
    },
    [sourceLabelMap],
  );

  const resolveUriLabel = useCallback(
    (uri: string, fallback?: string): string => {
      if (fallback && fallback.trim()) return fallback.trim();
      const parsed = parseRsUri(uri);
      if (!parsed) return formatRsPillLabel(uri);
      if (parsed.kind === 'belief') {
        const hit = beliefs.find((b) => b.belief_id === parsed.id);
        return hit?.title ? `判断 · ${hit.title}` : '关联判断';
      }
      if (parsed.kind === 'annotation') {
        const hit = annotations.find((a) => a.annotation_id === parsed.id);
        return hit?.target_label ? `批注 · ${hit.target_label}` : '页边批注';
      }
      if (parsed.kind === 'thread') {
        const hit = threads.find((t) => t.round_id === parsed.id);
        return hit?.title ? `探索 · ${hit.title}` : '探索回合';
      }
      if (parsed.kind === 'doc') {
        const hit = projectData?.assets.research.find((a) => a.aid === `research/${parsed.id}.md`);
        return hit?.title ? `文稿 · ${hit.title.split(/[：:]/)[0]}` : '研究文稿';
      }
      if (parsed.kind === 'chart') {
        const hit = projectData?.assets.research.find((a) => a.aid === `research/charts/${parsed.id}.json`);
        return hit?.title ? `图表 · ${hit.title}` : '研究图表';
      }
      if (parsed.kind === 'table') {
        const list = parsed.layer === 'base' ? projectData?.assets.base : projectData?.assets.research;
        const hit = list?.find((a) => a.aid === `${parsed.layer}/tables/${parsed.id}.csv`);
        return hit?.title ? `数据表 · ${hit.title}` : '数据表';
      }
      if (parsed.kind === 'source') {
        const anc = parsed.fragment?.replace(/^anchor=/, '');
        return resolveSourceLabel(anc ? `${parsed.id}#${anc}` : parsed.id);
      }
      if (parsed.kind === 'model') {
        const key = parsed.fragment ? `${parsed.id}#${parsed.fragment}` : parsed.id;
        if (assumptionLabelMap[key]) return `模型 · ${assumptionLabelMap[key]}`;
        if (assumptionLabelMap[parsed.id]) return `模型 · ${assumptionLabelMap[parsed.id]}`;
        return '经营模型';
      }
      return formatRsPillLabel(uri);
    },
    [beliefs, annotations, threads, projectData, resolveSourceLabel, assumptionLabelMap],
  );

  const handleProjectMutated = useCallback(() => {
    setSyncTick((t) => t + 1);
    refreshProjects().catch(() => {});
  }, [refreshProjects]);

  const handleOpenCitation = useCallback((source: SourceContent, anchor?: SourceAnchor | null) => {
    setInspectedSource(source);
    setInspectedAnchor(anchor ?? null);
    setDrawerTab('source');
    setDrawerOpen(true);
  }, []);

  const handleOpenSourceRef = useCallback(
    async (rawRef: string) => {
      if (!activeSlug) return;
      const clean = rawRef.replace(/^@?source:/, '');
      const [sid, anchorId] = clean.split('#');
      if (!sid) return;
      try {
        const env = await studioApi.getAsset<SourceContent>(activeSlug, `base/sources/${sid}.json`);
        const matchedAnchor = anchorId
          ? env.content.anchors?.find((a) => a.anchor_id === anchorId) ?? null
          : env.content.anchors?.[0] ?? null;
        handleOpenCitation(env.content, matchedAnchor);
      } catch (err) {
        notify(friendlyErrorMessage(err), 'error');
      }
    },
    [activeSlug, handleOpenCitation, notify],
  );

  const handlePinToFocus = useCallback(
    async (uri: string, label: string, quote?: string) => {
      if (!activeSlug) return;
      try {
        const existing = (focus?.pinned_refs ?? []).map(normalizePinnedRef);
        const deduped = existing.filter((item) => item.uri !== uri);
        const nextRefs = [...deduped, { uri, label, ...(quote ? { quote: quote.slice(0, 160) } : {}) }];
        const updated = await studioApi.setFocus(activeSlug, {
          active_surface: activeSurface,
          active_target: uri,
          pinned_refs: nextRefs,
        });
        setFocus(updated);
        notify(`已将「${label}」加入当前焦点`);
      } catch (err) {
        notify(friendlyErrorMessage(err), 'error');
      }
    },
    [activeSlug, activeSurface, focus, notify],
  );

  const handleAnnotateTarget = useCallback((uri: string, label: string, quote?: string) => {
    setDraftAnnTarget({ target_uri: uri, target_label: label, quote });
    setDrawerTab('annotations');
    setDrawerOpen(true);
  }, []);

  const handleNavigateRsUri = useCallback(
    async (uri: string) => {
      const parsed = parseRsUri(uri);
      if (!parsed) return;
      if (parsed.slug !== activeSlug) {
        setActiveSlug(parsed.slug);
      }
      setActiveView('project');
      if (parsed.kind === 'belief') {
        setActiveSurface('beliefs');
        setHighlightedBeliefId(parsed.id);
        window.setTimeout(() => setHighlightedBeliefId(null), 2600);
      } else if (parsed.kind === 'thread') {
        setActiveSurface('threads');
        setSelectedRoundId(parsed.id);
        if (parsed.fragment?.startsWith('item=')) {
          const itemId = parsed.fragment.slice('item='.length);
          setHighlightedItemId(itemId);
          window.setTimeout(() => setHighlightedItemId(null), 2600);
        }
      } else if (parsed.kind === 'doc') {
        setActiveSurface('research');
        setExternalResearchAid(`research/${parsed.id}.md`);
      } else if (parsed.kind === 'chart') {
        setActiveSurface('research');
        setExternalResearchAid(`research/charts/${parsed.id}.json`);
      } else if (parsed.kind === 'table') {
        if (parsed.layer === 'base') {
          setActiveSurface('base');
          setExternalBaseAid(`base/tables/${parsed.id}.csv`);
        } else {
          setActiveSurface('research');
          setExternalResearchAid(`research/tables/${parsed.id}.csv`);
        }
      } else if (parsed.kind === 'model') {
        setActiveSurface('models');
        setExternalModelId(parsed.id);
        if (parsed.fragment?.startsWith('assumption=')) {
          const aid = parsed.fragment.slice('assumption='.length);
          setHighlightedAssumptionId(aid);
          setHighlightedNodeId(aid);
          window.setTimeout(() => setHighlightedAssumptionId(null), 2800);
        } else if (parsed.fragment?.startsWith('node=')) {
          const nid = parsed.fragment.slice('node='.length);
          setHighlightedNodeId(nid);
        }
      } else if (parsed.kind === 'source') {
        const anchorId = parsed.fragment?.replace(/^anchor=/, '');
        await handleOpenSourceRef(anchorId ? `${parsed.id}#${anchorId}` : parsed.id);
      } else if (parsed.kind === 'annotation') {
        setDrawerTab('annotations');
        setDrawerOpen(true);
        setHighlightedAnnotationId(parsed.id);
        window.setTimeout(() => setHighlightedAnnotationId(null), 2600);
      }
    },
    [activeSlug, handleOpenSourceRef],
  );

  const handleToggleDrawer = useCallback(async () => {
    if (drawerOpen) {
      setDrawerOpen(false);
      return;
    }
    if (!inspectedSource && activeSlug && projectData) {
      const firstSourceAid = projectData.assets.base.find((a) => a.kind === 'source')?.aid;
      if (firstSourceAid) {
        try {
          const env = await studioApi.getAsset<SourceContent>(activeSlug, firstSourceAid);
          setInspectedSource(env.content);
          setInspectedAnchor(env.content.anchors?.[0] ?? null);
        } catch {}
      }
    }
    setDrawerOpen(true);
  }, [drawerOpen, inspectedSource, activeSlug, projectData]);

  const handleCreateProject = async () => {
    const cleanSlug = newSlug
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (!cleanSlug || !newTitle.trim()) {
      setCreateError('请填写项目标题与英文目录名');
      return;
    }
    setCreating(true);
    setCreateError('');
    try {
      const entities = newEntities
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);

      await studioApi.initProject({
        slug: cleanSlug,
        title: newTitle.trim(),
        primary_entities: entities,
        stance: newThesis.trim()
          ? {
              direction: newDirection.trim() || '持续跟踪',
              thesis: newThesis.trim(),
              falsifier: newFalsifier.trim() || undefined,
              updated_at: new Date().toISOString().slice(0, 10),
            }
          : undefined,
      });

      const starterMd = `# ${newTitle.trim()}\n\n## 核心判断\n\n${
        newThesis.trim() || '在此记录研究问题、初步判断与待验证证据。'
      }\n\n## 关键分歧与跟踪指标\n\n- **主要分歧**：\n- **后续观察点**：\n`;
      await studioApi.putAsset(cleanSlug, 'research/overview.md', starterMd);

      setCreateOpen(false);
      setNewSlug('');
      setNewTitle('');
      setNewEntities('');
      setNewThesis('');
      setNewFalsifier('');
      notify('项目已创建');
      await refreshProjects();
      setActiveSlug(cleanSlug);
      setActiveSurface('beliefs');
      setActiveView('project');
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : '创建项目失败');
    } finally {
      setCreating(false);
    }
  };

  const currentProjectData =
    projectData && projectData.project.slug === activeSlug ? projectData : null;

  const pendingReviewCount = useMemo(
    () => threads.filter((t) => t.status === 'ready_for_review' && t.counts.pending > 0).length,
    [threads],
  );
  const openAnnCount = useMemo(
    () => annotations.filter((a) => a.status !== 'resolved').length,
    [annotations],
  );

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-background-full text-text-primary">
      {/* BoardUI Floating Rounded Left Sidebar */}
      <aside aria-label="主导航" className="w-[260px] shrink-0 p-3 pe-0">
        <div className="flex h-full flex-col rounded-3xl bg-background-secondary-default p-3">
          {/* Brand Header */}
          <div className="flex items-center gap-2.5 px-2 pt-1 pb-3">
            <div className="flex size-8 items-center justify-center rounded-xl bg-linear-to-b from-accent-500 to-accent-600 text-white shadow-xs">
              <RiStackFill className="size-4" />
            </div>
            <span className="text-body-semibold tracking-tight text-text-primary">
              Research Studio
            </span>
          </div>

          {/* Global Navigation */}
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => setActiveView('market-desk')}
              className={cx(
                'flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-body-2-medium transition-all duration-150',
                activeView === 'market-desk'
                  ? 'bg-background-inner-default text-text-primary shadow-card'
                  : 'text-text-secondary hover:bg-background-secondary-hover/70 hover:text-text-primary',
              )}
            >
              <RiLineChartLine
                className={cx(
                  'size-4 shrink-0',
                  activeView === 'market-desk'
                    ? 'text-accent-600 dark:text-accent-400'
                    : 'text-foreground-icon-secondary',
                )}
              />
              <span>市场数据</span>
            </button>
          </div>

          {/* Project List Header */}
          <div className="mt-5 flex items-center justify-between px-2.5 pb-1.5">
            <span className="text-caption-1-semibold text-text-tertiary">
              研究项目 ({projects.length})
            </span>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-caption-1-medium text-text-secondary transition-colors hover:bg-background-inner-default hover:text-text-primary"
            >
              <RiAddLine className="size-3.5" />
              <span>新建</span>
            </button>
          </div>

          {/* Project Cards */}
          <nav aria-label="研究项目列表" className="flex-1 space-y-1.5 overflow-y-auto pb-2">
            {loadingProjects && projects.length === 0 ? (
              <div className="px-3 py-4 text-caption-1-regular text-text-tertiary">加载中…</div>
            ) : projects.length === 0 ? (
              <div className="rounded-2xl bg-background-inner-default/60 p-3.5 text-caption-1-regular leading-relaxed text-text-tertiary">
                暂无研究项目，点击右上角「新建」开始。
              </div>
            ) : (
              projects.map((p) => {
                const selected = activeView === 'project' && activeSlug === p.slug;
                const stanceDir =
                  typeof p.stance === 'object' && p.stance !== null && p.stance.direction
                    ? String(p.stance.direction).split('·')[0]?.trim()
                    : null;
                const firstEntity = p.primary_entities?.[0]
                  ? formatEntityLabel(p.primary_entities[0])
                  : null;

                return (
                  <button
                    key={p.slug}
                    type="button"
                    onClick={() => {
                      setActiveSlug(p.slug);
                      setActiveView('project');
                    }}
                    className={cx(
                      'group block w-full cursor-pointer rounded-2xl p-3 text-left transition-all duration-150',
                      selected
                        ? 'bg-background-inner-default shadow-card'
                        : 'hover:bg-background-secondary-hover/70',
                    )}
                  >
                    <div className="flex min-w-0 items-center justify-between gap-2">
                      <span
                        className={cx(
                          'truncate text-body-2-medium',
                          selected
                            ? 'font-semibold text-text-primary'
                            : 'text-text-secondary group-hover:text-text-primary',
                        )}
                      >
                        {p.title || p.slug}
                      </span>
                      {selected && pendingReviewCount > 0 && (
                        <span
                          title={`${pendingReviewCount} 轮待审阅`}
                          className="size-2 shrink-0 rounded-full bg-accent-600 dark:bg-accent-400"
                        />
                      )}
                    </div>
                    {(firstEntity || stanceDir) && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {firstEntity && (
                          <span
                            className={cx(
                              'rounded-md px-1.5 py-0.5 font-mono text-[10.5px]',
                              selected
                                ? 'bg-background-secondary-default text-text-secondary'
                                : 'bg-background-inner-default/80 text-text-tertiary',
                            )}
                          >
                            {firstEntity}
                          </span>
                        )}
                        {stanceDir && (
                          <span className="rounded-md bg-accent-100 px-1.5 py-0.5 text-[10.5px] font-medium text-accent-700 dark:bg-accent-950 dark:text-accent-300">
                            {stanceDir}
                          </span>
                        )}
                      </div>
                    )}
                  </button>
                );
              })
            )}
          </nav>

          {/* Footer: Component System + Official BoardUI ThemeToggle */}
          <div className="mt-2 flex items-center justify-between border-t border-separator-border/70 px-1 pt-2.5">
            <button
              type="button"
              onClick={() => setActiveView('components')}
              className={cx(
                'inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-caption-1-medium transition-colors',
                activeView === 'components'
                  ? 'bg-background-inner-default font-semibold text-text-primary shadow-card'
                  : 'text-text-secondary hover:bg-background-secondary-hover/70 hover:text-text-primary',
              )}
            >
              <RiLayoutGridLine className="size-3.5" />
              <span>组件库</span>
            </button>
            <ThemeSwitch />
          </div>
        </div>
      </aside>

      {/* Main Content Workspace */}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {activeView === 'market-desk' ? (
          <>
            <header className="flex shrink-0 items-center justify-between px-7 pt-5 pb-2">
              <div>
                <h1 className="text-title-3-semibold tracking-tight text-text-primary">市场数据</h1>
                <p className="text-caption-1-regular text-text-tertiary">
                  查询 A 股、美股与港股行情、标准化财报及公告原文
                </p>
              </div>
              {activeSlug && (
                <Button variant="secondary" size="sm" onPress={() => setActiveView('project')}>
                  返回研究项目
                </Button>
              )}
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <MarketDataDesk
                projects={projects}
                onImportedToProject={(slug) => {
                  setActiveSlug(slug);
                  setActiveSurface('base');
                  setActiveView('project');
                  handleProjectMutated();
                }}
              />
            </div>
          </>
        ) : activeView === 'components' ? (
          <>
            <header className="flex shrink-0 items-center justify-between px-7 pt-5 pb-2">
              <div>
                <h1 className="text-title-3-semibold tracking-tight text-text-primary">
                  界面与图表组件库
                </h1>
                <p className="text-caption-1-regular text-text-tertiary">
                  统一管理交互基础控件、指标卡与投研图表视觉规范
                </p>
              </div>
              {activeSlug && (
                <Button variant="secondary" size="sm" onPress={() => setActiveView('project')}>
                  返回研究项目
                </Button>
              )}
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <ComponentSystemSurface />
            </div>
          </>
        ) : currentProjectData ? (
          <>
            {/* Compact Single-Row Top Bar */}
            <header className="flex shrink-0 items-center justify-between gap-3 px-7 pt-4 pb-2">
              <div className="flex min-w-0 items-center gap-2.5 overflow-hidden">
                <h1 className="truncate text-title-3-semibold tracking-tight text-text-primary">
                  {currentProjectData.project.title}
                </h1>
                <div className="hidden shrink-0 items-center gap-1.5 2xl:flex">
                  {(currentProjectData.project.primary_entities ?? []).slice(0, 1).map((ent, idx) => (
                    <span
                      key={idx}
                      className="max-w-[160px] shrink-0 truncate whitespace-nowrap rounded-full bg-background-secondary-default px-2.5 py-0.5 font-mono text-caption-2-medium text-text-secondary"
                    >
                      {formatEntityLabel(ent)}
                    </span>
                  ))}
                </div>
                {pendingReviewCount > 0 && activeSurface !== 'threads' && (
                  <button
                    type="button"
                    onClick={() => setActiveSurface('threads')}
                    className="hidden shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full bg-accent-100 px-2.5 py-0.5 text-caption-2-semibold text-accent-700 transition-colors hover:bg-accent-200/70 lg:inline-flex dark:bg-accent-950 dark:text-accent-300"
                  >
                    <span className="size-1.5 rounded-full bg-accent-600 dark:bg-accent-400" />
                    <span>{pendingReviewCount} 轮待审阅</span>
                  </button>
                )}
              </div>

              {/* Five Peer Surfaces: 认知 (Default) / 探索 / 文稿 / 模型 / 资料 */}
              <div className="flex shrink-0 items-center gap-2">
                <SegmentedControl
                  ariaLabel="项目视图切换"
                  value={activeSurface}
                  onChange={setActiveSurface}
                  options={[
                    {
                      id: 'beliefs',
                      label: '认知',
                      icon: <RiCompass3Line className="size-3.5" />,
                    },
                    {
                      id: 'threads',
                      label: pendingReviewCount > 0 ? `探索 (${pendingReviewCount})` : '探索',
                      icon: <RiGitBranchLine className="size-3.5" />,
                    },
                    {
                      id: 'research',
                      label: '文稿',
                      icon: <RiBookOpenLine className="size-3.5" />,
                    },
                    {
                      id: 'models',
                      label: '模型',
                      icon: <RiEqualizer2Line className="size-3.5" />,
                    },
                    {
                      id: 'base',
                      label: '资料',
                      icon: <RiDatabase2Line className="size-3.5" />,
                    },
                  ]}
                />

                <Button
                  variant={drawerOpen ? 'tertiary' : 'secondary'}
                  size="sm"
                  icon={<RiChatQuoteLine className="size-3.5" />}
                  onPress={handleToggleDrawer}
                >
                  {openAnnCount > 0 ? `批注与原文 (${openAnnCount})` : '批注与原文'}
                </Button>
              </div>
            </header>

            <div className="flex min-h-0 flex-1 overflow-hidden">
              <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
                <div className="min-h-0 flex-1 overflow-hidden">
                  <motion.div
                    key={`${activeSlug}-${activeSurface}`}
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                    className="h-full min-w-0 overflow-hidden"
                  >
                      {activeSurface === 'beliefs' && (
                        <BeliefBoardSurface
                          projectSlug={activeSlug}
                          projectData={currentProjectData}
                          beliefs={beliefs}
                          threads={threads}
                          highlightedBeliefId={highlightedBeliefId}
                          resolveUriLabel={resolveUriLabel}
                          resolveSourceLabel={resolveSourceLabel}
                          onPinToFocus={handlePinToFocus}
                          onAnnotateTarget={handleAnnotateTarget}
                          onOpenSourceRef={handleOpenSourceRef}
                          onNavigateRsUri={handleNavigateRsUri}
                          onOpenThread={(rid) => {
                            setSelectedRoundId(rid);
                            setActiveSurface('threads');
                          }}
                          onMutated={handleProjectMutated}
                        />
                      )}
                      {activeSurface === 'threads' && (
                        <ThreadsReviewSurface
                          projectSlug={activeSlug}
                          threads={threads}
                          beliefs={beliefs}
                          selectedRoundId={selectedRoundId}
                          highlightedItemId={highlightedItemId}
                          syncTick={syncTick}
                          resolveUriLabel={resolveUriLabel}
                          resolveSourceLabel={resolveSourceLabel}
                          onSelectRound={setSelectedRoundId}
                          onNavigateRsUri={handleNavigateRsUri}
                          onOpenSourceRef={handleOpenSourceRef}
                          onPinToFocus={handlePinToFocus}
                          onAnnotateTarget={handleAnnotateTarget}
                          onMutated={handleProjectMutated}
                        />
                      )}
                      {activeSurface === 'research' && (
                        <ResearchSurface
                          projectSlug={activeSlug}
                          projectData={currentProjectData}
                          syncTick={syncTick}
                          externalSelectedAid={externalResearchAid}
                          onOpenCitation={handleOpenCitation}
                          onNavigateRsUri={handleNavigateRsUri}
                          onPinToFocus={handlePinToFocus}
                          onAnnotateTarget={handleAnnotateTarget}
                          onProjectMutated={handleProjectMutated}
                        />
                      )}
                      {activeSurface === 'models' && (
                        <AssumptionLabSurface
                          projectSlug={activeSlug}
                          projectData={currentProjectData}
                          beliefs={beliefs}
                          threads={threads}
                          syncTick={syncTick}
                          externalModelId={externalModelId}
                          highlightedAssumptionId={highlightedAssumptionId}
                          highlightedNodeId={highlightedNodeId}
                          onPinToFocus={handlePinToFocus}
                          onAnnotateTarget={handleAnnotateTarget}
                          onNavigateRsUri={handleNavigateRsUri}
                          onOpenSourceRef={handleOpenSourceRef}
                          onOpenThread={(rid, itemId) => {
                            setSelectedRoundId(rid);
                            if (itemId) {
                              setHighlightedItemId(itemId);
                              window.setTimeout(() => setHighlightedItemId(null), 2600);
                            }
                            setActiveSurface('threads');
                          }}
                          onProjectMutated={handleProjectMutated}
                        />
                      )}
                      {activeSurface === 'base' && (
                        <BaseDossierSurface
                          projectSlug={activeSlug}
                          projectData={currentProjectData}
                          syncTick={syncTick}
                          externalSelectedAid={externalBaseAid}
                          onInspectSource={handleOpenCitation}
                          onProjectMutated={handleProjectMutated}
                        />
                      )}
                  </motion.div>
                </div>

                {/* Compact Bottom Live Focus & Handoff Bar */}
                <FocusBar
                  projectSlug={activeSlug}
                  projectTitle={currentProjectData.project.title || activeSlug}
                  focus={focus}
                  onFocusUpdated={setFocus}
                  onNavigateRsUri={handleNavigateRsUri}
                  onOpenAnnotations={() => {
                    setDrawerTab('annotations');
                    setDrawerOpen(true);
                  }}
                />
              </div>

              {/* Unified Right Slide-Over Context Drawer */}
              <WorkspaceContextDrawer
                open={drawerOpen}
                tab={drawerTab}
                onTabChange={setDrawerTab}
                onClose={() => setDrawerOpen(false)}
                projectSlug={activeSlug}
                annotations={annotations}
                highlightedAnnotationId={highlightedAnnotationId}
                draftTarget={draftAnnTarget}
                onClearDraftTarget={() => setDraftAnnTarget(null)}
                source={inspectedSource}
                activeAnchor={inspectedAnchor}
                onNavigateRsUri={handleNavigateRsUri}
                onPinToFocus={handlePinToFocus}
                onMutated={handleProjectMutated}
              />
            </div>
          </>
        ) : loadingProjects || activeSlug ? (
          <div className="flex flex-1 items-center justify-center p-8 text-body-2-regular text-text-tertiary">
            正在载入研究工作台…
          </div>
        ) : (
          <div className="flex flex-1 items-center justify-center p-8">
            <div className="max-w-[440px] rounded-3xl bg-background-secondary-default p-2">
              <div className="rounded-2xl bg-background-inner-default p-7 text-center shadow-card">
                <h2 className="text-headline-semibold text-text-primary">开始新的投研项目</h2>
                <p className="mt-2 text-body-2-regular leading-relaxed text-text-secondary">
                  围绕具体公司或行业分歧建立项目，先写下你的初步判断与怀疑，再随时与外部助手往返验证。
                </p>
                <div className="mt-5 flex items-center justify-center gap-2.5">
                  <Button variant="primary" size="md" onPress={() => setCreateOpen(true)}>
                    新建项目
                  </Button>
                  <Button variant="secondary" size="md" onPress={() => setActiveView('market-desk')}>
                    查看市场数据
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* New Project Modal */}
      <StudioDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="新建研究项目"
        subtitle="适用于个股深度研究、一级项目跟进或行业商业模式推演"
      >
        <div className="space-y-4">
          <div>
            <label className="block text-caption-1-medium text-text-secondary">项目标题</label>
            <input
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="例如：澜起科技：DDR5 子代渗透与 AI 运力芯片放量"
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-caption-1-medium text-text-secondary">
                目录标识（英文或拼音）
              </label>
              <input
                type="text"
                value={newSlug}
                onChange={(e) => setNewSlug(e.target.value)}
                placeholder="例如：sh688008-montage"
                className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 font-mono text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-caption-1-medium text-text-secondary">
                关联代码或公司（可选）
              </label>
              <input
                type="text"
                value={newEntities}
                onChange={(e) => setNewEntities(e.target.value)}
                placeholder="例如：688008.SH"
                className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 font-mono text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-caption-1-medium text-text-secondary">当前方向</label>
              <input
                type="text"
                value={newDirection}
                onChange={(e) => setNewDirection(e.target.value)}
                placeholder="偏多 / 观察 / 行业专题"
                className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-caption-1-medium text-text-secondary">
                关键跟踪指标（可选）
              </label>
              <input
                type="text"
                value={newFalsifier}
                onChange={(e) => setNewFalsifier(e.target.value)}
                placeholder="例如：PCIe Retimer 单季出货与互连毛利率变化"
                className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-caption-1-medium text-text-secondary">
              核心问题或初步观点（可选）
            </label>
            <textarea
              rows={3}
              value={newThesis}
              onChange={(e) => setNewThesis(e.target.value)}
              placeholder="简要记录当前想弄清的业务问题或核心判断"
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 text-body-2-regular leading-relaxed text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none"
            />
          </div>

          {createError && <p className="text-caption-1-medium text-rose-500">{createError}</p>}

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" onPress={() => setCreateOpen(false)}>
              取消
            </Button>
            <Button variant="primary" loading={creating} onPress={handleCreateProject}>
              创建项目
            </Button>
          </div>
        </div>
      </StudioDialog>
    </div>
  );
}

export function App() {
  return (
    <DirectionProvider locale="zh-CN">
      <ToastProvider>
        <StudioShell />
      </ToastProvider>
    </DirectionProvider>
  );
}
