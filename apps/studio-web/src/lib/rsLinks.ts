import type { PinnedRef } from '../api/types';
import { getLocale, trLocale, type Locale } from './i18n';

export interface ParsedRsUri {
  raw: string;
  slug: string;
  kind: 'belief' | 'annotation' | 'doc' | 'table' | 'chart' | 'source' | 'model' | 'thread';
  id: string;
  layer?: 'base' | 'research';
  fragment?: string;
}

export function parseRsUri(raw: string): ParsedRsUri | null {
  if (!raw || !raw.startsWith('rs://')) return null;
  const withoutScheme = raw.slice('rs://'.length);
  const hashIdx = withoutScheme.indexOf('#');
  const pathPart = hashIdx >= 0 ? withoutScheme.slice(0, hashIdx) : withoutScheme;
  const fragment = hashIdx >= 0 ? withoutScheme.slice(hashIdx + 1) : undefined;
  const parts = pathPart.split('/').filter(Boolean);
  if (parts.length < 3) return null;
  const [slug, kind, ...rest] = parts;
  if (kind === 'table' && rest.length === 2 && (rest[0] === 'base' || rest[0] === 'research')) {
    return { raw, slug, kind: 'table', layer: rest[0], id: rest[1], fragment };
  }
  if (
    rest.length === 1 &&
    (kind === 'belief' ||
      kind === 'annotation' ||
      kind === 'doc' ||
      kind === 'chart' ||
      kind === 'source' ||
      kind === 'model' ||
      kind === 'thread')
  ) {
    return { raw, slug, kind, id: rest[0], fragment };
  }
  return null;
}

export function buildRsUri(
  slug: string,
  kind: ParsedRsUri['kind'],
  id: string,
  options?: { layer?: 'base' | 'research'; fragment?: string },
): string {
  const base =
    kind === 'table'
      ? `rs://${slug}/table/${options?.layer ?? 'research'}/${id}`
      : `rs://${slug}/${kind}/${id}`;
  return options?.fragment ? `${base}#${options.fragment}` : base;
}

const KIND_LABELS_ZH: Record<ParsedRsUri['kind'], string> = {
  belief: '判断',
  annotation: '批注',
  doc: '文稿',
  table: '数据表',
  chart: '图表',
  source: '来源',
  model: '模型',
  thread: '探索',
};

const KIND_LABELS_EN: Record<ParsedRsUri['kind'], string> = {
  belief: 'Belief',
  annotation: 'Note',
  doc: 'Memo',
  table: 'Table',
  chart: 'Chart',
  source: 'Source',
  model: 'Model',
  thread: 'Thread',
};

export function formatRsPillLabel(uri: string, fallbackLabel?: string, locale?: Locale): string {
  if (fallbackLabel && fallbackLabel.trim()) return fallbackLabel.trim();
  const parsed = parseRsUri(uri);
  if (!parsed) return uri;
  const loc = locale ?? getLocale();
  const kindLabel = loc === 'en' ? KIND_LABELS_EN[parsed.kind] : KIND_LABELS_ZH[parsed.kind];
  if (parsed.fragment) {
    const [, val] = parsed.fragment.split('=');
    return `${kindLabel} · ${val || parsed.fragment}`;
  }
  return `${kindLabel} · ${parsed.id}`;
}

export function normalizePinnedRef(ref: string | PinnedRef): PinnedRef {
  if (typeof ref === 'string') {
    return { uri: ref, label: formatRsPillLabel(ref) };
  }
  return {
    ...ref,
    label: ref.label || formatRsPillLabel(ref.uri),
  };
}

export function friendlyErrorMessage(err: unknown, locale?: Locale): string {
  const loc = locale ?? getLocale();
  const code = err instanceof Error ? err.message : String(err ?? '');
  const map: Record<string, [string, string]> = {
    asset_managed_endpoint_required: [
      '该内容受保护，请在对应功能面板操作',
      'This ledger asset is protected. Use its dedicated panel to modify it.',
    ],
    belief_not_chain_tip: [
      '该判断已有更新的后续版本，请基于最新版本进行修正',
      'A newer revision of this belief exists. Revise from the latest version.',
    ],
    belief_in_revision_chain: [
      '该判断已进入演变记录链条，为保留复盘历史不可删除',
      'This belief is part of a revision chain and cannot be deleted.',
    ],
    belief_supersedes_immutable: [
      '不可修改判断的演变关联链条',
      'The belief supersedes link is immutable.',
    ],
    asset_already_exists: [
      '同名条目已存在，请更换标识后再试',
      'An item with this identifier already exists. Choose a different ID.',
    ],
    proposal_etag_mismatch: [
      '探索提案刚有新变动，已自动刷新，请核对后再提交',
      'This proposal changed on disk and was refreshed. Review before submitting.',
    ],
    base_etag_mismatch: [
      '目标内容在你审阅期间已被改动，可刷新核对或勾选“忽略改动强制合入”',
      'Target changed during review. Refresh to compare or enable force-merge override.',
    ],
    base_etag_required: [
      '目标内容已存在但提案未声明基准版本，请核对后再决定是否强制合入',
      'Target exists without a declared base version. Review before forcing merge.',
    ],
    proposal_item_not_pending: [
      '所选建议已被处理，请刷新查看最新状态',
      'This proposal item has already been processed. Refresh for latest status.',
    ],
    source_anchor_conflict: [
      '该来源的既有摘录锚点不可被静默改写，请使用新锚点或新来源',
      'Existing source anchors cannot be silently overwritten. Add a new anchor or source.',
    ],
    source_identity_conflict: [
      '不可覆盖已有来源的原件定位信息',
      'Cannot overwrite the primary document identity of an existing source.',
    ],
    undo_not_last_promote: [
      '仅支持撤销本回合最近一次成功合入',
      'Only the most recent promote batch in this round can be undone.',
    ],
    undo_snapshot_unavailable: [
      '找不到该批次的本地撤销快照，无法自动撤销',
      'Undo snapshot for this batch is unavailable.',
    ],
    undo_post_etag_mismatch: [
      '合入后的文件已被继续编辑，为防止误覆盖已阻止撤销',
      'Promoted files were modified afterward. Undo blocked to prevent overwriting.',
    ],
    rebuttal_text_required: [
      '请填写你的反驳或追问内容',
      'Please enter your rebuttal or follow-up question.',
    ],
    human_revision_statement_required: [
      '修正原判断时请亲笔写下新的判断正文',
      'Write the revised belief statement in your own words.',
    ],
    thread_archived: [
      '该探索回合已归档，不可再修改',
      'This exploration round is archived and read-only.',
    ],
    annotation_already_resolved: [
      '该批注已标记为已解决',
      'This annotation is already resolved.',
    ],
    duplicate_model_revision_in_batch: [
      '同一批次不能同时接受两条针对同一模型的结构重构建议，请择一采纳',
      'Cannot adopt two structural revisions for the same model in one batch.',
    ],
    model_id_mismatch: [
      '重构建议中的模型标识与目标模型不一致',
      'Model ID in the revision payload does not match the target model.',
    ],
    invalid_model_candidate: [
      '候选模型结构不合法，无法解析',
      'Candidate model structure is invalid and cannot be parsed.',
    ],
    qualitative_target_unsupported: [
      '定性骨架节点尚未量化，不支持作为数值敏感性或瀑布目标',
      'Qualitative skeleton nodes are not quantified and cannot be numeric sensitivity targets.',
    ],
    elasticity_budget_exceeded: [
      '假设项超过单因素区间扫描上限，已保留基础测算结果',
      'Assumption count exceeded elasticity scan budget; baseline results preserved.',
    ],
    demo_fetch_disabled: [
      '在线沙盒演示模式已禁用外网实时抓数，请直接查询内置示例数据',
      'Live external fetch is disabled in hosted demo sandbox mode. Query bundled data instead.',
    ],
  };
  const hit = map[code];
  if (hit) return trLocale(hit[0], hit[1], loc);
  if (code && !code.includes('_')) return code;
  return trLocale('操作未能完成，请刷新后重试', 'Action could not be completed. Refresh and try again.', loc);
}
