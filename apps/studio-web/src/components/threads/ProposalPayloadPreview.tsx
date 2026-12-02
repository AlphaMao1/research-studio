import { lazy, memo, Suspense, useState } from 'react';
import { RiChatQuoteLine, RiFileTextLine, RiGitBranchLine, RiLinkM } from '@remixicon/react';
import { studioApi } from '../../api/client';
import type { BeliefItem, ModelDiffResult, ProposalItem } from '../../api/types';
import { useI18n } from '../../lib/i18n';
import { buildRsUri, friendlyErrorMessage } from '../../lib/rsLinks';
import { Button } from '../ui';

const ModelDiffPanel = lazy(() =>
  import('../model/ModelDiffPanel').then((m) => ({ default: m.ModelDiffPanel })),
);

export interface ProposalPayloadPreviewProps {
  projectSlug: string;
  roundId: string;
  item: ProposalItem;
  beliefsById: Map<string, BeliefItem>;
  resolveSourceLabel: (rawRef: string) => string;
  onNavigateRsUri: (uri: string) => void;
  onOpenSourceRef: (ref: string) => void;
}

export const ProposalPayloadPreview = memo(function ProposalPayloadPreview({
  projectSlug,
  roundId,
  item,
  beliefsById,
  resolveSourceLabel,
  onNavigateRsUri,
  onOpenSourceRef,
}: ProposalPayloadPreviewProps) {
  const { tr } = useI18n();
  const [diffOpen, setDiffOpen] = useState(false);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffScenario, setDiffScenario] = useState('base');
  const [diffData, setDiffData] = useState<ModelDiffResult | null>(null);
  const [diffError, setDiffError] = useState<string | null>(null);
  const p = item.payload ?? {};

  if (item.op === 'challenge_belief' || item.op === 'attach_evidence_to_belief') {
    const bid = typeof p.belief_id === 'string' ? p.belief_id : '';
    const target = bid ? beliefsById.get(bid) : undefined;
    const refs = Array.isArray(p.source_refs) ? p.source_refs : [];
    return (
      <div className="mt-3 space-y-2 rounded-xl bg-background-secondary-default/65 p-3.5 text-caption-1-regular">
        {bid && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-text-tertiary">{tr('目标判断：', 'Target Belief: ')}</span>
            <button
              type="button"
              onClick={() => onNavigateRsUri(buildRsUri(projectSlug, 'belief', bid))}
              className="inline-flex cursor-pointer items-center gap-1 font-semibold text-accent-700 hover:underline dark:text-accent-300"
            >
              <RiLinkM className="size-3" />
              <span>{target?.title || bid}</span>
            </button>
          </div>
        )}
        {typeof p.counter_evidence === 'string' && p.counter_evidence && (
          <p className="leading-relaxed text-rose-800 dark:text-rose-200">{p.counter_evidence}</p>
        )}
        {typeof p.suggested_statement === 'string' && p.suggested_statement && (
          <div className="rounded-lg bg-background-inner-default px-3 py-2 text-text-secondary">
            <span className="font-semibold text-text-primary">
              {tr('参考替代措辞：', 'Suggested Alternative Wording: ')}
            </span>
            {p.suggested_statement}
          </div>
        )}
        {refs.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {refs.map((r, i) => {
              const raw = typeof r === 'string' ? r.replace(/^@?source:/, '') : String(r);
              const friendly = resolveSourceLabel(raw);
              return (
                <button
                  key={i}
                  type="button"
                  title={friendly}
                  onClick={() => onOpenSourceRef(raw)}
                  className="inline-flex max-w-[260px] cursor-pointer items-center gap-1 rounded-md bg-background-inner-default px-2 py-0.5 text-caption-2-medium text-text-secondary hover:text-accent-600"
                >
                  <RiFileTextLine className="size-3 shrink-0" />
                  <span className="truncate">{friendly}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  if (item.op === 'propose_belief') {
    return (
      <div className="mt-3 space-y-1.5 rounded-xl bg-background-secondary-default/65 p-3.5 text-caption-1-regular text-text-secondary">
        {typeof p.statement === 'string' && p.statement && (
          <p className="leading-relaxed text-text-primary">{p.statement}</p>
        )}
        {typeof p.reasoning === 'string' && p.reasoning && (
          <p>
            <strong className="text-text-primary">{tr('依据：', 'Reasoning: ')}</strong>
            {p.reasoning}
          </p>
        )}
        {typeof p.falsifier === 'string' && p.falsifier && (
          <p>
            <strong className="text-text-primary">{tr('证伪条件：', 'Falsifier: ')}</strong>
            {p.falsifier}
          </p>
        )}
      </div>
    );
  }

  if (item.op === 'add_source') {
    const anchors = Array.isArray(p.anchors) ? (p.anchors as Array<Record<string, unknown>>) : [];
    return (
      <div className="mt-3 space-y-1.5 rounded-xl bg-background-secondary-default/65 p-3.5 text-caption-1-regular text-text-secondary">
        <div className="font-semibold text-text-primary">
          {String(p.title || p.source_id || tr('新来源', 'New Source'))}
        </div>
        {anchors.slice(0, 3).map((anc, i) => (
          <div key={i} className="border-s-2 border-accent-500/40 ps-2.5">
            <span className="font-medium text-text-primary">
              {String(anc.label || tr('摘录', 'Excerpt'))}:{' '}
            </span>
            <span>“{String(anc.quote || '')}”</span>
          </div>
        ))}
      </div>
    );
  }

  if (item.op === 'upsert_document') {
    const md = typeof p.markdown === 'string' ? p.markdown : '';
    const isLong = md.length > 260 || md.split('\n').length > 4;
    return (
      <div className="mt-3 rounded-xl bg-background-secondary-default/65 p-3.5 text-caption-1-regular text-text-secondary">
        <div className="mb-1 text-[11px] font-semibold text-text-primary">
          {p.mode === 'append'
            ? tr('追加文稿段落', 'Append Memo Section')
            : tr('更新研究文稿', 'Update Research Memo')}
        </div>
        {isLong ? (
          <details className="studio-disclosure">
            <summary className="text-caption-1-medium text-accent-700 hover:underline dark:text-accent-300">
              <span>
                {tr(
                  `展开查看完整提案正文（${md.length} 字）`,
                  `Expand full proposal text (${md.length} chars)`,
                )}
              </span>
            </summary>
            <div className="mt-2 max-h-[320px] overflow-y-auto whitespace-pre-wrap rounded-lg bg-background-inner-default p-3 leading-relaxed text-text-primary">
              {md}
            </div>
          </details>
        ) : (
          <p className="whitespace-pre-wrap leading-relaxed text-text-primary">{md}</p>
        )}
      </div>
    );
  }

  if (item.op === 'upsert_table' || item.op === 'upsert_chart') {
    const title =
      typeof p.metadata === 'object' && p.metadata && 'title' in p.metadata
        ? String((p.metadata as Record<string, unknown>).title || '')
        : typeof p.spec === 'object' && p.spec && 'title' in p.spec
          ? String((p.spec as Record<string, unknown>).title || '')
          : '';
    const rawPreview =
      item.op === 'upsert_table' ? String(p.csv || '') : JSON.stringify(p.spec ?? {}, null, 2);
    return (
      <div className="mt-3 rounded-xl bg-background-secondary-default/65 p-3.5 text-caption-1-regular text-text-secondary">
        {title && <div className="mb-1 font-semibold text-text-primary">{title}</div>}
        <details className="studio-disclosure">
          <summary className="text-caption-1-medium text-accent-700 hover:underline dark:text-accent-300">
            <span>
              {item.op === 'upsert_table'
                ? tr('展开查看完整表格数据', 'Expand full table CSV')
                : tr('展开查看完整图表定义', 'Expand full chart spec')}
            </span>
          </summary>
          <pre className="mt-2 max-h-[260px] overflow-auto rounded-lg bg-background-inner-default p-3 font-mono text-[11.5px] leading-relaxed text-text-primary">
            {rawPreview}
          </pre>
        </details>
      </div>
    );
  }

  if (item.op === 'address_annotation') {
    const annId = typeof p.annotation_id === 'string' ? p.annotation_id : '';
    return (
      <div className="mt-3 space-y-1.5 rounded-xl bg-background-secondary-default/65 p-3.5 text-caption-1-regular text-text-secondary">
        {annId && (
          <button
            type="button"
            onClick={() => onNavigateRsUri(buildRsUri(projectSlug, 'annotation', annId))}
            className="inline-flex cursor-pointer items-center gap-1 font-semibold text-accent-700 hover:underline dark:text-accent-300"
          >
            <RiChatQuoteLine className="size-3.5" />
            <span>{tr('定位到原批注', 'Jump to Margin Note')}</span>
          </button>
        )}
        {typeof p.response_summary === 'string' && p.response_summary && (
          <p className="leading-relaxed text-text-primary">{p.response_summary}</p>
        )}
      </div>
    );
  }

  if (item.op === 'propose_model_revision') {
    const mid = typeof p.model_id === 'string' ? p.model_id : '';
    const changeSummary = typeof p.change_summary === 'string' ? p.change_summary : '';
    const candidate =
      typeof p.model === 'object' && p.model !== null ? (p.model as Record<string, unknown>) : null;
    const candidateTitle =
      candidate && typeof candidate.title === 'string' ? candidate.title : mid;
    const assumptionCount = Array.isArray(candidate?.assumptions) ? candidate.assumptions.length : 0;
    const nodeCount = Array.isArray(candidate?.nodes) ? candidate.nodes.length : 0;

    const fetchScenarioDiff = async (sid: string) => {
      if (!mid) return;
      setDiffScenario(sid);
      setDiffLoading(true);
      setDiffError(null);
      try {
        const res = await studioApi.diffModel(
          projectSlug,
          mid,
          item.status === 'pending'
            ? { round_id: roundId, item_id: item.item_id, scenario_id: sid }
            : { candidate: candidate ?? {}, scenario_id: sid },
        );
        setDiffData(res);
      } catch (err) {
        setDiffError(friendlyErrorMessage(err));
      } finally {
        setDiffLoading(false);
      }
    };

    const handleToggleDiff = async () => {
      if (diffOpen) {
        setDiffOpen(false);
        return;
      }
      setDiffOpen(true);
      if (diffData || !mid) return;
      await fetchScenarioDiff(diffScenario);
    };

    const scenarioOptions = diffData
      ? [
          { id: 'base', label: tr('基准情景', 'Base') },
          ...diffData.affected_scenarios
            .filter((s) => s.scenario_id !== 'base')
            .map((s) => ({
              id: s.scenario_id,
              label: (s.title || s.scenario_id).split(/[：:]/)[0]?.trim() || s.scenario_id,
            })),
        ]
      : undefined;

    return (
      <div className="mt-3 space-y-2.5 rounded-xl bg-background-secondary-default/65 p-3.5 text-caption-1-regular text-text-secondary">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {mid && (
              <button
                type="button"
                onClick={() => onNavigateRsUri(buildRsUri(projectSlug, 'model', mid))}
                className="inline-flex cursor-pointer items-center gap-1 font-semibold text-accent-700 hover:underline dark:text-accent-300"
              >
                <RiGitBranchLine className="size-3.5" />
                <span>
                  {tr('目标模型：', 'Target Model: ')}
                  {candidateTitle || mid}
                </span>
              </button>
            )}
            <span className="rounded-full bg-background-inner-default px-2 py-0.5 text-[11px] text-text-tertiary">
              {tr(
                `${assumptionCount} 项假设 · ${nodeCount} 个节点`,
                `${assumptionCount} assumptions · ${nodeCount} nodes`,
              )}
            </span>
          </div>

          {mid && (
            <Button variant="secondary" size="xs" onPress={handleToggleDiff}>
              {diffOpen
                ? tr('收起沙盘对比', 'Hide Sandbox Diff')
                : tr('查看沙盘结构与结果对比', 'Preview Sandbox Diff')}
            </Button>
          )}
        </div>

        {changeSummary && <p className="leading-relaxed text-text-primary">{changeSummary}</p>}

        {diffOpen && (
          <div className="pt-1">
            {diffLoading ? (
              <div className="rounded-xl bg-background-inner-default py-6 text-center text-caption-1-regular text-text-tertiary">
                {tr(
                  '正在同一份底表数据上测算结构与结果差异…',
                  'Computing same-data structural & output diff…',
                )}
              </div>
            ) : diffError ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50/70 px-3 py-2 text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
                {tr('无法生成沙盘预览：', 'Failed to compute sandbox diff: ')}
                {diffError}
              </div>
            ) : diffData ? (
              <Suspense fallback={null}>
                <ModelDiffPanel
                  diff={diffData}
                  compact
                  scenarioOptions={scenarioOptions}
                  onSelectScenario={(sid) => {
                    if (sid !== diffData.scenario_id) void fetchScenarioDiff(sid);
                  }}
                />
              </Suspense>
            ) : null}
          </div>
        )}
      </div>
    );
  }

  return null;
});
