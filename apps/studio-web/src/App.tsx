import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  RiAddLine,
  RiBookOpenLine,
  RiDatabase2Line,
  RiEqualizer2Line,
  RiFileSearchLine,
  RiLayoutGridLine,
  RiLineChartLine,
  RiStackFill,
} from '@remixicon/react';
import { DirectionProvider } from '@/components/foundations/direction/direction';
import { cx } from '@/utils/cx';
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

  // Silent real-time SSE file-watcher sync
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

  const sourceCount = currentProjectData?.assets.base.filter((a) => a.kind === 'source').length ?? 0;
  const diagCount = currentProjectData?.diagnostics.length ?? 0;

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-background-full text-text-primary">
      {/* BoardUI Floating Rounded Left Sidebar (zero hard border-r vertical line!) */}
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
                  activeView === 'market-desk' ? 'text-accent-600 dark:text-accent-400' : 'text-foreground-icon-secondary',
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

      {/* Main Content Workspace on Pure Crisp Page Ground */}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {activeView === 'market-desk' ? (
          <>
            <header className="flex shrink-0 items-center justify-between px-7 pt-5 pb-2">
              <div>
                <h1 className="text-title-3-semibold tracking-tight text-text-primary">
                  市场数据
                </h1>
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
            {/* Crisp Borderless Top Bar */}
            <header className="flex shrink-0 items-center justify-between gap-4 px-7 pt-4 pb-2.5">
              <div className="flex min-w-0 items-center gap-2.5 overflow-hidden">
                <h1 className="truncate text-title-3-semibold tracking-tight text-text-primary">
                  {currentProjectData.project.title}
                </h1>
                <div className="hidden shrink-0 items-center gap-1.5 lg:flex">
                  {(currentProjectData.project.primary_entities ?? []).slice(0, 2).map((ent, idx) => (
                    <span
                      key={idx}
                      className="max-w-[180px] shrink-0 truncate whitespace-nowrap rounded-full bg-background-secondary-default px-2.5 py-0.5 font-mono text-caption-2-medium text-text-secondary"
                    >
                      {formatEntityLabel(ent)}
                    </span>
                  ))}
                </div>
                {diagCount > 0 && (
                  <span className="hidden shrink-0 items-center whitespace-nowrap rounded-full bg-status-yellow-background px-2.5 py-0.5 text-caption-2-semibold text-status-yellow-text xl:inline-flex">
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

                {sourceCount > 0 && (
                  <Button
                    variant={inspectedSource ? 'tertiary' : 'secondary'}
                    size="sm"
                    icon={<RiFileSearchLine className="size-3.5" />}
                    onPress={handleToggleDrawer}
                  >
                    参考原文 ({sourceCount})
                  </Button>
                )}
              </div>
            </header>

            <div className="flex min-h-0 flex-1 overflow-hidden">
              <AnimatePresence mode="wait">
                <motion.div
                  key={`${activeSlug}-${activeSurface}`}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                  className="min-w-0 flex-1 overflow-hidden"
                >
                  {activeSurface === 'research' && (
                    <ResearchSurface
                      projectSlug={activeSlug}
                      projectData={currentProjectData}
                      syncTick={syncTick}
                      onOpenCitation={handleOpenCitation}
                      onProjectMutated={handleProjectMutated}
                    />
                  )}
                  {activeSurface === 'models' && (
                    <AssumptionLabSurface
                      projectSlug={activeSlug}
                      projectData={currentProjectData}
                      syncTick={syncTick}
                      onProjectMutated={handleProjectMutated}
                    />
                  )}
                  {activeSurface === 'base' && (
                    <BaseDossierSurface
                      projectSlug={activeSlug}
                      projectData={currentProjectData}
                      syncTick={syncTick}
                      onInspectSource={handleOpenCitation}
                      onProjectMutated={handleProjectMutated}
                    />
                  )}
                </motion.div>
              </AnimatePresence>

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
            <div className="max-w-[440px] rounded-3xl bg-background-secondary-default p-2">
              <div className="rounded-2xl bg-background-inner-default p-7 text-center shadow-card">
                <h2 className="text-headline-semibold text-text-primary">
                  开始新的投研项目
                </h2>
                <p className="mt-2 text-body-2-regular leading-relaxed text-text-secondary">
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
            <label className="block text-caption-1-medium text-text-secondary">
              项目标题
            </label>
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
              <label className="block text-caption-1-medium text-text-secondary">
                当前方向
              </label>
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
