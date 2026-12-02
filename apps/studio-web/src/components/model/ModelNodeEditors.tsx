import { useEffect, useId, useState, type FormEvent, type KeyboardEvent } from 'react';
import { RiDeleteBin6Line } from '@remixicon/react';
import { cx } from '@/utils/cx';
import type { AssumptionSpec, BeliefItem, ModelFormulaNode } from '../../api/types';
import { useI18n } from '../../lib/i18n';
import { Button, StudioDialog } from '../ui';

function isImeConfirmEnter(event: KeyboardEvent): boolean {
  const native = event.nativeEvent as globalThis.KeyboardEvent & { keyCode?: number };
  return Boolean(native.isComposing || native.keyCode === 229);
}

interface AssumptionEditorDialogProps {
  open: boolean;
  spec: AssumptionSpec | null;
  beliefs: BeliefItem[];
  saving: boolean;
  onClose: () => void;
  onSave: (patch: {
    rationale: string;
    falsifier: string;
    mechanism: string;
    stance_kind: string;
    belief_refs: string[];
    range_hint?: { min: number; max: number; step?: number };
  }) => Promise<void>;
}

export function AssumptionEditorDialog({
  open,
  spec,
  beliefs,
  saving,
  onClose,
  onSave,
}: AssumptionEditorDialogProps) {
  const { tr } = useI18n();
  const baseId = useId();
  const [stanceKind, setStanceKind] = useState('working_assumption');
  const [rationale, setRationale] = useState('');
  const [mechanism, setMechanism] = useState('');
  const [falsifier, setFalsifier] = useState('');
  const [beliefRefs, setBeliefRefs] = useState<string[]>([]);
  const [minVal, setMinVal] = useState('');
  const [maxVal, setMaxVal] = useState('');
  const [stepVal, setStepVal] = useState('');
  const [rangeError, setRangeError] = useState('');

  useEffect(() => {
    if (!open || !spec) return;
    setStanceKind(spec.stance_kind || 'working_assumption');
    setRationale(spec.rationale || '');
    setMechanism(spec.mechanism || '');
    setFalsifier(spec.falsifier || '');
    setBeliefRefs(spec.belief_refs ?? []);
    setMinVal(spec.range_hint?.min !== undefined ? String(spec.range_hint.min) : '');
    setMaxVal(spec.range_hint?.max !== undefined ? String(spec.range_hint.max) : '');
    setStepVal(spec.range_hint?.step !== undefined ? String(spec.range_hint.step) : '');
    setRangeError('');
  }, [open, spec]);

  if (!spec) return null;

  const activeBeliefs = beliefs.filter((b) => !b.is_revised);

  const toggleBelief = (bid: string) => {
    setBeliefRefs((prev) =>
      prev.includes(bid) ? prev.filter((x) => x !== bid) : [...prev, bid],
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    let rangeHint: { min: number; max: number; step?: number } | undefined;
    if (minVal.trim() !== '' || maxVal.trim() !== '') {
      const parsedMin = Number(minVal);
      const parsedMax = Number(maxVal);
      if (!Number.isFinite(parsedMin) || !Number.isFinite(parsedMax) || parsedMin >= parsedMax) {
        setRangeError(tr('请输入合法区间，且下限必须严格小于上限', 'Enter a valid range where Min < Max.'));
        return;
      }
      const parsedStep = stepVal.trim() !== '' ? Number(stepVal) : undefined;
      if (parsedStep !== undefined && (!Number.isFinite(parsedStep) || parsedStep <= 0)) {
        setRangeError(tr('步长必须为正数', 'Step must be a positive number.'));
        return;
      }
      rangeHint = {
        min: parsedMin,
        max: parsedMax,
        ...(parsedStep !== undefined ? { step: parsedStep } : {}),
      };
    }
    setRangeError('');
    await onSave({
      rationale: rationale.trim(),
      falsifier: falsifier.trim(),
      mechanism: mechanism.trim(),
      stance_kind: stanceKind,
      belief_refs: beliefRefs,
      range_hint: rangeHint,
    });
  };

  const handleInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && isImeConfirmEnter(e)) {
      e.preventDefault();
    }
  };

  return (
    <StudioDialog
      open={open}
      onClose={onClose}
      title={`${tr('编辑假设逻辑', 'Edit Assumption Logic')} · ${spec.label}`}
      subtitle={tr('维护假设的因果前提、证伪条件与关联认知判断', 'Maintain premise, falsifier, range bounds, and linked beliefs')}
      widthClass="max-w-xl"
    >
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div>
          <label
            htmlFor={`${baseId}-stance`}
            className="block text-caption-1-medium text-text-secondary"
          >
            {tr('假设性质', 'Assumption Stance')}
          </label>
          <select
            id={`${baseId}-stance`}
            value={stanceKind}
            onChange={(e) => setStanceKind(e.target.value)}
            className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
          >
            <option value="fact_bound">{tr('事实锚定（基于已披露事实/财报）', 'Fact-Bound (anchored to filings/data)')}</option>
            <option value="working_assumption">{tr('工作假设（经营推演基准）', 'Working Assumption (operating baseline)')}</option>
            <option value="judgment">{tr('主观判断（存在显著分歧，需重点跟踪）', 'Key Judgment (high debate / watch closely)')}</option>
          </select>
        </div>

        <div>
          <label
            htmlFor={`${baseId}-rationale`}
            className="block text-caption-1-medium text-text-secondary"
          >
            {tr('逻辑依据', 'Rationale')}
          </label>
          <textarea
            id={`${baseId}-rationale`}
            rows={2}
            value={rationale}
            onChange={(e) => setRationale(e.target.value)}
            placeholder={tr('为什么取当前数值区间？背后依赖什么经营事实？', 'Why this range? What operating facts support it?')}
            className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
          />
        </div>

        <div>
          <label
            htmlFor={`${baseId}-mechanism`}
            className="block text-caption-1-medium text-text-secondary"
          >
            {tr('因果传导机制（可选）', 'Causal Mechanism (Optional)')}
          </label>
          <input
            id={`${baseId}-mechanism`}
            type="text"
            value={mechanism}
            onChange={(e) => setMechanism(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder={tr(
              '例如：8 卡服务器标配 8–16 颗 Retimer，受 AEC 铜缆方案边界制约',
              'e.g., Inference token cost drops via Trainium2/3 adoption and prompt caching',
            )}
            className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
          />
        </div>

        <div>
          <label
            htmlFor={`${baseId}-falsifier`}
            className="block text-caption-1-medium text-text-secondary"
          >
            {tr('证伪条件 / 失效边界', 'Falsifier / Breakpoint')}
          </label>
          <textarea
            id={`${baseId}-falsifier`}
            rows={2}
            value={falsifier}
            onChange={(e) => setFalsifier(e.target.value)}
            placeholder={tr(
              '出现什么行业或财报信号时，说明该假设前提不再成立？',
              'What concrete evidence or disclosure would invalidate this assumption?',
            )}
            className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
          />
        </div>

        {/* Range Hint */}
        <div>
          <span className="block text-caption-1-medium text-text-secondary">
            {tr('合理推演区间（用于滑块与单因素区间影响扫描）', 'Plausible Range (for sliders and tornado scan)')}
          </span>
          <div className="mt-1 grid grid-cols-3 gap-2.5">
            <div>
              <label htmlFor={`${baseId}-min`} className="block text-[11px] text-text-tertiary">
                {tr('下限', 'Min')}
              </label>
              <input
                id={`${baseId}-min`}
                type="number"
                step="any"
                value={minVal}
                onChange={(e) => setMinVal(e.target.value)}
                onKeyDown={handleInputKeyDown}
                aria-invalid={rangeError ? 'true' : 'false'}
                className="tabular-nums mt-0.5 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-2.5 py-1.5 text-body-2-regular text-text-primary focus:border-accent-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
              />
            </div>
            <div>
              <label htmlFor={`${baseId}-max`} className="block text-[11px] text-text-tertiary">
                {tr('上限', 'Max')}
              </label>
              <input
                id={`${baseId}-max`}
                type="number"
                step="any"
                value={maxVal}
                onChange={(e) => setMaxVal(e.target.value)}
                onKeyDown={handleInputKeyDown}
                aria-invalid={rangeError ? 'true' : 'false'}
                className="tabular-nums mt-0.5 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-2.5 py-1.5 text-body-2-regular text-text-primary focus:border-accent-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
              />
            </div>
            <div>
              <label htmlFor={`${baseId}-step`} className="block text-[11px] text-text-tertiary">
                {tr('步长（可选）', 'Step (Optional)')}
              </label>
              <input
                id={`${baseId}-step`}
                type="number"
                step="any"
                value={stepVal}
                onChange={(e) => setStepVal(e.target.value)}
                onKeyDown={handleInputKeyDown}
                aria-invalid={rangeError ? 'true' : 'false'}
                className="tabular-nums mt-0.5 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-2.5 py-1.5 text-body-2-regular text-text-primary focus:border-accent-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
              />
            </div>
          </div>
          {rangeError && (
            <p role="alert" className="mt-1 text-caption-2-medium text-rose-600 dark:text-rose-400">
              {rangeError}
            </p>
          )}
        </div>

        {/* Linked Beliefs Picker */}
        <div>
          <span className="block text-caption-1-medium text-text-secondary">
            {tr(
              '绑定认知判断（判断被质疑或修订时，将自动在此假设标红提醒）',
              'Link Beliefs (automatically raises alerts here when a belief is revised or contested)',
            )}
          </span>
          {activeBeliefs.length === 0 ? (
            <p className="mt-1 text-caption-2-regular text-text-tertiary">
              {tr('当前项目尚未记录认知判断，可先在「认知」页添加。', 'No beliefs recorded yet. Add one in the Beliefs surface first.')}
            </p>
          ) : (
            <div className="mt-1.5 flex max-h-32 flex-wrap gap-1.5 overflow-y-auto rounded-xl bg-background-secondary-default/50 p-2">
              {activeBeliefs.map((b) => {
                const checked = beliefRefs.includes(b.belief_id);
                return (
                  <button
                    key={b.belief_id}
                    type="button"
                    aria-pressed={checked}
                    onClick={() => toggleBelief(b.belief_id)}
                    className={cx(
                      'cursor-pointer rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors',
                      checked
                        ? 'bg-[var(--accent)] text-[var(--accent-contrast)] shadow-2xs'
                        : 'bg-background-inner-default text-text-secondary hover:text-text-primary',
                    )}
                  >
                    {b.title}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onPress={onClose}>
            {tr('取消', 'Cancel')}
          </Button>
          <Button type="submit" variant="primary" loading={saving}>
            {tr('保存假设逻辑', 'Save Logic')}
          </Button>
        </div>
      </form>
    </StudioDialog>
  );
}

interface QualitativeNodeDialogProps {
  open: boolean;
  editingNode: ModelFormulaNode | null;
  availableUpstream: Array<{ id: string; label: string }>;
  availableAffects: Array<{ id: string; label: string }>;
  beliefs: BeliefItem[];
  saving: boolean;
  onClose: () => void;
  onSave: (node: {
    id: string;
    label: string;
    mechanism: string;
    open_question: string;
    depends_on: string[];
    affects: string[];
    belief_refs: string[];
  }) => Promise<void>;
  onDelete?: (nodeId: string) => Promise<void>;
}

export function QualitativeNodeDialog({
  open,
  editingNode,
  availableUpstream,
  availableAffects,
  beliefs,
  saving,
  onClose,
  onSave,
  onDelete,
}: QualitativeNodeDialogProps) {
  const { tr } = useI18n();
  const baseId = useId();
  const [label, setLabel] = useState('');
  const [mechanism, setMechanism] = useState('');
  const [openQuestion, setOpenQuestion] = useState('');
  const [dependsOn, setDependsOn] = useState<string[]>([]);
  const [affects, setAffects] = useState<string[]>([]);
  const [beliefRefs, setBeliefRefs] = useState<string[]>([]);
  const [labelError, setLabelError] = useState('');

  useEffect(() => {
    if (!open) return;
    setLabel(editingNode?.label || '');
    setMechanism(editingNode?.mechanism || '');
    setOpenQuestion(editingNode?.open_question || '');
    setDependsOn(editingNode?.depends_on ?? []);
    setAffects(editingNode?.affects ?? []);
    setBeliefRefs(editingNode?.belief_refs ?? []);
    setLabelError('');
  }, [open, editingNode]);

  const activeBeliefs = beliefs.filter((b) => !b.is_revised);

  const toggleIn = (setter: React.Dispatch<React.SetStateAction<string[]>>, id: string) => {
    setter((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanLabel = label.trim();
    if (!cleanLabel) {
      setLabelError(tr('请填写定性骨架节点的名称', 'Please enter a name for the qualitative node.'));
      return;
    }
    setLabelError('');
    const id =
      editingNode?.id ||
      `qual_${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 5)}`;
    await onSave({
      id,
      label: cleanLabel,
      mechanism: mechanism.trim(),
      open_question: openQuestion.trim(),
      depends_on: dependsOn,
      affects,
      belief_refs: beliefRefs,
    });
  };

  return (
    <StudioDialog
      open={open}
      onClose={onClose}
      title={
        editingNode
          ? `${tr('编辑定性骨架', 'Edit Qualitative Node')} · ${editingNode.label || ''}`
          : tr('新增定性因果骨架节点', 'Add Qualitative Causal Node')
      }
      subtitle={tr(
        '在尚未量化成数学公式之前，先把关键竞争变量、行业约束或结构风险放进因果图谱',
        'Place key competitive forces, constraints, or structural risks into the causal graph before quantifying them',
      )}
      widthClass="max-w-xl"
    >
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div>
          <label
            htmlFor={`${baseId}-label`}
            className="block text-caption-1-medium text-text-secondary"
          >
            {tr('节点名称', 'Node Name')}
          </label>
          <input
            id={`${baseId}-label`}
            type="text"
            required
            value={label}
            onChange={(e) => {
              setLabel(e.target.value);
              if (labelError) setLabelError('');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && isImeConfirmEnter(e)) e.preventDefault();
            }}
            aria-invalid={labelError ? 'true' : 'false'}
            aria-describedby={labelError ? `${baseId}-label-err` : undefined}
            placeholder={tr(
              '例如：AEC 有源铜缆替代边界 / 云厂商自研方案导入节奏',
              'e.g., AWS Bedrock Distribution Lock-In / Open-Weight Price Compression',
            )}
            className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25 user-invalid:border-rose-500"
          />
          {labelError && (
            <p
              id={`${baseId}-label-err`}
              role="alert"
              className="mt-1 text-caption-2-medium text-rose-600 dark:text-rose-400"
            >
              {labelError}
            </p>
          )}
        </div>

        <div>
          <label
            htmlFor={`${baseId}-mech`}
            className="block text-caption-1-medium text-text-secondary"
          >
            {tr('因果机制说明', 'Causal Mechanism')}
          </label>
          <textarea
            id={`${baseId}-mech`}
            rows={2}
            value={mechanism}
            onChange={(e) => setMechanism(e.target.value)}
            placeholder={tr(
              '描述该定性变量如何影响下游经营假设或收入驱动',
              'Describe how this qualitative factor transmits to downstream assumptions or revenue drivers',
            )}
            className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
          />
        </div>

        <div>
          <label
            htmlFor={`${baseId}-q`}
            className="block text-caption-1-medium text-text-secondary"
          >
            {tr('待量化 / 待查证问题', 'Open Question to Quantify')}
          </label>
          <input
            id={`${baseId}-q`}
            type="text"
            value={openQuestion}
            onChange={(e) => setOpenQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && isImeConfirmEnter(e)) e.preventDefault();
            }}
            placeholder={tr(
              '例如：需查清 AEC 在北美头部云厂机柜内短距互连的实际渗透率',
              'e.g., What share of enterprise API volume is protected by prompt caching & workflow lock-in?',
            )}
            className="mt-1 w-full rounded-xl border border-border-button-default bg-background-secondary-default/50 px-3 py-2 text-body-2-regular text-text-primary focus:border-accent-500 focus:bg-background-primary-default focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25"
          />
        </div>

        {/* Affects Downstream Targets */}
        <div>
          <span className="block text-caption-1-medium text-text-secondary">
            {tr(
              '影响下游假设或节点（在图谱中以紫色虚线连向目标）',
              'Downstream Targets Affected (rendered as dashed violet links)',
            )}
          </span>
          <div className="mt-1.5 flex max-h-28 flex-wrap gap-1.5 overflow-y-auto rounded-xl bg-background-secondary-default/50 p-2">
            {availableAffects
              .filter((item) => item.id !== editingNode?.id)
              .map((item) => {
                const checked = affects.includes(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={checked}
                    onClick={() => toggleIn(setAffects, item.id)}
                    className={cx(
                      'cursor-pointer rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors',
                      checked
                        ? 'bg-violet-600 text-white shadow-2xs'
                        : 'bg-background-inner-default text-text-secondary hover:text-text-primary',
                    )}
                  >
                    {item.label}
                  </button>
                );
              })}
          </div>
        </div>

        {/* Upstream Depends On */}
        {availableUpstream.length > 0 && (
          <div>
            <span className="block text-caption-1-medium text-text-secondary">
              {tr('上游触发因素（可选）', 'Upstream Triggers (Optional)')}
            </span>
            <div className="mt-1.5 flex max-h-24 flex-wrap gap-1.5 overflow-y-auto rounded-xl bg-background-secondary-default/50 p-2">
              {availableUpstream
                .filter((item) => item.id !== editingNode?.id)
                .map((item) => {
                  const checked = dependsOn.includes(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={checked}
                      onClick={() => toggleIn(setDependsOn, item.id)}
                      className={cx(
                        'cursor-pointer rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors',
                        checked
                          ? 'bg-[var(--accent)] text-[var(--accent-contrast)] shadow-2xs'
                          : 'bg-background-inner-default text-text-secondary hover:text-text-primary',
                      )}
                    >
                      {item.label}
                    </button>
                  );
                })}
            </div>
          </div>
        )}

        {/* Linked Beliefs */}
        {activeBeliefs.length > 0 && (
          <div>
            <span className="block text-caption-1-medium text-text-secondary">
              {tr('关联认知判断（可选）', 'Linked Beliefs (Optional)')}
            </span>
            <div className="mt-1.5 flex max-h-24 flex-wrap gap-1.5 overflow-y-auto rounded-xl bg-background-secondary-default/50 p-2">
              {activeBeliefs.map((b) => {
                const checked = beliefRefs.includes(b.belief_id);
                return (
                  <button
                    key={b.belief_id}
                    type="button"
                    aria-pressed={checked}
                    onClick={() => toggleIn(setBeliefRefs, b.belief_id)}
                    className={cx(
                      'cursor-pointer rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors',
                      checked
                        ? 'bg-[var(--accent)] text-[var(--accent-contrast)] shadow-2xs'
                        : 'bg-background-inner-default text-text-secondary hover:text-text-primary',
                    )}
                  >
                    {b.title}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex items-center justify-between pt-2">
          <div>
            {editingNode && onDelete && (
              <Button
                variant="ghost"
                size="sm"
                icon={<RiDeleteBin6Line className="size-3.5 text-rose-500" />}
                onPress={() => onDelete(editingNode.id)}
              >
                <span className="text-rose-600 dark:text-rose-400">
                  {tr('删除骨架', 'Delete Node')}
                </span>
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" onPress={onClose}>
              {tr('取消', 'Cancel')}
            </Button>
            <Button type="submit" variant="primary" loading={saving}>
              {editingNode ? tr('保存修改', 'Save Changes') : tr('加入因果图谱', 'Add to Graph')}
            </Button>
          </div>
        </div>
      </form>
    </StudioDialog>
  );
}
