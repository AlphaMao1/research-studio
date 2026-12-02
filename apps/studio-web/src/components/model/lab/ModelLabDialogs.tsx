import { lazy, Suspense, useId } from 'react';
import type { ModelDiffResult } from '../../../api/types';
import { useI18n } from '../../../lib/i18n';
import type { PendingModelRevision } from '../../../lib/modelView';
import { Button, StudioDialog } from '../../ui';

const ModelDiffPanel = lazy(() =>
  import('../ModelDiffPanel').then((m) => ({ default: m.ModelDiffPanel })),
);

export interface PinSnapshotDialogProps {
  open: boolean;
  modelId: string;
  heroOutputId?: string;
  snapshotId: string;
  onChangeSnapshotId: (next: string) => void;
  onClose: () => void;
  onConfirm: () => void;
}

export function PinSnapshotDialog({
  open,
  modelId,
  heroOutputId,
  snapshotId,
  onChangeSnapshotId,
  onClose,
  onConfirm,
}: PinSnapshotDialogProps) {
  const { tr } = useI18n();
  const inputId = useId();
  return (
    <StudioDialog
      open={open}
      onClose={onClose}
      title={tr('保存结果快照', 'Pin Model Snapshot')}
      subtitle={tr(
        '保存当前假设与计算结果，便于在研究文稿中稳定引用',
        'Freeze current assumptions and outputs for stable citation inside memos',
      )}
    >
      <div className="space-y-4">
        <div>
          <label htmlFor={inputId} className="block text-caption-1-medium text-text-secondary">
            {tr('快照名称', 'Snapshot ID')}
          </label>
          <input
            id={inputId}
            type="text"
            value={snapshotId}
            onChange={(e) => onChangeSnapshotId(e.target.value)}
            className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 font-mono text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
          />
        </div>
        {snapshotId && (
          <div className="rounded-xl bg-background-secondary-default p-3 font-mono text-[11.5px] text-text-secondary">
            {tr('文稿内嵌引用代码：', 'Memo embed directive:')}
            <div className="mt-1 select-all text-accent-600 dark:text-accent-400">
              {`::model-view{ref="snap:${modelId}/${snapshotId}#${heroOutputId || 'output'}"}`}
            </div>
          </div>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onPress={onClose}>
            {tr('取消', 'Cancel')}
          </Button>
          <Button variant="primary" onPress={onConfirm}>
            {tr('确认保存', 'Pin Snapshot')}
          </Button>
        </div>
      </div>
    </StudioDialog>
  );
}

export interface SandboxDiffDialogProps {
  target: PendingModelRevision | null;
  loading: boolean;
  error: string | null;
  diff: ModelDiffResult | null;
  termLabels: Record<string, string>;
  onClose: () => void;
  onOpenThread?: (roundId: string, itemId?: string) => void;
}

export function SandboxDiffDialog({
  target,
  loading,
  error,
  diff,
  termLabels,
  onClose,
  onOpenThread,
}: SandboxDiffDialogProps) {
  const { tr } = useI18n();
  return (
    <StudioDialog
      open={Boolean(target)}
      onClose={onClose}
      title={
        target
          ? `${tr('模型结构重构沙盘对比', 'Sandbox Model Diff')} · ${target.itemTitle}`
          : tr('模型结构重构对比', 'Sandbox Model Diff')
      }
      subtitle={
        target
          ? tr(
              `来自探索回合「${target.roundTitle}」`,
              `From exploration round "${target.roundTitle}"`,
            )
          : undefined
      }
      widthClass="max-w-4xl"
    >
      <div className="max-h-[72vh] space-y-4 overflow-y-auto pe-1">
        {loading ? (
          <div className="py-10 text-center text-body-2-regular text-text-tertiary">
            {tr(
              '正在同一份底表数据上对比重构前后的因果结构与核心产出…',
              'Solving baseline and candidate structures on the same data snapshot…',
            )}
          </div>
        ) : error ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50/70 px-4 py-3 text-body-2-regular text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
            {tr('沙盘对比失败：', 'Sandbox diff failed: ')}
            {error}
          </div>
        ) : diff ? (
          <Suspense fallback={null}>
            <ModelDiffPanel
              diff={diff}
              changeSummary={target?.changeSummary}
              labelMap={termLabels}
            />
          </Suspense>
        ) : null}

        <div className="flex justify-end gap-2 border-t border-separator-border/60 pt-3">
          <Button variant="ghost" onPress={onClose}>
            {tr('关闭预览', 'Close')}
          </Button>
          {target && onOpenThread && (
            <Button
              variant="primary"
              onPress={() => {
                const active = target;
                onClose();
                onOpenThread(active.roundId, active.itemId);
              }}
            >
              {tr('前往探索回合接受或反驳', 'Open Round to Adopt or Rebut')}
            </Button>
          )}
        </div>
      </div>
    </StudioDialog>
  );
}
