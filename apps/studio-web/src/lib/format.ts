import type { ProjectMeta } from '../api/types';
import { getLocale, trLocale, type Locale } from './i18n';

function createFormatters(locale: Locale) {
  const tag = locale === 'en' ? 'en-US' : 'zh-CN';
  return {
    numFmt2: new Intl.NumberFormat(tag, { maximumFractionDigits: 2, minimumFractionDigits: 0 }),
    numFmtFixed2: new Intl.NumberFormat(tag, { maximumFractionDigits: 2, minimumFractionDigits: 2 }),
    numFmt1: new Intl.NumberFormat(tag, { maximumFractionDigits: 1, minimumFractionDigits: 1 }),
    intFmt: new Intl.NumberFormat(tag, { maximumFractionDigits: 0 }),
  };
}

const FORMATTERS: Record<Locale, ReturnType<typeof createFormatters>> = {
  zh: createFormatters('zh'),
  en: createFormatters('en'),
};

function getFormatters(locale: Locale) {
  return FORMATTERS[locale];
}

export function formatValue(
  value: number | string | boolean | null | undefined,
  opts?: { unit?: string | null; currency?: string | null; scale?: number; compact?: boolean; signed?: boolean; locale?: Locale },
): string {
  const locale = opts?.locale ?? getLocale();
  const { numFmt2, numFmtFixed2, numFmt1, intFmt } = getFormatters(locale);

  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? trLocale('是', 'Yes', locale) : trLocale('否', 'No', locale);
  if (typeof value === 'string') {
    const parsed = Number(value);
    if (Number.isNaN(parsed)) return value;
    value = parsed;
  }
  const unit = opts?.unit ?? null;
  const currency = opts?.currency ?? null;
  const scale = opts?.scale ?? 1;
  const sign = value < 0 ? '-' : opts?.signed && value > 0 ? '+' : '';
  const absVal = Math.abs(value);

  if (unit === '%' || unit === 'percent') {
    return `${sign}${numFmt1.format(absVal)}%`;
  }
  if (unit === 'ratio' || unit === 'fraction') {
    return `${sign}${numFmt1.format(absVal * 100)}%`;
  }
  if (unit === 'bps') {
    return `${sign}${intFmt.format(absVal)} bps`;
  }
  if (unit === 'multiple' || unit === 'x') {
    return `${sign}${numFmt2.format(absVal)}x`;
  }

  const ccyPrefix =
    currency === 'USD' || unit?.startsWith('USD/')
      ? '$'
      : currency === 'HKD' || unit?.startsWith('HKD/')
        ? 'HK$'
        : currency === 'CNY' || unit?.startsWith('CNY/')
          ? '¥'
          : '';

  if (unit && /\/share$/i.test(unit)) {
    return `${sign}${ccyPrefix}${numFmtFixed2.format(absVal)}`;
  }

  if (scale === 1_000_000_000) {
    return `${sign}${ccyPrefix}${numFmt2.format(absVal)}B`;
  }
  if (scale === 100_000_000) {
    return locale === 'en'
      ? `${sign}${ccyPrefix}${numFmt2.format(absVal / 10)}B`
      : `${sign}${ccyPrefix}${numFmt2.format(absVal)}亿`;
  }
  if (scale === 1_000_000) {
    return `${sign}${ccyPrefix}${numFmt2.format(absVal)}M`;
  }

  if (opts?.compact && (currency || unit === 'CNY' || unit === 'USD' || unit === 'HKD' || unit === 'currency')) {
    if (locale === 'zh' && (currency === 'CNY' || currency === 'HKD' || unit === 'CNY' || unit === 'HKD')) {
      if (absVal >= 1e8) return `${sign}${ccyPrefix}${numFmt2.format(absVal / 1e8)}亿`;
      if (absVal >= 1e4) return `${sign}${ccyPrefix}${numFmt1.format(absVal / 1e4)}万`;
    } else if (absVal >= 1e9) {
      return `${sign}${ccyPrefix}${numFmt2.format(absVal / 1e9)}B`;
    } else if (absVal >= 1e6) {
      return `${sign}${ccyPrefix}${numFmt2.format(absVal / 1e6)}M`;
    }
  }

  if (absVal >= 1000 && Number.isInteger(value)) {
    return `${sign}${ccyPrefix}${intFmt.format(absVal)}`;
  }
  return `${sign}${ccyPrefix}${numFmt2.format(absVal)}`;
}

export function scaleSuffix(scale?: number, currency?: string | null, unit?: string | null, locale?: Locale): string {
  const loc = locale ?? getLocale();
  if (unit === '%' || unit === 'percent') return '%';
  if (unit === 'multiple') return 'x';
  const ccy = currency || (unit && ['CNY', 'USD', 'HKD'].includes(unit) ? unit : '');
  if (scale === 1_000_000_000) return `${ccy ? ccy + ' · ' : ''}${loc === 'en' ? 'B' : '十亿'}`;
  if (scale === 100_000_000) return `${ccy ? ccy + ' · ' : ''}${loc === 'en' ? '100M' : '亿'}`;
  if (scale === 1_000_000) return `${ccy ? ccy + ' · ' : ''}${loc === 'en' ? 'M' : '百万'}`;
  if (scale === 10_000) return `${ccy ? ccy + ' · ' : ''}${loc === 'en' ? '10K' : '万'}`;
  return [ccy, unit && unit !== ccy && unit !== 'currency' ? unit : ''].filter(Boolean).join(' · ');
}

export function stanceBadgeMeta(kind?: string, locale?: Locale): { label: string; dotColor: string } {
  const loc = locale ?? getLocale();
  switch (kind) {
    case 'fact_bound':
      return { label: trLocale('披露数据', 'Reported', loc), dotColor: 'var(--positive)' };
    case 'judgment':
      return { label: trLocale('核心判断', 'Key Call', loc), dotColor: 'var(--accent)' };
    case 'working_assumption':
    default:
      return { label: trLocale('基准假设', 'Assumption', loc), dotColor: 'var(--assumption)' };
  }
}

export function measureBadgeLabel(kind?: string, locale?: Locale): string {
  const loc = locale ?? getLocale();
  const map: Record<string, [string, string]> = {
    Q_flow: ['单季', 'Quarterly'],
    YTD_flow: ['累计', 'YTD'],
    H1_flow: ['半年度', 'H1'],
    H2_flow: ['下半年', 'H2'],
    FY_flow: ['全年', 'Full Year'],
    TTM: ['TTM', 'TTM'],
    run_rate: ['年化 ARR', 'Run-Rate ARR'],
    point_balance: ['期末余额', 'Period-End'],
    commitment: ['合同承诺', 'Commitment'],
    per_share: ['每股', 'Per Share'],
    ratio: ['比率', 'Ratio'],
    point_price: ['收盘价', 'Close'],
  };
  if (!kind) return '';
  const hit = map[kind];
  return hit ? trLocale(hit[0], hit[1], loc) : kind;
}

export const CITATION_SPLIT_RE = /(\[@source:[^\s#\]]+#[^\s\]]+\])/g;
export const CITATION_MATCH_RE = /^\[@source:([^\s#\]]+)#([^\s\]]+)\]$/;

export function escapeApproxTildes(md: string): string {
  return md.replace(/~(?=[$¥€£+\-\d])/g, '\\~');
}

export function resolveProjectStance(
  stance: ProjectMeta['stance'],
  fallbackSummary?: string,
): {
  direction: string;
  conviction: string;
  thesis: string;
  falsifier: string;
  updatedAt: string;
} {
  const obj = typeof stance === 'object' && stance !== null ? stance : null;
  const direction = String(
    obj?.direction || (typeof obj?.status === 'string' ? obj.status : '') || '',
  );
  const thesis = String(
    obj?.thesis ||
      (typeof obj?.summary === 'string' ? obj.summary : '') ||
      (typeof stance === 'string' ? stance : '') ||
      fallbackSummary ||
      '',
  );
  return {
    direction,
    conviction: String(obj?.conviction || ''),
    thesis,
    falsifier: String(obj?.falsifier || ''),
    updatedAt: String(obj?.updated_at || ''),
  };
}
