import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MotionConfig, motion } from 'motion/react';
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
  RiRefreshLine,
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
import { resolveProjectStance } from './lib/format';
import { I18nProvider, LOCALE_STORAGE_KEY, useI18n } from './lib/i18n';
import { BeliefBoardSurface } from './views/BeliefBoardSurface';
import { FocusBar } from './views/FocusBar';
import type {
  AnnotationDraftTarget,
  ContextDrawerTab,
} from './views/WorkspaceContextDrawer';

const AssumptionLabSurface = lazy(() =>
  import('./views/AssumptionLabSurface').then((m) => ({ default: m.AssumptionLabSurface })),
);
const BaseDossierSurface = lazy(() =>
  import('./views/BaseDossierSurface').then((m) => ({ default: m.BaseDossierSurface })),
);
const ComponentSystemSurface = lazy(() =>
  import('./views/ComponentSystemSurface').then((m) => ({ default: m.ComponentSystemSurface })),
);
const MarketDataDesk = lazy(() =>
  import('./views/MarketDataDesk').then((m) => ({ default: m.MarketDataDesk })),
);
const ResearchSurface = lazy(() =>
  import('./views/ResearchSurface').then((m) => ({ default: m.ResearchSurface })),
);
const ThreadsReviewSurface = lazy(() =>
  import('./views/ThreadsReviewSurface').then((m) => ({ default: m.ThreadsReviewSurface })),
);
const WorkspaceContextDrawer = lazy(() =>
  import('./views/WorkspaceContextDrawer').then((m) => ({ default: m.WorkspaceContextDrawer })),
);

function SurfaceLoadingFallback({ label }: { label: string }) {
  return (
    <div className="flex h-full items-center justify-center p-8 text-body-2-regular text-text-tertiary">
      {label}
    </div>
  );
}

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
  if (typeof entity === 'string') {
    return entity.replace(/^CN\.(SH|SZ|BJ)\./, '$1 ').replace(/^US\./, 'NASDAQ: ');
  }
  const rawTicker = entity.ticker || entity.instrument_id;
  if (rawTicker) {
    const t = String(rawTicker);
    if (t.startsWith('US.')) return `NASDAQ: ${t.slice(3)}`;
    if (/^CN\.(SH|SZ|BJ)\.\d+$/.test(t)) {
      const [, exch, code] = t.split('.');
      return `${code}.${exch}`;
    }
    if (t.startsWith('HK.')) return `${t.slice(3)}.HK`;
    return t;
  }
  const label = entity.label || entity.name || entity.id;
  return label ? String(label) : JSON.stringify(entity);
}

function extractCompactStance(stance: ProjectMeta['stance']): string | null {
  const raw =
    typeof stance === 'string'
      ? stance
      : resolveProjectStance(stance).direction;
  if (!raw) return null;
  return raw.split(/[·(（]/)[0]?.trim() || null;
}

function StudioShell() {
  const { notify } = useStudioToast();
  const { locale, setLocale, tr } = useI18n();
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
  const [modelSpecsById, setModelSpecsById] = useState<Record<string, Record<string, unknown>>>({});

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
  const [demoMode, setDemoMode] = useState(false);
  const [resettingDemo, setResettingDemo] = useState(false);

  // Unified Right Context Drawer (Margin Annotations + Source Inspector)
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerEverOpened, setDrawerEverOpened] = useState(false);
  const [drawerTab, setDrawerTab] = useState<ContextDrawerTab>('annotations');
  const [draftAnnTarget, setDraftAnnTarget] = useState<AnnotationDraftTarget | null>(null);
  const [inspectedSource, setInspectedSource] = useState<SourceContent | null>(null);
  const [inspectedAnchor, setInspectedAnchor] = useState<SourceAnchor | null>(null);

  // Create Project Dialog
  const [createOpen, setCreateOpen] = useState(false);
  const [newSlug, setNewSlug] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newEntities, setNewEntities] = useState('');
  const [newDirection, setNewDirection] = useState(() => tr('持续跟踪', 'Active Tracking'));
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
    let active = true;
    studioApi
      .getDemoStatus()
      .then((status) => {
        if (!active) return;
        setDemoMode(Boolean(status.demo_mode));
        if (status.demo_mode && status.default_locale) {
          const urlLang = new URLSearchParams(window.location.search).get('lang');
          const savedLang = window.localStorage.getItem(LOCALE_STORAGE_KEY);
          if (!urlLang && !savedLang) {
            setLocale(status.default_locale);
          }
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [setLocale]);

  const handleResetDemo = useCallback(async () => {
    setResettingDemo(true);
    try {
      const res = await studioApi.resetDemoSandbox();
      setProjects(res.projects);
      const nextSlug = res.projects.some((p) => p.slug === activeSlug)
        ? activeSlug
        : res.projects[0]?.slug || '';
      setActiveSlug(nextSlug);
      setSyncTick((t) => t + 1);
      notify(
        tr('沙箱已重置为初始演示状态', 'Demo sandbox reset to pristine state'),
        'success',
      );
    } catch (err) {
      notify(
        friendlyErrorMessage(err instanceof Error ? err.message : 'reset_failed'),
        'error',
      );
    } finally {
      setResettingDemo(false);
    }
  }, [activeSlug, notify, tr]);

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

  const projectLoadSeqRef = useRef(0);

  const loadActiveProject = useCallback(async (slug: string) => {
    const seq = ++projectLoadSeqRef.current;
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
    if (seq !== projectLoadSeqRef.current) return;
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
      if (seq !== projectLoadSeqRef.current) return;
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
      const specsMap: Record<string, Record<string, unknown>> = {};
      for (const m of modelsLoaded) {
        if (!m || typeof m !== 'object') continue;
        const mid = String(m.model_id || '');
        if (mid) specsMap[mid] = m;
        if (mid && typeof m.title === 'string') aMap[mid] = m.title;
        const assumptions = Array.isArray(m.assumptions)
          ? (m.assumptions as Array<Record<string, unknown>>)
          : [];
        for (const a of assumptions) {
          if (typeof a.id === 'string' && typeof a.label === 'string') {
            aMap[`${mid}#assumption=${a.id}`] = a.label;
            aMap[`${mid}#${a.id}`] = a.label;
          }
        }
        const nodes = Array.isArray(m.nodes) ? (m.nodes as Array<Record<string, unknown>>) : [];
        for (const n of nodes) {
          if (typeof n.id === 'string' && typeof n.label === 'string') {
            aMap[`${mid}#node=${n.id}`] = n.label;
            aMap[`${mid}#${n.id}`] = n.label;
          }
        }
      }
      setAssumptionLabelMap(aMap);
      setModelSpecsById(specsMap);
    });
  }, []);

  useEffect(() => {
    if (!activeSlug) {
      projectLoadSeqRef.current += 1;
      setProjectData(null);
      return;
    }
    loadActiveProject(activeSlug).catch(() => {});
  }, [activeSlug, syncTick, loadActiveProject]);

  useEffect(() => {
    setFocus(null);
    setInspectedSource(null);
    setInspectedAnchor(null);
    setDraftAnnTarget(null);
    setSelectedRoundId(null);
    setHighlightedBeliefId(null);
    setHighlightedItemId(null);
    setHighlightedAnnotationId(null);
    setHighlightedAssumptionId(null);
  }, [activeSlug]);

  useEffect(() => {
    if (drawerOpen) setDrawerEverOpened(true);
  }, [drawerOpen]);

  // Silent real-time SSE file-watcher sync (skips initial open to avoid double-fetching on mount; refreshes on reconnects & disk changes)
  useEffect(() => {
    if (!activeSlug) return;
    const es = new EventSource(`/api/v1/projects/${encodeURIComponent(activeSlug)}/events`);
    let openedOnce = false;
    const triggerRefresh = () => {
      setSyncTick((t) => t + 1);
      refreshProjects().catch(() => {});
    };
    const handleOpen = () => {
      if (!openedOnce) {
        openedOnce = true;
        return;
      }
      triggerRefresh();
    };
    es.addEventListener('change', triggerRefresh);
    es.addEventListener('open', handleOpen);
    return () => {
      es.removeEventListener('change', triggerRefresh);
      es.removeEventListener('open', handleOpen);
      es.close();
    };
  }, [activeSlug, refreshProjects]);

  const resolveSourceLabel = useCallback(
    (rawRef: string): string => {
      const clean = rawRef.replace(/^@?source:/, '');
      if (sourceLabelMap[clean]) return sourceLabelMap[clean];
      const [sid] = clean.split('#');
      if (sid && sourceLabelMap[sid]) return sourceLabelMap[sid];
      return tr('参考来源', 'Source');
    },
    [sourceLabelMap, tr],
  );

  const resolveUriLabel = useCallback(
    (uri: string, fallback?: string): string => {
      if (fallback && fallback.trim()) return fallback.trim();
      const parsed = parseRsUri(uri);
      if (!parsed) return formatRsPillLabel(uri, undefined, locale);
      if (parsed.kind === 'belief') {
        const hit = beliefs.find((b) => b.belief_id === parsed.id);
        return hit?.title ? `${tr('判断', 'Belief')} · ${hit.title}` : tr('关联判断', 'Linked Belief');
      }
      if (parsed.kind === 'annotation') {
        const hit = annotations.find((a) => a.annotation_id === parsed.id);
        return hit?.target_label ? `${tr('批注', 'Note')} · ${hit.target_label}` : tr('页边批注', 'Margin Note');
      }
      if (parsed.kind === 'thread') {
        const hit = threads.find((t) => t.round_id === parsed.id);
        return hit?.title ? `${tr('探索', 'Thread')} · ${hit.title}` : tr('探索回合', 'Exploration Round');
      }
      if (parsed.kind === 'doc') {
        const hit = projectData?.assets.research.find((a) => a.aid === `research/${parsed.id}.md`);
        const cleanDocTitle = hit?.title
          ? hit.title.split(/\s*[：—–]\s*|:\s+(?![^()]*\))/)[0]?.trim() || hit.title
          : '';
        return cleanDocTitle ? `${tr('文稿', 'Memo')} · ${cleanDocTitle}` : tr('研究文稿', 'Research Memo');
      }
      if (parsed.kind === 'chart') {
        const hit = projectData?.assets.research.find((a) => a.aid === `research/charts/${parsed.id}.json`);
        return hit?.title ? `${tr('图表', 'Chart')} · ${hit.title}` : tr('研究图表', 'Chart');
      }
      if (parsed.kind === 'table') {
        const list = parsed.layer === 'base' ? projectData?.assets.base : projectData?.assets.research;
        const hit = list?.find((a) => a.aid === `${parsed.layer}/tables/${parsed.id}.csv`);
        return hit?.title ? `${tr('数据表', 'Table')} · ${hit.title}` : tr('数据表', 'Table');
      }
      if (parsed.kind === 'source') {
        const anc = parsed.fragment?.replace(/^anchor=/, '');
        return resolveSourceLabel(anc ? `${parsed.id}#${anc}` : parsed.id);
      }
      if (parsed.kind === 'model') {
        const key = parsed.fragment ? `${parsed.id}#${parsed.fragment}` : parsed.id;
        if (assumptionLabelMap[key]) return `${tr('模型', 'Model')} · ${assumptionLabelMap[key]}`;
        if (assumptionLabelMap[parsed.id]) return `${tr('模型', 'Model')} · ${assumptionLabelMap[parsed.id]}`;
        return tr('经营模型', 'Operating Model');
      }
      return formatRsPillLabel(uri, undefined, locale);
    },
    [beliefs, annotations, threads, projectData, resolveSourceLabel, assumptionLabelMap, locale, tr],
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
        notify(tr(`已将「${label}」加入当前焦点`, `Pinned "${label}" to Live Focus`));
      } catch (err) {
        notify(friendlyErrorMessage(err), 'error');
      }
    },
    [activeSlug, activeSurface, focus, notify, tr],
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
        } else if (parsed.fragment) {
          setHighlightedAssumptionId(parsed.fragment);
          setHighlightedNodeId(parsed.fragment);
          window.setTimeout(() => setHighlightedAssumptionId(null), 2800);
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
      setCreateError(tr('请填写项目标题与英文目录名', 'Please provide both a project title and directory slug.'));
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
              direction: newDirection.trim() || tr('持续跟踪', 'Active Tracking'),
              thesis: newThesis.trim(),
              falsifier: newFalsifier.trim() || undefined,
              updated_at: new Date().toISOString().slice(0, 10),
            }
          : undefined,
      });

      const starterMd =
        locale === 'en'
          ? `# ${newTitle.trim()}\n\n## Core Thesis\n\n${
              newThesis.trim() || 'Document your research question, initial call, and evidence to verify.'
            }\n\n## Key Debates & Signposts\n\n- **Primary debate**:\n- **Key signposts**:\n`
          : `# ${newTitle.trim()}\n\n## 核心判断\n\n${
              newThesis.trim() || '在此记录研究问题、初步判断与待验证证据。'
            }\n\n## 关键分歧与跟踪指标\n\n- **主要分歧**：\n- **后续观察点**：\n`;
      await studioApi.putAsset(cleanSlug, 'research/overview.md', starterMd);

      setCreateOpen(false);
      setNewSlug('');
      setNewTitle('');
      setNewEntities('');
      setNewThesis('');
      setNewFalsifier('');
      notify(tr('项目已创建', 'Project created'));
      await refreshProjects();
      setActiveSlug(cleanSlug);
      setActiveSurface('beliefs');
      setActiveView('project');
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : tr('创建项目失败', 'Failed to create project'));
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
    <div className="flex h-screen w-screen overflow-hidden bg-[var(--bg-app-frame)] text-text-primary">
      {/* Seamless Architectural Left Rail */}
      <aside aria-label={tr('主导航', 'Primary navigation')} className="w-[264px] shrink-0 px-3 py-2.5">
        <div className="flex h-full flex-col">
          {/* Brand Lockup */}
          <div className="flex items-center gap-2.5 px-2 pt-1 pb-3.5">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-linear-to-br from-accent-500 to-accent-700 text-white shadow-xs ring-1 ring-white/20">
              <svg viewBox="0 0 24 24" className="size-4" fill="none" aria-hidden="true">
                <path
                  d="M4.5 17.5L9.8 10.8L13.8 14.2L19.5 6.8"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx="19.5" cy="6.8" r="2" fill="#fbbf24" />
              </svg>
            </div>
            <div className="min-w-0 leading-tight">
              <div className="truncate font-editorial text-[1.02rem] font-semibold tracking-tight text-text-primary">
                Research Studio
              </div>
              <div className="truncate font-mono text-[9.5px] font-medium tracking-widest uppercase text-text-tertiary">
                {tr('基本面投研工作台', 'Fundamental Research')}
              </div>
            </div>
          </div>

          {/* Global Navigation */}
          <div className="space-y-1">
            <button
              type="button"
              aria-current={activeView === 'market-desk' ? 'page' : undefined}
              onClick={() => setActiveView('market-desk')}
              className={cx(
                'flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-body-2-medium transition-all duration-150',
                activeView === 'market-desk'
                  ? 'bg-[var(--bg-surface)] font-semibold text-text-primary shadow-card ring-1 ring-[var(--border-card)]'
                  : 'text-text-secondary hover:bg-[var(--bg-hover)] hover:text-text-primary',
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
              <span>{tr('市场数据', 'Market Data')}</span>
            </button>
          </div>

          {/* Project List Header */}
          <div className="mt-5 flex items-center justify-between px-2.5 pb-1.5">
            <span className="text-[11px] font-semibold tracking-wider uppercase text-text-tertiary">
              {tr(`研究项目 (${projects.length})`, `Projects (${projects.length})`)}
            </span>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-0.5 text-caption-1-medium text-text-secondary transition-colors hover:bg-[var(--bg-surface)] hover:text-text-primary"
            >
              <RiAddLine className="size-3.5" />
              <span>{tr('新建', 'New')}</span>
            </button>
          </div>

          {/* Project Cards */}
          <nav aria-label={tr('研究项目列表', 'Research projects')} className="studio-scroll flex-1 space-y-1.5 overflow-y-auto pe-0.5 pb-2">
            {loadingProjects && projects.length === 0 ? (
              <div className="px-3 py-4 text-caption-1-regular text-text-tertiary">{tr('加载中…', 'Loading…')}</div>
            ) : projects.length === 0 ? (
              <div className="studio-card p-3.5 text-caption-1-regular leading-relaxed text-text-tertiary">
                {tr('暂无研究项目，点击右上角「新建」开始。', 'No research projects yet. Click "New" to start.')}
              </div>
            ) : (
              projects.map((p) => {
                const selected = activeView === 'project' && activeSlug === p.slug;
                const stanceDir = extractCompactStance(p.stance);
                const firstEntity = p.primary_entities?.[0]
                  ? formatEntityLabel(p.primary_entities[0])
                  : null;

                return (
                  <button
                    key={p.slug}
                    type="button"
                    aria-current={selected ? 'page' : undefined}
                    onClick={() => {
                      setActiveSlug(p.slug);
                      setActiveView('project');
                    }}
                    className={cx(
                      'group relative block w-full cursor-pointer rounded-xl px-3 py-2.5 text-left transition-all duration-150',
                      selected
                        ? 'bg-[var(--bg-surface)] shadow-card ring-1 ring-[var(--border-card)]'
                        : 'hover:bg-[var(--bg-hover)]/80',
                    )}
                  >
                    {selected && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-y-2.5 start-0 w-[3px] rounded-e-full bg-accent-600 dark:bg-accent-400"
                      />
                    )}
                    <div className="flex min-w-0 items-start justify-between gap-2">
                      <span
                        className={cx(
                          'line-clamp-2 text-[13px] leading-snug',
                          selected
                            ? 'font-semibold text-text-primary'
                            : 'font-medium text-text-secondary group-hover:text-text-primary',
                        )}
                      >
                        {p.title || p.slug}
                      </span>
                      {selected && pendingReviewCount > 0 && (
                        <span
                          title={tr(
                            `${pendingReviewCount} 轮待审阅`,
                            `${pendingReviewCount} ${pendingReviewCount === 1 ? 'round' : 'rounds'} pending review`,
                          )}
                          className="mt-1 size-2 shrink-0 rounded-full bg-accent-600 dark:bg-accent-400"
                        />
                      )}
                    </div>
                    {(firstEntity || stanceDir) && (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {firstEntity && (
                          <span
                            className={cx(
                              'rounded-md px-1.5 py-0.5 font-mono text-[10.5px] font-medium',
                              selected
                                ? 'bg-[var(--bg-well)] text-text-secondary'
                                : 'bg-[var(--bg-surface)]/80 text-text-tertiary',
                            )}
                          >
                            {firstEntity}
                          </span>
                        )}
                        {stanceDir && (
                          <span className="max-w-[136px] truncate rounded-md bg-accent-100/80 px-1.5 py-0.5 text-[10.5px] font-medium text-accent-700 dark:bg-accent-950/80 dark:text-accent-300">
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

          {/* Footer: Quiet Sandbox Indicator + Component System + Language Toggle + ThemeSwitch */}
          <div className="mt-2 space-y-1.5 border-t border-[var(--border-hairline)] px-1 pt-2.5">
            {demoMode && (
              <div className="flex items-center justify-between gap-2 px-1.5 py-0.5 text-[11px] text-text-tertiary">
                <span className="inline-flex items-center gap-1.5 truncate">
                  <span className="size-1.5 rounded-full bg-emerald-500" />
                  <span>{tr('示例沙箱模式', 'Sample Sandbox')}</span>
                </span>
                <button
                  type="button"
                  disabled={resettingDemo}
                  onClick={handleResetDemo}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-text-secondary transition-colors hover:bg-[var(--bg-surface)] hover:text-text-primary disabled:opacity-50"
                >
                  <RiRefreshLine className={cx('size-3', resettingDemo && 'animate-spin')} />
                  <span>{resettingDemo ? tr('重置中…', 'Resetting…') : tr('重置', 'Reset')}</span>
                </button>
              </div>
            )}
            <div className="flex items-center justify-between gap-1">
              <button
                type="button"
                aria-current={activeView === 'components' ? 'page' : undefined}
                onClick={() => setActiveView('components')}
                className={cx(
                  'inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1.5 text-caption-1-medium transition-colors',
                  activeView === 'components'
                    ? 'bg-[var(--bg-surface)] font-semibold text-text-primary shadow-card ring-1 ring-[var(--border-card)]'
                    : 'text-text-secondary hover:bg-[var(--bg-hover)] hover:text-text-primary',
                )}
              >
                <RiLayoutGridLine className="size-3.5" />
                <span>{tr('组件库', 'UI Kit')}</span>
              </button>
              <div className="flex items-center gap-1.5">
                <div
                  role="group"
                  aria-label={tr('语言切换', 'Language switch')}
                  className="inline-flex items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 shadow-2xs"
                >
                  <button
                    type="button"
                    lang="en"
                    aria-pressed={locale === 'en'}
                    onClick={() => setLocale('en')}
                    className={cx(
                      'min-w-7 cursor-pointer rounded-md px-2 py-0.5 text-center text-[10.5px] font-semibold leading-4 transition-colors',
                      locale === 'en'
                        ? 'bg-[var(--accent)] text-[var(--accent-contrast)]'
                        : 'text-text-tertiary hover:bg-[var(--bg-hover)] hover:text-text-primary',
                    )}
                  >
                    EN
                  </button>
                  <button
                    type="button"
                    lang="zh-CN"
                    aria-pressed={locale === 'zh'}
                    onClick={() => setLocale('zh')}
                    className={cx(
                      'min-w-7 cursor-pointer rounded-md px-2 py-0.5 text-center text-[10.5px] font-semibold leading-4 transition-colors',
                      locale === 'zh'
                        ? 'bg-[var(--accent)] text-[var(--accent-contrast)]'
                        : 'text-text-tertiary hover:bg-[var(--bg-hover)] hover:text-text-primary',
                    )}
                  >
                    中
                  </button>
                </div>
                <ThemeSwitch />
              </div>
            </div>
          </div>
        </div>
      </aside>

      {/* Framed Architectural Main Stage */}
      <main className="studio-stage-atmosphere my-2 me-2 flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-[var(--border-card)] shadow-[var(--shadow-studio-stage)]">
        {activeView === 'market-desk' ? (
          <>
            <header className="flex shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/85 px-6 py-3.5 backdrop-blur-md">
              <div>
                <div className="font-mono text-[10px] font-semibold tracking-widest uppercase text-accent-700 dark:text-accent-400">
                  {tr('跨市场证券与披露终端', 'MULTI-MARKET QUOTES · FACTS · FILINGS')}
                </div>
                <h1 className="studio-masthead-title mt-0.5 text-text-primary">
                  {tr('市场数据与财报底表', 'Market Data & Filings Desk')}
                </h1>
              </div>
              {activeSlug && (
                <Button variant="secondary" size="sm" onPress={() => setActiveView('project')}>
                  {tr('返回研究项目', 'Back to Project')}
                </Button>
              )}
            </header>
            <div className="studio-scroll min-h-0 flex-1 overflow-y-auto">
              <Suspense fallback={<SurfaceLoadingFallback label={tr('正在载入市场数据…', 'Loading Market Data…')} />}>
                <MarketDataDesk
                  projects={projects}
                  onImportedToProject={(slug) => {
                    setActiveSlug(slug);
                    setActiveSurface('base');
                    setActiveView('project');
                    handleProjectMutated();
                  }}
                />
              </Suspense>
            </div>
          </>
        ) : activeView === 'components' ? (
          <>
            <header className="flex shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/85 px-6 py-3.5 backdrop-blur-md">
              <div>
                <div className="font-mono text-[10px] font-semibold tracking-widest uppercase text-accent-700 dark:text-accent-400">
                  {tr('设计系统与图表原语', 'DESIGN SYSTEM & COMPOUND CHARTS')}
                </div>
                <h1 className="studio-masthead-title mt-0.5 text-text-primary">
                  {tr('界面与图表组件库', 'Interface & Chart System')}
                </h1>
              </div>
              {activeSlug && (
                <Button variant="secondary" size="sm" onPress={() => setActiveView('project')}>
                  {tr('返回研究项目', 'Back to Project')}
                </Button>
              )}
            </header>
            <div className="studio-scroll min-h-0 flex-1 overflow-y-auto">
              <Suspense fallback={<SurfaceLoadingFallback label={tr('正在载入组件库…', 'Loading UI Kit…')} />}>
                <ComponentSystemSurface />
              </Suspense>
            </div>
          </>
        ) : currentProjectData ? (
          <>
            {/* Signature Two-Tier Institutional Coverage Masthead */}
            <header className="shrink-0 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/86 px-6 pt-3 pb-3 backdrop-blur-md">
              {/* Row 1: Ticker Telemetry Strip + 5-Surface Switcher */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  {(currentProjectData.project.primary_entities ?? []).slice(0, 2).map((ent, idx) => (
                    <span
                      key={idx}
                      className={cx(
                        'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold',
                        idx === 0
                          ? 'border-[var(--border-strong)] bg-[var(--bg-well)] text-text-primary'
                          : 'hidden border-[var(--border-hairline)] bg-transparent text-text-tertiary 2xl:inline-flex',
                      )}
                    >
                      {idx === 0 && <span className="size-1.5 rounded-full bg-emerald-500" />}
                      {formatEntityLabel(ent)}
                    </span>
                  ))}
                  {extractCompactStance(currentProjectData.project.stance) && (
                    <span className="hidden whitespace-nowrap rounded-md bg-accent-100/85 px-2 py-0.5 text-[11px] font-semibold text-accent-800 sm:inline-flex dark:bg-accent-950 dark:text-accent-200">
                      {extractCompactStance(currentProjectData.project.stance)}
                    </span>
                  )}
                  <span className="hidden font-mono text-[11px] text-text-tertiary xl:inline">
                    {tr(
                      `${beliefs.filter((b) => !b.is_revised).length} 条活跃判断 · ${(currentProjectData.assets.base ?? []).filter((a) => a.kind === 'source').length} 份一手来源`,
                      `${beliefs.filter((b) => !b.is_revised).length} active beliefs · ${(currentProjectData.assets.base ?? []).filter((a) => a.kind === 'source').length} primary sources`,
                    )}
                  </span>
                  {pendingReviewCount > 0 && activeSurface !== 'threads' && (
                    <button
                      type="button"
                      onClick={() => setActiveSurface('threads')}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border border-amber-300/80 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900 transition-colors hover:bg-amber-100 dark:border-amber-700/60 dark:bg-amber-950/60 dark:text-amber-200"
                    >
                      <span className="size-1.5 rounded-full bg-amber-500" />
                      <span>
                        {tr(
                          `${pendingReviewCount} 轮提案待审`,
                          `${pendingReviewCount} ${pendingReviewCount === 1 ? 'round' : 'rounds'} ready`,
                        )}
                      </span>
                    </button>
                  )}
                </div>

                {/* Five Peer Surfaces: Beliefs / Threads / Memos / Models / Base */}
                <div className="flex shrink-0 items-center gap-2">
                  <SegmentedControl
                    ariaLabel={tr('项目视图切换', 'Switch project surface')}
                    size="sm"
                    value={activeSurface}
                    onChange={setActiveSurface}
                    options={[
                      {
                        id: 'beliefs',
                        label: tr('认知', 'Beliefs'),
                        icon: <RiCompass3Line className="size-3.5" />,
                      },
                      {
                        id: 'threads',
                        label:
                          pendingReviewCount > 0
                            ? `${tr('探索', 'Threads')} (${pendingReviewCount})`
                            : tr('探索', 'Threads'),
                        icon: <RiGitBranchLine className="size-3.5" />,
                      },
                      {
                        id: 'research',
                        label: tr('文稿', 'Memos'),
                        icon: <RiBookOpenLine className="size-3.5" />,
                      },
                      {
                        id: 'models',
                        label: tr('模型', 'Models'),
                        icon: <RiEqualizer2Line className="size-3.5" />,
                      },
                      {
                        id: 'base',
                        label: tr('资料', 'Sources'),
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
                    {openAnnCount > 0
                      ? `${tr('批注与原文', 'Notes & Sources')} (${openAnnCount})`
                      : tr('批注与原文', 'Notes & Sources')}
                  </Button>
                </div>
              </div>

              {/* Row 2: Full-Width Editorial Display Coverage Title */}
              <h1 className="studio-masthead-title mt-2 truncate text-text-primary" title={currentProjectData.project.title}>
                {currentProjectData.project.title}
              </h1>
            </header>

            <div className="relative flex min-h-0 flex-1 overflow-hidden">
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
                      {activeSurface !== 'beliefs' && (
                        <Suspense fallback={<SurfaceLoadingFallback label={tr('正在载入视图…', 'Loading surface…')} />}>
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
                              modelSpecsById={modelSpecsById}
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
                        </Suspense>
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
              {(drawerEverOpened || drawerOpen) && (
                <Suspense fallback={null}>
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
                </Suspense>
              )}
            </div>
          </>
        ) : loadingProjects || activeSlug ? (
          <div className="flex flex-1 items-center justify-center p-8 text-body-2-regular text-text-tertiary">
            {tr('正在载入研究工作台…', 'Loading Research Studio…')}
          </div>
        ) : (
          <div className="flex flex-1 items-center justify-center p-8">
            <div className="studio-card max-w-[440px] p-7 text-center">
              <h2 className="text-headline-semibold text-text-primary">
                {tr('开始新的投研项目', 'Start a New Research Project')}
              </h2>
              <p className="mt-2 text-body-2-regular leading-relaxed text-text-secondary">
                {tr(
                  '围绕具体公司或行业分歧建立项目，先写下你的初步判断与怀疑，再随时与外部助手往返验证。',
                  'Anchor a project around a company or industry debate. Record your calls and hunches first, then iterate with external agents.',
                )}
              </p>
              <div className="mt-5 flex items-center justify-center gap-2.5">
                <Button variant="primary" size="md" onPress={() => setCreateOpen(true)}>
                  {tr('新建项目', 'New Project')}
                </Button>
                <Button variant="secondary" size="md" onPress={() => setActiveView('market-desk')}>
                  {tr('查看市场数据', 'Explore Market Data')}
                </Button>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* New Project Modal */}
      <StudioDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={tr('新建研究项目', 'New Research Project')}
        subtitle={tr(
          '适用于个股深度研究、一级项目跟进或行业商业模式推演',
          'For public equity deep dives, private deals, or industry mechanism modeling',
        )}
      >
        <div className="space-y-4">
          <div>
            <label className="block text-caption-1-medium text-text-secondary">
              {tr('项目标题', 'Project Title')}
            </label>
            <input
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder={tr(
                '例如：澜起科技：DDR5 子代渗透与 AI 运力芯片放量',
                'e.g., Anthropic: Frontier Compute Economics & Enterprise Margin Inflection',
              )}
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-caption-1-medium text-text-secondary">
                {tr('目录标识（英文或拼音）', 'Directory Slug')}
              </label>
              <input
                type="text"
                value={newSlug}
                onChange={(e) => setNewSlug(e.target.value)}
                placeholder={tr('例如：sh688008-montage', 'e.g., anthropic-compute-economics')}
                className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 font-mono text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
              />
            </div>
            <div>
              <label className="block text-caption-1-medium text-text-secondary">
                {tr('关联代码或公司（可选）', 'Tickers / Entities (Optional)')}
              </label>
              <input
                type="text"
                value={newEntities}
                onChange={(e) => setNewEntities(e.target.value)}
                placeholder={tr('例如：688008.SH', 'e.g., ANTHROPIC, AMZN, NVDA')}
                className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 font-mono text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-caption-1-medium text-text-secondary">
                {tr('当前方向', 'Current Stance')}
              </label>
              <input
                type="text"
                value={newDirection}
                onChange={(e) => setNewDirection(e.target.value)}
                placeholder={tr('偏多 / 观察 / 行业专题', 'Constructive / Watch / Thematic')}
                className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-caption-1-medium text-text-secondary">
                {tr('关键跟踪指标（可选）', 'Key Falsifier / Signpost (Optional)')}
              </label>
              <input
                type="text"
                value={newFalsifier}
                onChange={(e) => setNewFalsifier(e.target.value)}
                placeholder={tr(
                  '例如：PCIe Retimer 单季出货与互连毛利率变化',
                  'e.g., Inference gross margin vs. quarterly training compute step-up',
                )}
                className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
              />
            </div>
          </div>

          <div>
            <label className="block text-caption-1-medium text-text-secondary">
              {tr('核心问题或初步观点（可选）', 'Core Question or Initial Thesis (Optional)')}
            </label>
            <textarea
              rows={3}
              value={newThesis}
              onChange={(e) => setNewThesis(e.target.value)}
              placeholder={tr(
                '简要记录当前想弄清的业务问题或核心判断',
                'Capture the central business question or initial investment call',
              )}
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 text-body-2-regular leading-relaxed text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
            />
          </div>

          {createError && <p className="text-caption-1-medium text-rose-500">{createError}</p>}

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" onPress={() => setCreateOpen(false)}>
              {tr('取消', 'Cancel')}
            </Button>
            <Button variant="primary" loading={creating} onPress={handleCreateProject}>
              {tr('创建项目', 'Create Project')}
            </Button>
          </div>
        </div>
      </StudioDialog>
    </div>
  );
}

function AppRoot() {
  const { locale } = useI18n();
  return (
    <MotionConfig reducedMotion="user">
      <DirectionProvider locale={locale === 'en' ? 'en-US' : 'zh-CN'}>
        <ToastProvider>
          <StudioShell />
        </ToastProvider>
      </DirectionProvider>
    </MotionConfig>
  );
}

export function App() {
  return (
    <I18nProvider>
      <AppRoot />
    </I18nProvider>
  );
}
