const numFmt2 = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2, minimumFractionDigits: 0 });
const numFmt1 = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
const intFmt = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 });

export function formatValue(
  value: number | string | boolean | null | undefined,
  opts?: { unit?: string | null; currency?: string | null; scale?: number; compact?: boolean; signed?: boolean },
): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (typeof value === 'string') {
    const parsed = Number(value);
    if (Number.isNaN(parsed)) return value;
    value = parsed;
  }
  const unit = opts?.unit ?? null;
  const currency = opts?.currency ?? null;
  const scale = opts?.scale ?? 1;
  const signPrefix = opts?.signed && value > 0 ? '+' : '';

  if (unit === '%' || unit === 'percent') {
    return `${signPrefix}${numFmt1.format(value)}%`;
  }
  if (unit === 'ratio' || unit === 'fraction') {
    return `${signPrefix}${numFmt1.format(value * 100)}%`;
  }
  if (unit === 'bps') {
    return `${signPrefix}${intFmt.format(value)} bps`;
  }
  if (unit === 'multiple' || unit === 'x') {
    return `${signPrefix}${numFmt2.format(value)}x`;
  }

  const ccyPrefix =
    currency === 'USD' ? '$' : currency === 'HKD' ? 'HK$' : currency === 'CNY' ? '¥' : '';

  // Values already scaled in model/table display units (e.g., scale=1e8 means value is already in 亿)
  if (scale === 1_000_000_000) {
    return `${signPrefix}${ccyPrefix}${numFmt2.format(value)}B`;
  }
  if (scale === 100_000_000) {
    return `${signPrefix}${ccyPrefix}${numFmt2.format(value)}亿`;
  }
  if (scale === 1_000_000) {
    return `${signPrefix}${ccyPrefix}${numFmt2.format(value)}M`;
  }

  // Raw base currency values from Stage 1 cache
  if (opts?.compact && (currency || unit === 'CNY' || unit === 'USD' || unit === 'HKD' || unit === 'currency')) {
    const abs = Math.abs(value);
    if (currency === 'CNY' || currency === 'HKD' || unit === 'CNY' || unit === 'HKD') {
      if (abs >= 1e8) return `${signPrefix}${ccyPrefix}${numFmt2.format(value / 1e8)}亿`;
      if (abs >= 1e4) return `${signPrefix}${ccyPrefix}${numFmt1.format(value / 1e4)}万`;
    } else if (abs >= 1e9) {
      return `${signPrefix}${ccyPrefix}${numFmt2.format(value / 1e9)}B`;
    } else if (abs >= 1e6) {
      return `${signPrefix}${ccyPrefix}${numFmt2.format(value / 1e6)}M`;
    }
  }

  if (Math.abs(value) >= 1000 && Number.isInteger(value)) {
    return `${signPrefix}${ccyPrefix}${intFmt.format(value)}`;
  }
  return `${signPrefix}${ccyPrefix}${numFmt2.format(value)}`;
}

export function scaleSuffix(scale?: number, currency?: string | null, unit?: string | null): string {
  if (unit === '%' || unit === 'percent') return '%';
  if (unit === 'multiple') return 'x';
  const ccy = currency || (unit && ['CNY', 'USD', 'HKD'].includes(unit) ? unit : '');
  if (scale === 100_000_000) return `${ccy ? ccy + ' · ' : ''}亿`;
  if (scale === 1_000_000) return `${ccy ? ccy + ' · ' : ''}百万`;
  if (scale === 10_000) return `${ccy ? ccy + ' · ' : ''}万`;
  return [ccy, unit && unit !== ccy && unit !== 'currency' ? unit : ''].filter(Boolean).join(' · ');
}

export function stanceBadgeMeta(kind?: string): { label: string; dotColor: string } {
  switch (kind) {
    case 'fact_bound':
      return { label: '披露数据', dotColor: 'var(--positive)' };
    case 'judgment':
      return { label: '核心判断', dotColor: 'var(--accent)' };
    case 'working_assumption':
    default:
      return { label: '基准假设', dotColor: 'var(--assumption)' };
  }
}

export function measureBadgeLabel(kind?: string): string {
  const map: Record<string, string> = {
    Q_flow: '单季',
    YTD_flow: '累计',
    H1_flow: '半年度',
    H2_flow: '下半年',
    FY_flow: '全年',
    TTM: 'TTM',
    run_rate: '年化 ARR',
    point_balance: '期末余额',
    commitment: '合同承诺',
    per_share: '每股',
    ratio: '比率',
    point_price: '收盘价',
  };
  return kind ? map[kind] || kind : '';
}
