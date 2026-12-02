import { useId, useState } from 'react';
import { studioApi } from '../../api/client';
import { useI18n } from '../../lib/i18n';
import { friendlyErrorMessage } from '../../lib/rsLinks';
import { Button, StudioDialog, useStudioToast } from '../ui';

export interface CreateProjectDialogProps {
  open: boolean;
  onClose: () => void;
  onCreated: (slug: string) => void;
}

export function CreateProjectDialog({ open, onClose, onCreated }: CreateProjectDialogProps) {
  const { notify } = useStudioToast();
  const { locale, tr } = useI18n();
  const baseId = useId();
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [entities, setEntities] = useState('');
  const [direction, setDirection] = useState('');
  const [thesis, setThesis] = useState('');
  const [falsifier, setFalsifier] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');

  const handleCreate = async () => {
    const cleanSlug = slug
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (!cleanSlug || !title.trim()) {
      setError(
        tr('请填写项目标题与英文目录名', 'Please provide both a project title and directory slug.'),
      );
      return;
    }
    setCreating(true);
    setError('');
    try {
      const entityList = entities
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);

      await studioApi.initProject({
        slug: cleanSlug,
        title: title.trim(),
        primary_entities: entityList,
        stance: thesis.trim()
          ? {
              direction: direction.trim() || tr('持续跟踪', 'Active Tracking'),
              thesis: thesis.trim(),
              falsifier: falsifier.trim() || undefined,
              updated_at: new Date().toISOString().slice(0, 10),
            }
          : undefined,
      });

      const starterMd =
        locale === 'en'
          ? `# ${title.trim()}\n\n## Core Thesis\n\n${
              thesis.trim() ||
              'Document your research question, initial call, and evidence to verify.'
            }\n\n## Key Debates & Signposts\n\n- **Primary debate**:\n- **Key signposts**:\n`
          : `# ${title.trim()}\n\n## 核心判断\n\n${
              thesis.trim() || '在此记录研究问题、初步判断与待验证证据。'
            }\n\n## 关键分歧与跟踪指标\n\n- **主要分歧**：\n- **后续观察点**：\n`;
      await studioApi.putAsset(cleanSlug, 'research/overview.md', starterMd);
      setTitle('');
      setSlug('');
      setEntities('');
      setDirection('');
      setThesis('');
      setFalsifier('');
      notify(tr(`已创建研究项目「${title.trim()}」`, `Created project "${title.trim()}"`));
      onCreated(cleanSlug);
      onClose();
    } catch (err) {
      setError(friendlyErrorMessage(err));
    } finally {
      setCreating(false);
    }
  };

  return (
    <StudioDialog
      open={open}
      onClose={onClose}
      title={tr('新建研究项目', 'New Research Project')}
      subtitle={tr(
        '适用于个股深度研究、一级项目跟进或行业商业模式推演',
        'For public equity deep dives, private deals, or industry mechanism modeling',
      )}
    >
      <div className="space-y-4">
        <div>
          <label htmlFor={`${baseId}-title`} className="block text-caption-1-medium text-text-secondary">
            {tr('项目标题', 'Project Title')}
          </label>
          <input
            id={`${baseId}-title`}
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={tr(
              '例如：澜起科技：DDR5 子代渗透与 AI 运力芯片放量',
              'e.g., Anthropic: Frontier Compute Economics & Enterprise Margin Inflection',
            )}
            className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor={`${baseId}-slug`} className="block text-caption-1-medium text-text-secondary">
              {tr('目录标识（英文或拼音）', 'Directory Slug')}
            </label>
            <input
              id={`${baseId}-slug`}
              type="text"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder={tr('例如：sh688008-montage', 'e.g., anthropic-compute-economics')}
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 font-mono text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
            />
          </div>
          <div>
            <label htmlFor={`${baseId}-entities`} className="block text-caption-1-medium text-text-secondary">
              {tr('关联代码或公司（可选）', 'Tickers / Entities (Optional)')}
            </label>
            <input
              id={`${baseId}-entities`}
              type="text"
              value={entities}
              onChange={(e) => setEntities(e.target.value)}
              placeholder={tr('例如：688008.SH', 'e.g., ANTHROPIC, AMZN, NVDA')}
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 font-mono text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label htmlFor={`${baseId}-dir`} className="block text-caption-1-medium text-text-secondary">
              {tr('当前方向', 'Current Stance')}
            </label>
            <input
              id={`${baseId}-dir`}
              type="text"
              value={direction}
              onChange={(e) => setDirection(e.target.value)}
              placeholder={tr('偏多 / 观察 / 行业专题', 'Constructive / Watch / Thematic')}
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor={`${baseId}-fals`} className="block text-caption-1-medium text-text-secondary">
              {tr('关键跟踪指标（可选）', 'Key Falsifier / Signpost (Optional)')}
            </label>
            <input
              id={`${baseId}-fals`}
              type="text"
              value={falsifier}
              onChange={(e) => setFalsifier(e.target.value)}
              placeholder={tr(
                '例如：PCIe Retimer 单季出货与互连毛利率变化',
                'e.g., Inference gross margin vs. quarterly training compute step-up',
              )}
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
            />
          </div>
        </div>

        <div>
          <label htmlFor={`${baseId}-thesis`} className="block text-caption-1-medium text-text-secondary">
            {tr('核心问题或初步观点（可选）', 'Core Question or Initial Thesis (Optional)')}
          </label>
          <textarea
            id={`${baseId}-thesis`}
            rows={3}
            value={thesis}
            onChange={(e) => setThesis(e.target.value)}
            placeholder={tr(
              '简要记录当前想弄清的业务问题或核心判断',
              'Capture the central business question or initial investment call',
            )}
            className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 text-body-2-regular leading-relaxed text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
          />
        </div>

        {error && <p className="text-caption-1-medium text-rose-500">{error}</p>}

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="ghost" onPress={onClose}>
            {tr('取消', 'Cancel')}
          </Button>
          <Button variant="primary" loading={creating} onPress={handleCreate}>
            {tr('创建项目', 'Create Project')}
          </Button>
        </div>
      </div>
    </StudioDialog>
  );
}
