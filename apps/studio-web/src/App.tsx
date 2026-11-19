import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Component,
  Database,
  FileSearch,
  FolderPlus,
  Layers,
  LineChart,
  SlidersHorizontal,
} from 'lucide-react';
import { studioApi } from './api/client';
import type { ProjectMeta, ProjectShow, SourceAnchor, SourceContent } from './api/types';
import {
  Button,
  SegmentedControl,
  StudioDialog,
  ThemeSwitch,
  ToastProvider,
  useStudioToast,
} from './components/ui';
import { AssumptionLabSurface } from './views/AssumptionLabSurface';
import { BaseDossierSurface } from './views/BaseDossierSurface';
import { ComponentSystemSurface } from './views/ComponentSystemSurface';
import { MarketDataDesk } from './views/MarketDataDesk';
import { ResearchSurface } from './views/ResearchSurface';
import { SourceInspectorDrawer } from './views/SourceInspectorDrawer';

type TopView = 'project' | 'market-desk' | 'components';
type ProjectSurface = 'research' | 'models' | 'base';

function readInitialUrlState(): { view: TopView; slug: string; surface: ProjectSurface } {
  const params = new URLSearchParams(window.location.search);
  const viewParam = params.get('view');
  const slug = params.get('project') || '';
  const tab = params.get('surface');
  const surface: ProjectSurface =
    tab === 'models' || tab === 'base' || tab === 'research' ? tab : 'research';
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

  const [syncTick, setSyncTick] = useState(0);

  // Right-side Source & Citation Drawer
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

  useEffect(() => {
    setInspectedSource(null);
    setInspectedAnchor(null);
  }, [activeSlug]);

  // Silent real-time SSE file-watcher sync (zero noisy status slogans in UI)
  useEffect(() => {
    if (!activeSlug) return;
    const es = new EventSource(`/api/v1/projects/${encodeURIComponent(activeSlug)}/events`);
    const onDiskChange = () => {
      setSyncTick((t) => t + 1);
      refreshProjects().catch(() => {});
    };
    es.addEventListener('change', onDiskChange);
    return () => {
      es.removeEventListener('change', onDiskChange);
      es.close();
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
      {/* Primary Navigation Sidebar */}
      <aside
        aria-label="主导航"
        className="flex w-[244px] shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-sidebar)]"
      >
        {/* Clean Brand Header */}
        <div className="flex h-[56px] items-center gap-2.5 border-b border-[var(--border-hairline)] px-4">
          <div className="flex h-7 w-7 items-center justify-center rounded-[7px] bg-[var(--accent)] text-[var(--accent-contrast)] shadow-xs">
            <Layers className="h-4 w-4" />
          </div>
          <span className="text-[14.5px] font-semibold tracking-tight text-[var(--ink-primary)]">
            Research Studio
          </span>
        </div>

        {/* Global Navigation */}
        <div className="space-y-1 px-3 pt-3">
          <button
            type="button"
            onClick={() => setActiveView('market-desk')}
            className={`flex w-full cursor-pointer items-center gap-2 rounded-[7px] px-3 py-2 text-left text-[13px] transition-colors ${
              activeView === 'market-desk'
                ? 'bg-[var(--bg-surface)] font-semibold text-[var(--accent)] shadow-xs ring-1 ring-[var(--border-hairline)]'
                : 'font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]'
            }`}
          >
            <LineChart className="h-4 w-4 shrink-0" />
            <span>市场数据</span>
          </button>
        </div>

        {/* Project List */}
        <div className="mt-5 flex items-center justify-between px-4">
          <span className="text-[11.5px] font-semibold text-[var(--ink-tertiary)]">
            研究项目 ({projects.length})
          </span>
          <Button
            variant="ghost"
            size="xs"
            icon={<FolderPlus className="h-3.5 w-3.5" />}
            onPress={() => setCreateOpen(true)}
          >
            新建
          </Button>
        </div>

        <nav aria-label="研究项目列表" className="mt-1.5 flex-1 space-y-1 overflow-y-auto px-3 pb-4">
          {loadingProjects && projects.length === 0 ? (
            <div className="px-2 py-4 text-[12px] text-[var(--ink-tertiary)]">加载中…</div>
          ) : projects.length === 0 ? (
            <div className="rounded-[9px] border border-dashed border-[var(--border-strong)] p-3 text-[12px] leading-relaxed text-[var(--ink-tertiary)]">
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
                  className={`group block w-full cursor-pointer rounded-[9px] px-3 py-2.5 text-left transition-colors ${
                    selected
                      ? 'bg-[var(--bg-surface)] shadow-xs ring-1 ring-[var(--border-strong)]'
                      : 'hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <div className="flex min-w-0 items-center justify-between gap-2">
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
                  {(firstEntity || stanceDir) && (
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      {firstEntity && (
                        <span className="rounded-[4px] bg-[var(--bg-subtle)] px-1.5 py-0 font-mono text-[10.5px] text-[var(--ink-tertiary)]">
                          {firstEntity}
                        </span>
                      )}
                      {stanceDir && (
                        <span className="rounded-[4px] bg-[var(--accent-soft)] px-1.5 py-0 text-[10.5px] font-medium text-[var(--accent)]">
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

        {/* Clean Footer: Component Library Link + Theme Switch */}
        <div className="flex items-center justify-between border-t border-[var(--border-hairline)] px-3 py-2.5">
          <button
            type="button"
            onClick={() => setActiveView('components')}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-[6px] px-2 py-1 text-[12px] transition-colors ${
              activeView === 'components'
                ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                : 'text-[var(--ink-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]'
            }`}
          >
            <Component className="h-3.5 w-3.5" />
            <span>组件库</span>
          </button>
          <ThemeSwitch />
        </div>
      </aside>

      {/* Main Content Workspace */}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {activeView === 'market-desk' ? (
          <>
            <header className="flex h-[56px] shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6">
              <h1 className="text-[15.5px] font-semibold tracking-tight text-[var(--ink-primary)]">
                市场数据
              </h1>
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
            <header className="flex h-[56px] shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6">
              <h1 className="text-[15.5px] font-semibold tracking-tight text-[var(--ink-primary)]">
                界面与图表组件库
              </h1>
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
            {/* Project Top Bar */}
            <header className="flex h-[56px] shrink-0 items-center justify-between gap-4 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6">
              <div className="flex min-w-0 items-center gap-2.5 overflow-hidden">
                <h1 className="truncate text-[15.5px] font-semibold tracking-tight text-[var(--ink-primary)]">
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
                {diagCount > 0 && (
                  <span className="hidden shrink-0 items-center whitespace-nowrap rounded-[5px] bg-[var(--assumption-soft)] px-2 py-0.5 text-[11px] text-[var(--assumption)] xl:inline-flex">
                    {diagCount} 处待核对引用
                  </span>
                )}
              </div>

              {/* Three Peer Research Surfaces */}
              <div className="flex shrink-0 items-center gap-2.5">
                <SegmentedControl
                  ariaLabel="项目视图切换"
                  value={activeSurface}
                  onChange={setActiveSurface}
                  options={[
                    {
                      id: 'research',
                      label: '研究',
                      icon: <BookOpen className="h-3.5 w-3.5" />,
                      badge: researchCount,
                    },
                    {
                      id: 'models',
                      label: '模型',
                      icon: <SlidersHorizontal className="h-3.5 w-3.5" />,
                      badge: modelCount,
                    },
                    {
                      id: 'base',
                      label: '资料',
                      icon: <Database className="h-3.5 w-3.5" />,
                      badge: baseCount,
                    },
                  ]}
                />

                {sourceCount > 0 && (
                  <Button
                    variant={inspectedSource ? 'tertiary' : 'secondary'}
                    size="sm"
                    icon={<FileSearch className="h-3.5 w-3.5" />}
                    onPress={handleToggleDrawer}
                  >
                    参考原文 ({sourceCount})
                  </Button>
                )}
              </div>
            </header>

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
            <div className="max-w-[420px] rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-7 text-center shadow-xs">
              <h2 className="text-[16px] font-semibold text-[var(--ink-primary)]">
                开始新的投研项目
              </h2>
              <p className="mt-2 text-[13px] leading-relaxed text-[var(--ink-secondary)]">
                围绕具体公司或行业分歧建立项目，随时沉淀研究文稿、财务数据与经营假设模型。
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
        )}
      </main>

      {/* New Project Modal */}
      <StudioDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="新建研究项目"
        subtitle="适用于个股深度研究、行业对比或商业模式推演"
      >
        <div className="space-y-4">
          <div>
            <label className="block text-[12px] font-medium text-[var(--ink-secondary)]">
              项目标题
            </label>
            <input
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="例如：澜起科技：DDR5 子代渗透与 AI 运力芯片放量"
              className="mt-1 w-full rounded-[7px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-[13.5px]"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-[12px] font-medium text-[var(--ink-secondary)]">
                目录标识（英文或拼音）
              </label>
              <input
                type="text"
                value={newSlug}
                onChange={(e) => setNewSlug(e.target.value)}
                placeholder="例如：sh688008-montage"
                className="mt-1 w-full rounded-[7px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[var(--ink-secondary)]">
                关联代码或公司（可选）
              </label>
              <input
                type="text"
                value={newEntities}
                onChange={(e) => setNewEntities(e.target.value)}
                placeholder="例如：688008.SH"
                className="mt-1 w-full rounded-[7px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono text-[13px]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-[12px] font-medium text-[var(--ink-secondary)]">
                当前方向
              </label>
              <input
                type="text"
                value={newDirection}
                onChange={(e) => setNewDirection(e.target.value)}
                placeholder="偏多 / 观察 / 行业专题"
                className="mt-1 w-full rounded-[7px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-[13px]"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[12px] font-medium text-[var(--ink-secondary)]">
                关键跟踪指标（可选）
              </label>
              <input
                type="text"
                value={newFalsifier}
                onChange={(e) => setNewFalsifier(e.target.value)}
                placeholder="例如：PCIe Retimer 单季出货与互连毛利率变化"
                className="mt-1 w-full rounded-[7px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-[13px]"
              />
            </div>
          </div>

          <div>
            <label className="block text-[12px] font-medium text-[var(--ink-secondary)]">
              核心问题或初步观点（可选）
            </label>
            <textarea
              rows={3}
              value={newThesis}
              onChange={(e) => setNewThesis(e.target.value)}
              placeholder="简要记录当前想弄清的业务问题或核心判断"
              className="mt-1 w-full rounded-[7px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-[13px] leading-relaxed"
            />
          </div>

          {createError && <p className="text-[12px] text-[var(--negative)]">{createError}</p>}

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
    <ToastProvider>
      <StudioShell />
    </ToastProvider>
  );
}
