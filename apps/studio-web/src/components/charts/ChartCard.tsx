import { useRef, useState, type ReactNode } from 'react';
import { RiCheckLine, RiDownload2Line } from '@remixicon/react';
import { Button } from '../ui/Button';
import { useStudioToast } from '../ui/ToastProvider';
import { useI18n } from '../../lib/i18n';

interface ChartCardProps {
  title: string;
  subtitle?: string;
  takeaway?: string;
  unitLabel?: string;
  hasForecastSplit?: boolean;
  badge?: { label: string; tone?: 'pinned' | 'live' | 'neutral' };
  sourceNote?: string;
  exportSlug?: string;
  headerRight?: ReactNode;
  children: ReactNode;
}

/**
 * BoardUI surface-on-surface chart container:
 * Soft matte outer shell (bg-background-secondary-default rounded-3xl p-2)
 * framing a crisp pure-white plot canvas (bg-background-inner-default rounded-2xl p-5 shadow-card).
 */
export function ChartCard({
  title,
  subtitle,
  takeaway,
  unitLabel,
  hasForecastSplit = false,
  badge,
  sourceNote,
  exportSlug,
  headerRight,
  children,
}: ChartCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [exporting, setExporting] = useState(false);
  const [exported, setExported] = useState(false);
  const { notify } = useStudioToast();
  const { tr } = useI18n();

  const handleExport = async () => {
    if (!cardRef.current || exporting) return;
    setExporting(true);
    try {
      const { toPng } = await import('html-to-image');
      const isDark = document.documentElement.classList.contains('dark');
      const dataUrl = await toPng(cardRef.current, {
        pixelRatio: 3,
        backgroundColor: getComputedStyle(cardRef.current).getPropertyValue('--bg-surface').trim() || (isDark ? '#11161f' : '#fffefc'),
        filter: (node) => !(node instanceof HTMLElement && node.dataset.exportIgnore === 'true'),
      });
      const link = document.createElement('a');
      const slug = (exportSlug || title).replace(/[^\w\u4e00-\u9fa5-]+/g, '-').slice(0, 48);
      link.download = `${slug}.png`;
      link.href = dataUrl;
      link.click();
      setExported(true);
      notify(tr(`已保存高清图片 ${slug}.png`, `Saved high-res PNG ${slug}.png`));
      window.setTimeout(() => setExported(false), 1800);
    } finally {
      setExporting(false);
    }
  };

  return (
    <figure
      ref={cardRef}
      className="studio-card m-0 overflow-hidden"
    >
      {/* Top Header Strip */}
      <div className="flex items-start justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-3.5">
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-headline-semibold text-text-primary">
              {title}
            </h3>
            {unitLabel && (
              <span className="whitespace-nowrap rounded-md border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2 py-0.5 text-caption-2-medium text-text-secondary">
                {unitLabel}
              </span>
            )}
            {badge && (
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-accent-100 px-2.5 py-0.5 text-caption-2-semibold text-accent-700 dark:bg-accent-950 dark:text-accent-300">
                <span className="size-1.5 rounded-full bg-[var(--accent)]" />
                {badge.label}
              </span>
            )}
          </div>
          {subtitle && <p className="text-caption-1-regular text-text-secondary">{subtitle}</p>}
          {takeaway && (
            <p className="pt-0.5 text-body-2-medium text-text-primary">
              {takeaway}
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2 pt-0.5" data-export-ignore="true">
          {hasForecastSplit && (
            <div className="hidden items-center gap-2.5 whitespace-nowrap rounded-full border border-[var(--border-hairline)] bg-[var(--bg-well)] px-2.5 py-1 text-caption-2-medium text-text-secondary sm:inline-flex">
              <span className="inline-flex items-center gap-1">
                <span className="inline-block size-2 rounded-[2px] bg-[var(--chart-series-1)]" />
                {tr('实际', 'Actual')}
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block size-2 rounded-[2px] border-t-2 border-[var(--assumption)] bg-[var(--assumption-soft)]" />
                {tr('预测', 'Forecast')}
              </span>
            </div>
          )}
          {headerRight}
          <Button
            variant="secondary"
            size="xs"
            loading={exporting}
            onPress={handleExport}
            icon={
              exported ? (
                <RiCheckLine className="size-3.5 text-emerald-700 dark:text-emerald-400" />
              ) : (
                <RiDownload2Line className="size-3.5" />
              )
            }
          >
            {exported ? tr('已下载', 'Saved') : tr('导出图片', 'Export PNG')}
          </Button>
        </div>
      </div>

      {/* Crisp Plot Canvas */}
      <div className="studio-chart-isolated p-5">
        {children}

        {sourceNote && (
          <div className="mt-4 flex items-center justify-between border-t border-[var(--border-hairline)] pt-2.5 text-caption-2-regular text-text-tertiary">
            <span>{sourceNote}</span>
          </div>
        )}
      </div>
    </figure>
  );
}
