import type {
  BeliefKind,
  ProposalItem,
  ProposalOp,
  ReviewDecisionInput,
  ThreadRelationKind,
  ThreadStatus,
} from '../api/types';
import { makeShortId } from './ids';

export const RELATION_LABEL: Record<ThreadRelationKind, [string, string]> = {
  opens: ['新开维度', 'New Angle'],
  supports: ['补充证据', 'Evidence Check'],
  drills_into: ['深挖追问', 'Deep Dive'],
  challenges: ['质疑证伪', 'Red-Team Challenge'],
};

export const THREAD_STATUS_META: Record<
  ThreadStatus,
  { labelZh: string; labelEn: string; dot: string; badge: string }
> = {
  ready_for_review: {
    labelZh: '待审阅',
    labelEn: 'Ready for Review',
    dot: 'bg-accent-600 dark:bg-accent-400',
    badge: 'bg-accent-100 text-accent-700 dark:bg-accent-950 dark:text-accent-300',
  },
  open: {
    labelZh: '探索中',
    labelEn: 'In Progress',
    dot: 'bg-amber-500',
    badge: 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300',
  },
  reviewed: {
    labelZh: '已审毕',
    labelEn: 'Reviewed',
    dot: 'bg-emerald-500',
    badge: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300',
  },
  archived: {
    labelZh: '已归档',
    labelEn: 'Archived',
    dot: 'bg-neutral-400',
    badge: 'bg-background-secondary-default text-text-tertiary',
  },
};

export const PROPOSAL_OP_LABELS: Record<ProposalOp, [string, string]> = {
  add_source: ['补充一手来源', 'Add Primary Source'],
  upsert_document: ['更新研究文稿', 'Update Research Memo'],
  upsert_table: ['更新数据表', 'Update Data Table'],
  upsert_chart: ['更新图表规格', 'Update Chart Spec'],
  attach_evidence_to_belief: ['为判断补充证据', 'Attach Evidence to Belief'],
  challenge_belief: ['对判断提出反证', 'Challenge Belief'],
  propose_belief: ['建议新增认知条目', 'Propose New Belief'],
  address_annotation: ['回应页边批注', 'Address Margin Note'],
  propose_model_revision: ['重构模型结构', 'Refactor Operating Model'],
};

export interface DraftDecisionState {
  action: 'accept' | 'reject' | 'rebut';
  rebuttalText: string;
  overrideTitle: string;
  overrideStatement: string;
  overrideKind: BeliefKind;
  overrideRevisionNote: string;
  reviseOldBelief: boolean;
}

export interface BuildReviewResult {
  decisions: ReviewDecisionInput[];
  errorZh?: string;
  errorEn?: string;
}

export function buildReviewDecisions(
  items: ProposalItem[],
  selectedEntries: Array<[string, DraftDecisionState]>,
): BuildReviewResult {
  const payloadDecisions: ReviewDecisionInput[] = [];
  for (const [itemId, draft] of selectedEntries) {
    const item = items.find((i) => i.item_id === itemId);
    if (!item) continue;

    if (draft.action === 'rebut') {
      if (!draft.rebuttalText.trim()) {
        return {
          decisions: [],
          errorZh: `请为「${item.title || '待反驳建议'}」写一句你的反驳或追问`,
          errorEn: `Please enter a rebuttal or follow-up for "${item.title || 'proposal item'}"`,
        };
      }
      payloadDecisions.push({
        item_id: itemId,
        action: 'rebut',
        rebuttal_text: draft.rebuttalText.trim(),
      });
    } else if (draft.action === 'reject') {
      payloadDecisions.push({ item_id: itemId, action: 'reject' });
    } else {
      const humanOverride: Record<string, unknown> = {};
      if (item.op === 'propose_belief') {
        if (draft.overrideTitle.trim()) humanOverride.title = draft.overrideTitle.trim();
        if (draft.overrideStatement.trim()) humanOverride.statement = draft.overrideStatement.trim();
        humanOverride.kind = draft.overrideKind;
      } else if (item.op === 'challenge_belief' && draft.reviseOldBelief) {
        if (!draft.overrideStatement.trim()) {
          return {
            decisions: [],
            errorZh: '勾选同时修正原判断时，请亲笔填写新的判断正文',
            errorEn: 'Write the revised belief statement in your own words',
          };
        }
        humanOverride.revise = true;
        humanOverride.new_belief_id = makeShortId('b');
        humanOverride.statement = draft.overrideStatement.trim();
        if (draft.overrideTitle.trim()) humanOverride.title = draft.overrideTitle.trim();
        if (draft.overrideRevisionNote.trim()) {
          humanOverride.revision_note = draft.overrideRevisionNote.trim();
        }
      }
      payloadDecisions.push({
        item_id: itemId,
        action: 'accept',
        ...(Object.keys(humanOverride).length > 0 ? { human_override: humanOverride } : {}),
      });
    }
  }
  return { decisions: payloadDecisions };
}
