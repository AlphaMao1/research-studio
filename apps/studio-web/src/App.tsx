import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BookOpen,
  CheckCircle2,
  Database,
  FileSearch,
  FolderPlus,
  Globe2,
  Layers,
  Radio,
  SlidersHorizontal,
} from 'lucide-react';
import { studioApi } from './api/client';
import type { ProjectMeta, ProjectShow, SourceAnchor, SourceContent } from './api/types';
import { StudioDialog } from './components/ui/StudioDialog';
import { ThemeSwitch } from './components/ui/ThemeSwitch';
import { AssumptionLabSurface } from './views/AssumptionLabSurface';
import { BaseDossierSurface } from './views/BaseDossierSurface';
import { MarketDataDesk } from './views/MarketDataDesk';
import { ResearchSurface } from './views/ResearchSurface';
import { SourceInspectorDrawer } from './views/SourceInspectorDrawer';

type TopView = 'project' | 'market-desk';
type ProjectSurface = 'research' | 'models' | 'base';

function readInitialUrlState(): { view: TopView; slug: string; surface: ProjectSurface } {
  const params = new URLSearchParams(window.location.search);
  const viewParam = params.get('view');
  const slug = params.get('project') || '';
  const tab = params.get('surface');
  const surface: ProjectSurface =
    tab === 'models' || tab === 'base' || tab === 'research' ? tab : 'research';
  return {
    view: viewParam === 'market-desk' ? 'market-desk' : 'project',
    slug,
    surface,
  };
}

function formatEntityLabel(entity: string | Record<string, unknown>): string {
  if (typeof entity === 'string') return entity;
  const label = entity.label || entity.name || entity.ticker || entity.instrument_id || entity.id;
  return label ? String(label) : JSON.stringify(entity);
}

export function App() {
  const initial = useMemo(readInitialUrlState, []);
  const [activeView, setActiveView] = useState<TopView>(initial.view);
  const [projects, setProjects] = useState<ProjectMeta[]>([]);
  const [activeSlug, setActiveSlug] = useState<string>(initial.slug);
  const [activeSurface, setActiveSurface] = useState<ProjectSurface>(initial.surface);
  const [projectData, setProjectData] = useState<ProjectShow | null>(null);
  const [loadingProjects, setLoadingProjects] = useState(true);

  // SSE File-Watcher Live Collaboration State
  const [syncTick, setSyncTick] = useState(0);
  const [sseConnected, setSseConnected] = useState(false);
  const [lastExternalSync, setLastExternalSync] = useState<{ asset: string; at: string } | null>(null);

  // Right-side Source & Citation Drawer
  const [inspectedSource, setInspectedSource] = useState<SourceContent | null>(null);
  const [inspectedAnchor, setInspectedAnchor] = useState<SourceAnchor | null>(null);

  // Create Project Dialog
  const [createOpen, setCreateOpen] = useState(false);
  const [newSlug, setNewSlug] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newEntities, setNewEntities] = useState('');
  const [newDirection, setNewDirection] = useState('观察与拆解');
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

  // Keep URL query synchronized for bookmarking / deep-linking
  useEffect(() => {
    const params = new URLSearchParams();
    if (activeView === 'market-desk') {
      params.set('view', 'market-desk');
    } else if (activeSlug) {
      params.set('project', activeSlug);
      params.set('surface', activeSurface);
    }
    const qs = params.toString();
    const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}`;
    window.history.replaceState(null, '', nextUrl);
  }, [activeView, activeSlug, activeSurface]);

  // Load current project inventory + structural check
  const loadActiveProject = useCallback(async (slug: string) => {
    if (!slug) {
      setProjectData(null);
      return;
    }
    const detail = await studioApi.getProject(slug, true);
    setProjectData(detail);
  }, []);

  useEffect(() => {
    if (!activeSlug) {
      setProjectData(null);
      return;
    }
    loadActiveProject(activeSlug).catch(() => {});
  }, [activeSlug, syncTick, loadActiveProject]);

  // Reset source drawer when switching projects
  useEffect(() => {
    setInspectedSource(null);
    setInspectedAnchor(null);
  }, [activeSlug]);

  // Subscribe to Server-Sent Events (watchfiles SHA-256 ETag reconciler)
  useEffect(() => {
    if (!activeSlug) {
      setSseConnected(false);
      return;
    }
    const es = new EventSource(`/api/v1/projects/${encodeURIComponent(activeSlug)}/events`);
    es.onopen = () => setSseConnected(true);
    es.onerror = () => setSseConnected(false);

    const onDiskChange = (ev: MessageEvent) => {
      try {
        const payload = JSON.parse(ev.data) as { changed_assets?: string[]; timestamp?: string };
        const firstAsset = payload.changed_assets?.[0];
        if (firstAsset) {
          setLastExternalSync({
            asset: firstAsset,
            at: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
          });
        }
      } catch {}
      setSyncTick((t) => t + 1);
      refreshProjects().catch(() => {});
    };

    es.addEventListener('change', onDiskChange);
    return () => {
      es.removeEventListener('change', onDiskChange);
      es.close();
      setSseConnected(false);
    };
  }, [activeSlug, refreshProjects]);

  const handleProjectMutated = useCallback(() => {
    setSyncTick((t) => t + 1);
    refreshProjects().catch(() => {});
  }, [refreshProjects]);

  const handleOpenCitation = useCallback((source: SourceContent, anchor?: SourceAnchor | null) => {
    setInspectedSource(source);
    setInspectedAnchor(anchor ?? null);
  }, []);

  const handleToggleDrawer = useCallback(async () => {
    if (inspectedSource) {
      setInspectedSource(null);
      setInspectedAnchor(null);
      return;
    }
    if (!activeSlug || !projectData) return;
    const firstSourceAid = projectData.assets.base.find((a) => a.kind === 'source')?.aid;
    if (!firstSourceAid) return;
    try {
      const env = await studioApi.getAsset<SourceContent>(activeSlug, firstSourceAid);
      setInspectedSource(env.content);
      setInspectedAnchor(env.content.anchors?.[0] ?? null);
    } catch {}
  }, [inspectedSource, activeSlug, projectData]);

  const handleCreateProject = async () => {
    const cleanSlug = newSlug.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
    if (!cleanSlug || !newTitle.trim()) {
      setCreateError('请填写英文项目标识（slug）与项目标题');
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
              direction: newDirection.trim() || '观察与拆解',
              thesis: newThesis.trim(),
              falsifier: newFalsifier.trim() || undefined,
              updated_at: new Date().toISOString().slice(0, 10),
            }
          : undefined,
      });

      const starterMd = `# ${newTitle.trim()}\n\n## 核心问题与当前倾向\n\n${
        newThesis.trim() || '围绕核心业务矛盾展开调查，先区分哪些是已核实事实，哪些是值得检验的合理经营假设。'
      }\n\n## 关键分歧与待查证据\n\n- **分歧点 1**：写下当前市场或直觉上的主要分歧。\n- **区分性证据**：哪一项披露、渠道草根或财务口径变化能改变看法？\n`;
      await studioApi.putAsset(cleanSlug, 'research/overview.md', starterMd);

      setCreateOpen(false);
      setNewSlug('');
      setNewTitle('');
      setNewEntities('');
      setNewThesis('');
      setNewFalsifier('');
      await refreshProjects();
      setActiveSlug(cleanSlug);
      setActiveSurface('research');
      setActiveView('project');
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : '创建项目失败');
    } finally {
      setCreating(false);
    }
  };

  const currentProjectData =
    projectData && projectData.project.slug === activeSlug ? projectData : null;

  const researchCount = currentProjectData?.assets.research.length ?? 0;
  const modelCount = currentProjectData?.assets.models.filter((a) => a.kind === 'model').length ?? 0;
  const baseCount = currentProjectData?.assets.base.length ?? 0;
  const sourceCount = currentProjectData?.assets.base.filter((a) => a.kind === 'source').length ?? 0;
  const diagCount = currentProjectData?.diagnostics.length ?? 0;

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
      {/* Primary Studio Navigation Spine */}
      <aside
        aria-label="Research Studio 主导航"
        className="flex w-[252px] shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-subtle)]"
      >
        {/* Brand Masthead */}
        <div className="border-b border-[var(--border-hairline)] px-4 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-[7px] bg-[var(--accent)] text-[var(--accent-contrast)] shadow-xs">
              <Layers className="h-4 w-4" />
            </div>
            <div>
              <div className="text-[14px] font-semibold tracking-tight text-[var(--ink-primary)]">
                Research Studio
              </div>
              <div className="text-[11px] text-[var(--ink-tertiary)]">
                人机共研 · Git 原生工作台
              </div>
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px]">
            <span className="inline-flex items-center gap-1.5 text-[var(--ink-secondary)]">
              <Radio
                className={`h-3 w-3 ${
                  sseConnected ? 'text-[var(--positive)]' : 'text-[var(--ink-muted)]'
                }`}
              />
              <span>{sseConnected ? '磁盘实时监听中' : '本地连接就绪'}</span>
            </span>
            {lastExternalSync ? (
              <span
                className="max-w-[96px] truncate font-mono text-[10.5px] text-[var(--accent)]"
                title={`${lastExternalSync.at} 同步 ${lastExternalSync.asset}`}
              >
                {lastExternalSync.at}
              </span>
            ) : (
              <span className="font-mono text-[10.5px] text-[var(--ink-muted)]">CLI / Web</span>
            )}
          </div>
        </div>

        {/* Global Market Data Desk Entry */}
        <div className="px-3 pt-3">
          <button
            type="button"
            onClick={() => setActiveView('market-desk')}
            className={`flex w-full items-center justify-between rounded-[7px] px-3 py-2 text-left text-[13px] transition-colors ${
              activeView === 'market-desk'
                ? 'bg-[var(--bg-surface)] font-semibold text-[var(--accent)] shadow-xs ring-1 ring-[var(--border-hairline)]'
                : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]'
            }`}
          >
            <span className="inline-flex items-center gap-2">
              <Globe2 className="h-4 w-4 shrink-0" />
              <span>多市场数据底座</span>
            </span>
            <span className="font-mono text-[10.5px] text-[var(--ink-tertiary)]">CN·US·HK</span>
          </button>
        </div>

        {/* Project Library List */}
        <div className="mt-4 flex items-center justify-between px-4">
          <span className="text-[11px] font-semibold tracking-wider text-[var(--ink-tertiary)] uppercase">
            研究项目 ({projects.length})
          </span>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1 rounded-[5px] px-1.5 py-0.5 text-[11.5px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            <span>新建</span>
          </button>
        </div>

        <nav aria-label="研究项目列表" className="mt-2 flex-1 space-y-1 overflow-y-auto px-3 pb-4">
          {loadingProjects && projects.length === 0 ? (
            <div className="px-2 py-4 text-[12px] text-[var(--ink-tertiary)]">读取工作区项目中…</div>
          ) : projects.length === 0 ? (
            <div className="rounded-[8px] border border-dashed border-[var(--border-strong)] p-3 text-[12px] leading-relaxed text-[var(--ink-tertiary)]">
              当前工作区尚无项目。点击右上角「新建」或由外部 Agent 运行{' '}
              <code className="font-mono text-[11px]">studio project init</code> 创建。
            </div>
          ) : (
            projects.map((p) => {
              const selected = activeView === 'project' && activeSlug === p.slug;
              const stanceDir =
                typeof p.stance === 'object' && p.stance !== null && p.stance.direction
                  ? String(p.stance.direction)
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
                  className={`group block w-full rounded-[8px] px-3 py-2.5 text-left transition-colors ${
                    selected
                      ? 'bg-[var(--bg-surface)] shadow-xs ring-1 ring-[var(--border-strong)]'
                      : 'hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`truncate text-[13px] ${
                        selected
                          ? 'font-semibold text-[var(--ink-primary)]'
                          : 'font-medium text-[var(--ink-secondary)] group-hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      {p.title || p.slug}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    {firstEntity && (
                      <span className="rounded-[4px] bg-[var(--bg-canvas)] px-1.5 py-0.2 font-mono text-[10.5px] text-[var(--ink-tertiary)]">
                        {firstEntity}
                      </span>
                    )}
                    {stanceDir && (
                      <span className="rounded-[4px] bg-[var(--accent-soft)] px-1.5 py-0.2 text-[10.5px] font-medium text-[var(--accent)]">
                        {stanceDir}
                      </span>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </nav>

        {/* Footer: Workspace Badge + Theme Toggle */}
        <div className="flex items-center justify-between border-t border-[var(--border-hairline)] px-3.5 py-3">
          <div className="min-w-0">
            <div className="truncate font-mono text-[10.5px] text-[var(--ink-tertiary)]" title="D:\Research_Workspace">
              Research_Workspace
            </div>
            <div className="text-[10.5px] text-[var(--ink-muted)]">无内置 LLM · 纯净底座</div>
          </div>
          <ThemeSwitch />
        </div>
      </aside>

      {/* Main Content Workspace */}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {activeView === 'market-desk' ? (
          <>
            <header className="flex h-[56px] shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6">
              <div className="flex items-center gap-3">
                <h1 className="text-[15.5px] font-semibold tracking-tight text-[var(--ink-primary)]">
                  多市场免费数据底座
                </h1>
                <span className="rounded-[5px] bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11px] text-[var(--ink-secondary)]">
                  Parquet + DuckDB · 显式拉取 / 零网络查询分离
                </span>
              </div>
              {activeSlug && (
                <button
                  type="button"
                  onClick={() => setActiveView('project')}
                  className="rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1 text-[12px] font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-hover)]"
                >
                  返回当前项目 ({activeSlug})
                </button>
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
        ) : currentProjectData ? (
          <>
            {/* Project Top Masthead & Three Peer Surfaces Switcher */}
            <header className="flex h-[58px] shrink-0 items-center justify-between gap-4 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6">
              <div className="flex min-w-0 items-center gap-2.5 overflow-hidden">
                <h1 className="truncate text-[16px] font-semibold tracking-tight text-[var(--ink-primary)]">
                  {currentProjectData.project.title}
                </h1>
                <div className="hidden shrink-0 items-center gap-1.5 lg:flex">
                  {(currentProjectData.project.primary_entities ?? []).slice(0, 2).map((ent, idx) => (
                    <span
                      key={idx}
                      className="max-w-[175px] shrink-0 truncate whitespace-nowrap rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11px] text-[var(--ink-secondary)]"
                    >
                      {formatEntityLabel(ent)}
                    </span>
                  ))}
                </div>
                {diagCount === 0 ? (
                  <span
                    className="hidden shrink-0 items-center gap-1 whitespace-nowrap text-[11.5px] text-[var(--ink-tertiary)] xl:inline-flex"
                    title="所有数据表量纲、模型引用与证据锚点均核验一致"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--positive)]" />
                    <span>引用闭环</span>
                  </span>
                ) : (
                  <span
                    className="hidden shrink-0 items-center gap-1 whitespace-nowrap rounded-[5px] bg-[var(--assumption-soft)] px-2 py-0.5 text-[11px] text-[var(--assumption)] xl:inline-flex"
                    title="草稿允许存在未完成引用，不阻塞保存与浏览"
                  >
                    <Activity className="h-3 w-3 shrink-0" />
                    <span>{diagCount} 处草稿待补引用</span>
                  </span>
                )}
              </div>

              {/* Three Peer Research Surfaces (Non-Linear Workflow) */}
              <div className="flex shrink-0 items-center gap-2">
                <div
                  role="tablist"
                  aria-label="项目工作面切换"
                  className="inline-flex items-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5"
                >
                  {(
                    [
                      {
                        id: 'research',
                        label: '独立研究主稿',
                        count: researchCount,
                        Icon: BookOpen,
                      },
                      {
                        id: 'models',
                        label: '经营假设与推演',
                        count: modelCount,
                        Icon: SlidersHorizontal,
                      },
                      {
                        id: 'base',
                        label: '工作资料底稿',
                        count: baseCount,
                        Icon: Database,
                      },
                    ] as const
                  ).map(({ id, label, count, Icon }) => {
                    const active = activeSurface === id;
                    return (
                      <button
                        key={id}
                        role="tab"
                        type="button"
                        aria-selected={active}
                        onClick={() => setActiveSurface(id)}
                        className={`inline-flex items-center gap-1.5 rounded-[6px] px-3 py-1.5 text-[12.5px] transition-colors ${
                          active
                            ? 'bg-[var(--bg-surface)] font-semibold text-[var(--ink-primary)] shadow-xs'
                            : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        <span>{label}</span>
                        <span className="rounded-[4px] bg-[var(--bg-canvas)] px-1.5 py-0 font-mono text-[10.5px] text-[var(--ink-tertiary)] tabular-nums">
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {sourceCount > 0 && (
                  <button
                    type="button"
                    onClick={handleToggleDrawer}
                    aria-pressed={Boolean(inspectedSource)}
                    className={`inline-flex items-center gap-1.5 rounded-[7px] border px-2.5 py-1.5 text-[12px] font-medium transition-colors ${
                      inspectedSource
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    <FileSearch className="h-3.5 w-3.5" />
                    <span>原文出处 ({sourceCount})</span>
                  </button>
                )}
              </div>
            </header>

            {/* Active Surface + Right Source Evidence Drawer */}
            <div className="flex min-h-0 flex-1 overflow-hidden">
              <div className="min-w-0 flex-1 overflow-hidden">
                {activeSurface === 'research' && (
                  <ResearchSurface
                    key={activeSlug}
                    projectSlug={activeSlug}
                    projectData={currentProjectData}
                    syncTick={syncTick}
                    onOpenCitation={handleOpenCitation}
                    onProjectMutated={handleProjectMutated}
                  />
                )}
                {activeSurface === 'models' && (
                  <AssumptionLabSurface
                    key={activeSlug}
                    projectSlug={activeSlug}
                    projectData={currentProjectData}
                    syncTick={syncTick}
                    onProjectMutated={handleProjectMutated}
                  />
                )}
                {activeSurface === 'base' && (
                  <BaseDossierSurface
                    key={activeSlug}
                    projectSlug={activeSlug}
                    projectData={currentProjectData}
                    syncTick={syncTick}
                    onInspectSource={handleOpenCitation}
                    onProjectMutated={handleProjectMutated}
                  />
                )}
              </div>

              <SourceInspectorDrawer
                projectSlug={activeSlug}
                source={inspectedSource}
                activeAnchor={inspectedAnchor}
                onClose={() => {
                  setInspectedSource(null);
                  setInspectedAnchor(null);
                }}
              />
            </div>
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center p-8">
            <div className="max-w-[460px] rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-7 text-center shadow-xs">
              <h2 className="text-[16px] font-semibold text-[var(--ink-primary)]">
                从真问题出发，人机共享同一个 Git 研究工作区
              </h2>
              <p className="mt-2 text-[13px] leading-relaxed text-[var(--ink-secondary)]">
                外部 Agent（Claude Code / Codex / Antigravity）通过 CLI 读写磁盘资产，你在本地工作台检视证据、拨动经营假设、定稿深度研究。
              </p>
              <div className="mt-5 flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setCreateOpen(true)}
                  className="rounded-[7px] bg-[var(--accent)] px-4 py-2 text-[13px] font-medium text-[var(--accent-contrast)]"
                >
                  新建首个研究项目
                </button>
                <button
                  type="button"
                  onClick={() => setActiveView('market-desk')}
                  className="rounded-[7px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-4 py-2 text-[13px] font-medium text-[var(--ink-primary)]"
                >
                  浏览多市场数据台
                </button>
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
        subtitle="项目直接初始化为 D:\Research_Workspace\projects\<slug> 下的原生文件目录，支持个股深度、行业图谱或定价博弈"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-[12px] font-medium text-[var(--ink-secondary)]">
                项目目录标识 (英文 slug)
              </label>
              <input
                type="text"
                value={newSlug}
                onChange={(e) => setNewSlug(e.target.value)}
                placeholder="例如：sh688008-montage"
                className="mt-1 w-full rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[var(--ink-secondary)]">
                研究标的或对象 (可选，逗号分隔)
              </label>
              <input
                type="text"
                value={newEntities}
                onChange={(e) => setNewEntities(e.target.value)}
                placeholder="例如：CN.SH.688008, US.NVDA"
                className="mt-1 w-full rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono text-[13px]"
              />
            </div>
          </div>

          <div>
            <label className="block text-[12px] font-medium text-[var(--ink-secondary)]">
              项目标题
            </label>
            <input
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="例如：澜起科技：DDR5 子代渗透与 AI 运力芯片放量节奏"
              className="mt-1 w-full rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-[13.5px]"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-[12px] font-medium text-[var(--ink-secondary)]">
                初始倾向标签
              </label>
              <input
                type="text"
                value={newDirection}
                onChange={(e) => setNewDirection(e.target.value)}
                placeholder="偏多 / 观察 / 博弈推演"
                className="mt-1 w-full rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-[13px]"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[12px] font-medium text-[var(--ink-secondary)]">
                关键证伪信号 (可选)
              </label>
              <input
                type="text"
                value={newFalsifier}
                onChange={(e) => setNewFalsifier(e.target.value)}
                placeholder="例如：PCIe Retimer 单季出货环比停滞或毛利率跌破 58%"
                className="mt-1 w-full rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-[13px]"
              />
            </div>
          </div>

          <div>
            <label className="block text-[12px] font-medium text-[var(--ink-secondary)]">
              核心问题或初步判断 (允许写工作假设，无须先有高置信度结论)
            </label>
            <textarea
              rows={3}
              value={newThesis}
              onChange={(e) => setNewThesis(e.target.value)}
              placeholder="例如：市场担心四季度收入确认跨季，但更关键的区分是下游云厂资本开支延后还是单纯签收节奏错位。"
              className="mt-1 w-full rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-[13px] leading-relaxed"
            />
          </div>

          {createError && <p className="text-[12px] text-[var(--negative)]">{createError}</p>}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="rounded-[6px] px-3.5 py-1.5 text-[13px] text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)]"
            >
              取消
            </button>
            <button
              type="button"
              disabled={creating}
              onClick={handleCreateProject}
              className="rounded-[6px] bg-[var(--accent)] px-4 py-1.5 text-[13px] font-medium text-[var(--accent-contrast)] disabled:opacity-50"
            >
              {creating ? '创建中…' : '初始化项目'}
            </button>
          </div>
        </div>
      </StudioDialog>
    </div>
  );
}
