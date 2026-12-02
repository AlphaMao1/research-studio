import { useId, useState } from 'react';
import { cx } from '@/utils/cx';
import { studioApi } from '../../api/client';
import type { ThreadRelationKind } from '../../api/types';
import { useI18n } from '../../lib/i18n';
import { RELATION_LABEL } from '../../lib/reviewPayload';
import { friendlyErrorMessage } from '../../lib/rsLinks';
import { Button, StudioDialog, useStudioToast } from '../ui';

export interface NewRoundDialogProps {
  open: boolean;
  projectSlug: string;
  onClose: () => void;
  onCreated: (roundId: string) => void;
}

export function NewRoundDialog({ open, projectSlug, onClose, onCreated }: NewRoundDialogProps) {
  const { notify } = useStudioToast();
  const { tr } = useI18n();
  const titleId = useId();
  const questionId = useId();
  const [title, setTitle] = useState('');
  const [question, setQuestion] = useState('');
  const [relation, setRelation] = useState<ThreadRelationKind>('opens');
  const [creating, setCreating] = useState(false);

  const handleCreate = async () => {
    if (!title.trim() && !question.trim()) {
      notify(tr('请填写本轮探索主题或问题', 'Enter a round title or research question'), 'error');
      return;
    }
    setCreating(true);
    try {
      const res = await studioApi.openThread(projectSlug, {
        title: title.trim() || question.trim().slice(0, 36),
        question: question.trim() || title.trim(),
        relation_kind: relation,
      });
      setTitle('');
      setQuestion('');
      setRelation('opens');
      notify(tr('已开启新的隔离探索回合', 'Opened new isolated exploration round'));
      onCreated(res.round_id);
      onClose();
    } catch (err) {
      notify(friendlyErrorMessage(err), 'error');
    } finally {
      setCreating(false);
    }
  };

  return (
    <StudioDialog
      open={open}
      onClose={onClose}
      title={tr('开启新一轮探索', 'Open Exploration Round')}
      subtitle={tr(
        '所有中间草稿与候选结论均在隔离区推进，经你审阅后才升级入主线',
        'Draft notes and proposals stay isolated until you selectively adopt them',
      )}
    >
      <div className="space-y-3.5">
        <div>
          <span className="block text-caption-1-medium text-text-secondary">
            {tr('与现有研究的关系', 'Relation to Existing Thesis')}
          </span>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {(['opens', 'supports', 'drills_into', 'challenges'] as const).map((r) => (
              <button
                key={r}
                type="button"
                aria-pressed={relation === r}
                onClick={() => setRelation(r)}
                className={cx(
                  'cursor-pointer rounded-xl px-3 py-1.5 text-caption-1-medium',
                  relation === r
                    ? 'bg-accent-100 font-semibold text-accent-700 dark:bg-accent-950 dark:text-accent-300'
                    : 'bg-background-secondary-default text-text-secondary',
                )}
              >
                {tr(RELATION_LABEL[r][0], RELATION_LABEL[r][1])}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label htmlFor={titleId} className="block text-caption-1-medium text-text-secondary">
            {tr('本轮主题', 'Round Title')}
          </label>
          <input
            id={titleId}
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={tr(
              '例如：核查 AEC 铜缆对 PCIe Retimer 用量的替代边界',
              'e.g., Stress-test AWS Trainium2 inference cost savings vs. GPU cluster lease',
            )}
            className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
          />
        </div>

        <div>
          <label htmlFor={questionId} className="block text-caption-1-medium text-text-secondary">
            {tr('具体要弄清的问题', 'Specific Research Question')}
          </label>
          <textarea
            id={questionId}
            rows={3}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={tr(
              '写清想验证的事实、数据口径或分歧点',
              'Specify the facts, definitions, or debate to investigate',
            )}
            className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/40 px-3 py-2 text-body-2-regular leading-relaxed text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
          />
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="ghost" onPress={onClose}>
            {tr('取消', 'Cancel')}
          </Button>
          <Button variant="primary" loading={creating} onPress={handleCreate}>
            {tr('创建回合', 'Create Round')}
          </Button>
        </div>
      </div>
    </StudioDialog>
  );
}
