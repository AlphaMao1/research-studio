import type { BeliefKind, ConvictionLevel, EvidenceStatus } from '../api/types';

export type BeliefFilterMode = 'active' | 'my_call' | 'hunch' | 'open_question' | 'revised';

export const BELIEF_KIND_META: Record<
  BeliefKind,
  { labelZh: string; labelEn: string; badge: string; stripe: string }
> = {
  my_call: {
    labelZh: '我的判断',
    labelEn: 'My Call',
    badge: 'bg-accent-100 text-accent-700 dark:bg-accent-950 dark:text-accent-300',
    stripe: 'bg-accent-600 dark:bg-accent-400',
  },
  hunch: {
    labelZh: '我的怀疑',
    labelEn: 'Hunch',
    badge: 'bg-violet-100 text-violet-700 dark:bg-violet-950/70 dark:text-violet-300',
    stripe: 'bg-violet-500 dark:bg-violet-400',
  },
  open_question: {
    labelZh: '待补空白',
    labelEn: 'Open Question',
    badge: 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300',
    stripe: 'bg-amber-500 dark:bg-amber-400',
  },
};

export const BELIEF_EVIDENCE_META: Record<
  EvidenceStatus,
  { labelZh: string; labelEn: string; badge: string }
> = {
  verified: {
    labelZh: '一手证实',
    labelEn: 'Verified',
    badge: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300',
  },
  partial: {
    labelZh: '部分支撑',
    labelEn: 'Partial',
    badge: 'bg-[var(--accent-soft)] text-accent-700 dark:text-accent-300',
  },
  contested: {
    labelZh: '出现反证',
    labelEn: 'Contested',
    badge: 'bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300',
  },
  unverified: {
    labelZh: '尚无一手证据',
    labelEn: 'Unverified',
    badge: 'bg-[var(--bg-well)] text-text-tertiary',
  },
};

export const CONVICTION_LABEL: Record<ConvictionLevel, [string, string]> = {
  high: ['高确信', 'High Conviction'],
  medium: ['中确信', 'Medium Conviction'],
  low: ['低确信', 'Low Conviction'],
};

export function parseSourceRefLabel(ref: string | Record<string, unknown>): {
  raw: string;
  display: string;
} {
  if (typeof ref === 'string') {
    const clean = ref.replace(/^@?source:/, '');
    const [sid, anc] = clean.split('#');
    return { raw: clean, display: anc ? `${sid} · ${anc}` : sid };
  }
  const sid = String(ref.source_id || '');
  const anc = ref.anchor_id ? String(ref.anchor_id) : '';
  return { raw: anc ? `${sid}#${anc}` : sid, display: anc ? `${sid} · ${anc}` : sid };
}
