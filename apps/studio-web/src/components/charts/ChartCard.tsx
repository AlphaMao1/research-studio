import { useRef, useState, type ReactNode } from 'react';
import { toPng } from 'html-to-image';
import { RiCheckLine, RiDownload2Line } from '@remixicon/react';
import { Button } from '../ui/Button';
import { useStudioToast } from '../ui/ToastProvider';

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

  const handleExport = async () => {
    if (!cardRef.current || exporting) return;
    setExporting(true);
    try {
      const isDark = document.documentElement.classList.contains('dark');
      const dataUrl = await toPng(cardRef.current, {
        pixelRatio: 3,
        backgroundColor: isDark ? '#121212' : '#ffffff',
        filter: (node) => !(node instanceof HTMLElement && node.dataset.exportIgnore === 'true'),
      });
      const link = document.createElement('a');
      const slug = (exportSlug || title).replace(/[^\w\u4e00-\u9fa5-]+/g, '-').slice(0, 48);
      link.download = `${slug}.png`;
      link.href = dataUrl;
      link.click();
      setExported(true);
      notify(`已保存高清图片 ${slug}.png`);
      window.setTimeout(() => setExported(false), 1800);
    } finally {
      setExporting(false);
    }
  };

  return (
    <figure
      ref={cardRef}
      className="m-0 rounded-3xl bg-background-secondary-default p-2"
    >
      {/* Top Header Strip — single clean row alignment */}
      <div className="flex items-start justify-between gap-3 px-3.5 pt-2.5 pb-3">
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-headline-semibold text-text-primary">
              {title}
            </h3>
            {unitLabel && (
              <span className="whitespace-nowrap rounded-full bg-background-inner-default px-2 py-0.5 text-caption-2-medium text-text-secondary shadow-2xs">
                {unitLabel}
              </span>
            )}
            {badge && (
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-accent-100 px-2.5 py-0.5 text-caption-2-semibold text-accent-700 dark:bg-accent-950 dark:text-accent-300">
                <span className="size-1.5 rounded-full bg-accent-500" />
                {badge.label}
              </span>
            )}
          </div>
          {subtitle && <p className="text-body-2-regular text-text-secondary">{subtitle}</p>}
          {takeaway && (
            <p className="pt-0.5 text-body-2-medium text-text-primary">
              {takeaway}
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2 pt-0.5" data-export-ignore="true">
          {hasForecastSplit && (
            <div className="hidden items-center gap-2.5 whitespace-nowrap rounded-full bg-background-inner-default px-2.5 py-1 text-caption-2-medium text-text-secondary shadow-2xs sm:inline-flex">
              <span className="inline-flex items-center gap-1">
                <span className="inline-block size-2 rounded-[3px] bg-blue-500" />
                实际
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block size-2 rounded-[3px] border-t-2 border-blue-500 bg-blue-500/20" />
                预测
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
                <RiCheckLine className="size-3.5 text-emerald-500" />
              ) : (
                <RiDownload2Line className="size-3.5" />
              )
            }
          >
            {exported ? '已下载' : '导出图片'}
          </Button>
        </div>
      </div>

      {/* Inner Crisp White Plot Canvas */}
      <div className="rounded-2xl bg-background-inner-default p-5 shadow-card">
        {children}

        {sourceNote && (
          <div className="mt-4 flex items-center justify-between border-t border-separator-border pt-2.5 text-caption-2-regular text-text-tertiary">
            <span>{sourceNote}</span>
          </div>
        )}
      </div>
    </figure>
  );
}
