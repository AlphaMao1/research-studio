import type { ProjectMeta } from '../api/types';
import { resolveProjectStance } from './format';

export type TopView = 'project' | 'market-desk' | 'components';
export type ProjectSurface = 'beliefs' | 'threads' | 'research' | 'models' | 'base';

export function readInitialUrlState(): { view: TopView; slug: string; surface: ProjectSurface } {
  const params = new URLSearchParams(window.location.search);
  const viewParam = params.get('view');
  const slug = params.get('project') || '';
  const tab = params.get('surface');
  const surface: ProjectSurface =
    tab === 'beliefs' ||
    tab === 'threads' ||
    tab === 'research' ||
    tab === 'models' ||
    tab === 'base'
      ? tab
      : 'beliefs';
  return {
    view:
      viewParam === 'market-desk'
        ? 'market-desk'
        : viewParam === 'components'
          ? 'components'
          : 'project',
    slug,
    surface,
  };
}

export function formatEntityLabel(entity: string | Record<string, unknown>): string {
  if (typeof entity === 'string') {
    return entity.replace(/^CN\.(SH|SZ|BJ)\./, '$1 ').replace(/^US\./, 'NASDAQ: ');
  }
  const rawTicker = entity.ticker || entity.instrument_id;
  if (rawTicker) {
    const t = String(rawTicker);
    if (t.startsWith('US.')) return `NASDAQ: ${t.slice(3)}`;
    if (/^CN\.(SH|SZ|BJ)\.\d+$/.test(t)) {
      const [, exch, code] = t.split('.');
      return `${code}.${exch}`;
    }
    if (t.startsWith('HK.')) return `${t.slice(3)}.HK`;
    return t;
  }
  const label = entity.label || entity.name || entity.id;
  return label ? String(label) : JSON.stringify(entity);
}

export function extractCompactStance(stance: ProjectMeta['stance']): string | null {
  const raw =
    typeof stance === 'string'
      ? stance
      : resolveProjectStance(stance).direction;
  if (!raw) return null;
  return raw.split(/[·(（]/)[0]?.trim() || null;
}
