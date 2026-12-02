import type {
  ModelFormulaNode,
  ModelGraphNode,
  ModelOutput,
  ModelRunResult,
} from '../api/types';
import { formatValue } from './format';
import { trLocale, type Locale } from './i18n';

/** Minimum legible auto-fit scale. Below it the graph falls back to 1:1 horizontal scroll. */
export const MIN_FIT_SCALE = 0.72;

export function offsetRelativeTo(
  el: HTMLElement,
  ancestor: HTMLElement,
): { left: number; top: number } {
  let left = 0;
  let top = 0;
  let cur: HTMLElement | null = el;
  while (cur && cur !== ancestor) {
    left += cur.offsetLeft;
    top += cur.offsetTop;
    cur = cur.offsetParent as HTMLElement | null;
  }
  return { left, top };
}

export const GRAPH_CATEGORY_META: Record<
  ModelGraphNode['category'],
  { labelZh: string; labelEn: string; dot: string; stripe: string; pill: string; border: string }
> = {
  input: {
    labelZh: '底表输入',
    labelEn: 'Table Input',
    dot: 'bg-slate-400',
    stripe: 'bg-slate-400',
    pill: 'bg-slate-100 text-slate-600 dark:bg-slate-800/80 dark:text-slate-300',
    border: 'border-[var(--border-card)]',
  },
  assumption: {
    labelZh: '关键假设',
    labelEn: 'Assumption',
    dot: 'bg-[var(--assumption)]',
    stripe: 'bg-[var(--assumption)]',
    pill: 'bg-[var(--assumption-soft)] text-amber-800 dark:text-amber-300',
    border: 'border-[color-mix(in_oklab,var(--assumption)_34%,transparent)]',
  },
  qualitative: {
    labelZh: '定性骨架',
    labelEn: 'Qualitative',
    dot: 'bg-violet-500',
    stripe: 'bg-violet-500 dark:bg-violet-400',
    pill: 'bg-violet-50 text-violet-700 dark:bg-violet-950/70 dark:text-violet-300',
    border: 'border-dashed border-violet-300 dark:border-violet-700/80',
  },
  driver: {
    labelZh: '经营驱动',
    labelEn: 'Driver',
    dot: 'bg-[var(--accent)]',
    stripe: 'bg-[var(--accent)]',
    pill: 'bg-[var(--accent-soft)] text-accent-700 dark:text-accent-300',
    border: 'border-[var(--border-card)]',
  },
  output: {
    labelZh: '核心产出',
    labelEn: 'Core Output',
    dot: 'bg-emerald-500',
    stripe: 'bg-emerald-500 dark:bg-emerald-400',
    pill: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300',
    border: 'border-emerald-300/80 dark:border-emerald-800/60',
  },
};

export function layerHeading(
  nodes: ModelGraphNode[],
  idx: number,
  total: number,
  locale: Locale,
): string {
  const cats = new Set(nodes.map((n) => n.category));
  if (idx === 0 && (cats.has('input') || cats.has('assumption'))) {
    return cats.has('qualitative')
      ? trLocale('输入 · 假设 · 骨架', 'Inputs · Drivers · Qualitative', locale)
      : trLocale('输入与关键假设', 'Inputs & Key Assumptions', locale);
  }
  if (idx === total - 1 && cats.has('output')) {
    return trLocale('核心财务与估值产出', 'Core Financial & Valuation Outputs', locale);
  }
  if (cats.has('qualitative') && cats.size === 1) {
    return trLocale('定性因果骨架', 'Qualitative Skeleton', locale);
  }
  if (cats.has('output') && !cats.has('driver')) {
    return trLocale('核心产出', 'Core Outputs', locale);
  }
  return trLocale(`推演层 ${idx + 1}`, `Layer ${idx + 1}`, locale);
}

export function formatNodeMetric(
  node: ModelGraphNode,
  runData: ModelRunResult,
  focusPeriod: string | null,
): string | null {
  if (node.category === 'assumption') {
    const val = runData.assumptions[node.id];
    const spec = runData.assumption_specs[node.id];
    if (val === null || val === undefined) return null;
    return formatValue(val, { unit: spec?.unit, currency: spec?.currency, scale: spec?.scale });
  }
  const out: ModelOutput | undefined = runData.outputs[node.id];
  if (!out || out.kind === 'qualitative') return null;
  const val =
    typeof out.value === 'object' && out.value !== null
      ? focusPeriod
        ? out.value[focusPeriod]
        : Object.values(out.value).find((v) => typeof v === 'number') ?? null
      : out.value;
  if (val === null || val === undefined) return null;
  return formatValue(val, {
    unit: out.unit,
    currency: out.currency,
    scale: out.scale,
    compact: out.scale === 1,
  });
}

export function readableFormulaLines(
  spec: ModelFormulaNode | undefined,
  labelMap: Map<string, string>,
  locale: Locale,
): Array<{ tag: string; text: string }> {
  if (!spec) return [];
  const humanize = (expr: string) =>
    expr.replace(/\b[A-Za-z_\u4e00-\u9fa5][A-Za-z0-9_\u4e00-\u9fa5]*\b/g, (tok) => {
      const label = labelMap.get(tok);
      return label ? (locale === 'en' ? `[${label}]` : `「${label}」`) : tok;
    });
  const lines: Array<{ tag: string; text: string }> = [];
  if (spec.actuals) lines.push({ tag: trLocale('实绩期', 'Actuals', locale), text: humanize(spec.actuals) });
  if (spec.forecast) lines.push({ tag: trLocale('预测期', 'Forecast', locale), text: humanize(spec.forecast) });
  if (spec.period_expressions && typeof spec.period_expressions === 'object') {
    for (const [period, expr] of Object.entries(spec.period_expressions)) {
      if (typeof expr === 'string' && expr.trim()) {
        lines.push({ tag: period, text: humanize(expr) });
      }
    }
  }
  if (spec.expression) {
    lines.push({
      tag: lines.length ? trLocale('默认回退', 'Fallback', locale) : trLocale('计算关系', 'Formula', locale),
      text: humanize(spec.expression),
    });
  }
  return lines;
}
