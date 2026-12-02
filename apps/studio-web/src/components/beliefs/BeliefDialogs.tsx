import { useEffect, useId, useState } from 'react';
import { RiCheckDoubleLine } from '@remixicon/react';
import { cx } from '@/utils/cx';
import { studioApi } from '../../api/client';
import type { BeliefItem, BeliefKind, ConvictionLevel, EvidenceStatus } from '../../api/types';
import { BELIEF_KIND_META } from '../../lib/beliefMeta';
import { useI18n } from '../../lib/i18n';
import { makeShortId } from '../../lib/ids';
import { friendlyErrorMessage } from '../../lib/rsLinks';
import { Button, StudioDialog, useStudioToast } from '../ui';

export interface BeliefEditorDialogProps {
  mode: 'create' | 'edit' | 'revise' | null;
  defaultKind?: BeliefKind;
  belief: BeliefItem | null;
  projectSlug: string;
  onClose: () => void;
  onSaved: () => void;
}

export function BeliefEditorDialog({
  mode,
  defaultKind = 'my_call',
  belief,
  projectSlug,
  onClose,
  onSaved,
}: BeliefEditorDialogProps) {
  const { notify } = useStudioToast();
  const { tr } = useI18n();
  const baseId = useId();

  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<BeliefKind>('my_call');
  const [statement, setStatement] = useState('');
  const [reasoning, setReasoning] = useState('');
  const [falsifier, setFalsifier] = useState('');
  const [conviction, setConviction] = useState<ConvictionLevel | ''>('medium');
  const [evidenceStatus, setEvidenceStatus] = useState<EvidenceStatus>('unverified');
  const [revisionNote, setRevisionNote] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!mode) return;
    if (mode === 'create') {
      setTitle('');
      setKind(defaultKind);
      setStatement('');
      setReasoning('');
      setFalsifier('');
      setConviction(defaultKind === 'my_call' ? 'medium' : '');
      setEvidenceStatus('unverified');
      setRevisionNote('');
    } else if (belief) {
      setTitle(belief.title);
      setKind(belief.kind);
      setStatement(belief.statement);
      setReasoning(belief.reasoning);
      setFalsifier(belief.falsifier);
      setConviction(belief.conviction ?? '');
      setEvidenceStatus(belief.evidence_status);
      setRevisionNote(mode === 'revise' ? '' : (belief.revision_note ?? ''));
    }
  }, [mode, defaultKind, belief]);

  const handleSave = async () => {
    if (!title.trim() && !statement.trim()) {
      notify(tr('请至少写下标题或判断正文', 'Please enter a title or belief statement'), 'error');
      return;
    }
    setSaving(true);
    try {
      if (mode === 'create') {
        await studioApi.createBelief(projectSlug, {
          title: title.trim() || statement.trim().slice(0, 36),
          kind,
          statement: statement.trim() || title.trim(),
          reasoning: reasoning.trim(),
          falsifier: falsifier.trim(),
          conviction: conviction || null,
          evidence_status: evidenceStatus,
        });
        notify(tr('已记入认知地图', 'Added to belief ledger'));
      } else if (mode === 'edit' && belief) {
        await studioApi.updateBelief(
          projectSlug,
          belief.belief_id,
          {
            title: title.trim(),
            kind,
            statement: statement.trim(),
            reasoning: reasoning.trim(),
            falsifier: falsifier.trim(),
            conviction: conviction || null,
            evidence_status: evidenceStatus,
          },
          belief.etag,
        );
        notify(tr('已更新条目', 'Belief updated'));
      } else if (mode === 'revise' && belief) {
        await studioApi.reviseBelief(
          projectSlug,
          belief.belief_id,
          {
            new_belief_id: makeShortId('b'),
            title: title.trim(),
            kind,
            statement: statement.trim(),
            reasoning: reasoning.trim(),
            falsifier: falsifier.trim(),
            conviction: conviction || null,
            evidence_status: evidenceStatus,
            revision_note:
              revisionNote.trim() ||
              tr('依据新研究推进更新看法', 'Updated view based on new evidence'),
          },
          belief.etag,
        );
        notify(
          tr(
            '已修正想法，旧判断保留在演变轨迹中',
            'Belief revised; prior version preserved in history chain',
          ),
        );
      }
      onClose();
      onSaved();
    } catch (err) {
      notify(friendlyErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <StudioDialog
      open={mode !== null}
      onClose={onClose}
      title={
        mode === 'create'
          ? tr('记下你的想法', 'Log a Belief or Hunch')
          : mode === 'revise'
            ? tr('修正判断（保留演变记录）', 'Revise Belief (Preserves History)')
            : tr('编辑认知条目', 'Edit Belief')
      }
      subtitle={
        mode === 'revise'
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
          <span className="block text-caption-1-medium text-text-secondary">
            {tr('条目类型', 'Belief Kind')}
          </span>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {(['my_call', 'hunch', 'open_question'] as const).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={kind === k}
                onClick={() => setKind(k)}
                className={cx(
                  'cursor-pointer rounded-xl px-3 py-1.5 text-caption-1-semibold transition-all',
                  kind === k
                    ? BELIEF_KIND_META[k].badge
                    : 'bg-background-secondary-default text-text-secondary hover:text-text-primary',
                )}
              >
                {tr(BELIEF_KIND_META[k].labelZh, BELIEF_KIND_META[k].labelEn)}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label htmlFor={`${baseId}-title`} className="block text-caption-1-medium text-text-secondary">
            {tr('一句话断言 / 问题标题', 'Headline Claim / Question')}
          </label>
          <input
            id={`${baseId}-title`}
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={tr(
              '例如：Q4 收入波动主要是海外签收跨季，而非云厂砍单',
              'e.g., Enterprise API margins expand as Trainium2/3 inference share crosses 40%',
            )}
            className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
          />
        </div>

        <div>
          <label htmlFor={`${baseId}-stmt`} className="block text-caption-1-medium text-text-secondary">
            {tr('我的完整想法', 'Full Statement')}
          </label>
          <textarea
            id={`${baseId}-stmt`}
            rows={3}
            value={statement}
            onChange={(e) => setStatement(e.target.value)}
            placeholder={tr(
              '写下你此刻的判断、直觉怀疑或待查核心问题',
              'Articulate your current call, hunch, or open research question',
            )}
            className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular leading-relaxed text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
          />
        </div>

        {mode === 'revise' && (
          <div>
            <label htmlFor={`${baseId}-rev`} className="block text-caption-1-medium text-text-secondary">
              {tr('为什么改了主意（修正说明）', 'Why Did My View Change? (Revision Note)')}
            </label>
            <input
              id={`${baseId}-rev`}
              type="text"
              value={revisionNote}
              onChange={(e) => setRevisionNote(e.target.value)}
              placeholder={tr(
                '例如：北美云厂新方案拆分后，AEC 铜缆替代率高于原预期',
                'e.g., New Bedrock pricing disclosures show steeper token discounting than modeled',
              )}
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
            />
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor={`${baseId}-ev`} className="block text-caption-1-medium text-text-secondary">
              {tr('客观证据支撑', 'Objective Evidence Status')}
            </label>
            <select
              id={`${baseId}-ev`}
              value={evidenceStatus}
              onChange={(e) => setEvidenceStatus(e.target.value as EvidenceStatus)}
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
            >
              <option value="unverified">{tr('尚无一手证据', 'Unverified')}</option>
              <option value="partial">{tr('部分支撑', 'Partial Support')}</option>
              <option value="verified">{tr('一手证实', 'Verified by Primary Source')}</option>
              <option value="contested">{tr('出现反证', 'Contested')}</option>
            </select>
          </div>
          <div>
            <label htmlFor={`${baseId}-conv`} className="block text-caption-1-medium text-text-secondary">
              {tr('确信程度（可选）', 'Conviction Level (Optional)')}
            </label>
            <select
              id={`${baseId}-conv`}
              value={conviction}
              onChange={(e) => setConviction(e.target.value as ConvictionLevel | '')}
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
            >
              <option value="">{tr('暂不标注', 'Unspecified')}</option>
              <option value="high">{tr('高确信', 'High Conviction')}</option>
              <option value="medium">{tr('中确信', 'Medium Conviction')}</option>
              <option value="low">{tr('低确信', 'Low Conviction')}</option>
            </select>
          </div>
        </div>

        <div>
          <label htmlFor={`${baseId}-reason`} className="block text-caption-1-medium text-text-secondary">
            {tr('判断依据（可选）', 'Reasoning (Optional)')}
          </label>
          <textarea
            id={`${baseId}-reason`}
            rows={2}
            value={reasoning}
            onChange={(e) => setReasoning(e.target.value)}
            placeholder={tr('支撑这个想法的产业机制或财务线索', 'Industry mechanisms or financial clues behind this view')}
            className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
          />
        </div>

        <div>
          <label htmlFor={`${baseId}-fals`} className="block text-caption-1-medium text-text-secondary">
            {tr('什么情况会让我认错（可选）', 'Falsifier — What Would Prove Me Wrong? (Optional)')}
          </label>
          <input
            id={`${baseId}-fals`}
            type="text"
            value={falsifier}
            onChange={(e) => setFalsifier(e.target.value)}
            placeholder={tr(
              '例如：连续两季合同负债与毛利率同步下滑',
              'e.g., Inference gross margin stalls below 55% for two consecutive quarters',
            )}
            className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
          />
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="ghost" onPress={onClose}>
            {tr('取消', 'Cancel')}
          </Button>
          <Button
            variant="primary"
            loading={saving}
            icon={<RiCheckDoubleLine className="size-4" />}
            onPress={handleSave}
          >
            {mode === 'revise' ? tr('确认修正并入账', 'Commit Revision') : tr('保存', 'Save')}
          </Button>
        </div>
      </div>
    </StudioDialog>
  );
}

export interface StanceEditorDialogProps {
  open: boolean;
  projectSlug: string;
  initialDirection: string;
  initialConviction: string;
  initialThesis: string;
  initialFalsifier: string;
  onClose: () => void;
  onSaved: () => void;
}

export function StanceEditorDialog({
  open,
  projectSlug,
  initialDirection,
  initialConviction,
  initialThesis,
  initialFalsifier,
  onClose,
  onSaved,
}: StanceEditorDialogProps) {
  const { notify } = useStudioToast();
  const { tr } = useI18n();
  const baseId = useId();
  const [direction, setDirection] = useState(initialDirection);
  const [conviction, setConviction] = useState(initialConviction);
  const [thesis, setThesis] = useState(initialThesis);
  const [falsifier, setFalsifier] = useState(initialFalsifier);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDirection(initialDirection);
    setConviction(initialConviction);
    setThesis(initialThesis);
    setFalsifier(initialFalsifier);
  }, [open, initialDirection, initialConviction, initialThesis, initialFalsifier]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const latest = await studioApi.getAsset<Record<string, unknown>>(projectSlug, 'project.json');
      const nextProject = {
        ...latest.content,
        updated_at: new Date().toISOString(),
        stance: {
          direction: direction.trim() || tr('持续跟踪', 'Active Tracking'),
          conviction: conviction.trim() || undefined,
          thesis: thesis.trim(),
          falsifier: falsifier.trim() || undefined,
          updated_at: new Date().toISOString().slice(0, 10),
        },
      };
      await studioApi.putAsset(projectSlug, 'project.json', nextProject, latest.etag);
      notify(tr('已更新核心立场', 'Core stance updated'));
      onClose();
      onSaved();
    } catch (err) {
      notify(friendlyErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <StudioDialog
      open={open}
      onClose={onClose}
      title={tr('更新项目核心立场', 'Update Core Research Stance')}
      subtitle={tr(
        '随时记录你对这个标的或专题的最新总判断',
        'Maintain your top-level call and falsifier for this project',
      )}
    >
      <div className="space-y-3.5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor={`${baseId}-dir`} className="block text-caption-1-medium text-text-secondary">
              {tr('方向倾向', 'Stance Direction')}
            </label>
            <input
              id={`${baseId}-dir`}
              type="text"
              value={direction}
              onChange={(e) => setDirection(e.target.value)}
              placeholder={tr('偏多 / 谨慎 / 持续跟踪', 'Constructive / Cautious / Active Watch')}
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
            />
          </div>
          <div>
            <label htmlFor={`${baseId}-conv`} className="block text-caption-1-medium text-text-secondary">
              {tr('确信与跟踪重点', 'Conviction & Focus')}
            </label>
            <input
              id={`${baseId}-conv`}
              type="text"
              value={conviction}
              onChange={(e) => setConviction(e.target.value)}
              placeholder={tr(
                '例如：中高（跟踪 Retimer 出货）',
                'e.g., Medium-High (Tracking Enterprise API Margin)',
              )}
              className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
            />
          </div>
        </div>

        <div>
          <label htmlFor={`${baseId}-thesis`} className="block text-caption-1-medium text-text-secondary">
            {tr('核心观点', 'Core Thesis')}
          </label>
          <textarea
            id={`${baseId}-thesis`}
            rows={3}
            value={thesis}
            onChange={(e) => setThesis(e.target.value)}
            className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular leading-relaxed text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
          />
        </div>

        <div>
          <label htmlFor={`${baseId}-fals`} className="block text-caption-1-medium text-text-secondary">
            {tr('关键证伪条件', 'Key Falsifier')}
          </label>
          <textarea
            id={`${baseId}-fals`}
            rows={2}
            value={falsifier}
            onChange={(e) => setFalsifier(e.target.value)}
            className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular leading-relaxed text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
          />
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="ghost" onPress={onClose}>
            {tr('取消', 'Cancel')}
          </Button>
          <Button variant="primary" loading={saving} onPress={handleSave}>
            {tr('保存立场', 'Save Stance')}
          </Button>
        </div>
      </div>
    </StudioDialog>
  );
}
