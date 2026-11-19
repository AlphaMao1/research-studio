import { useRef, useState, type ReactNode } from 'react';
import { toPng } from 'html-to-image';
import { Check, Download } from 'lucide-react';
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
      const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg-surface').trim() || '#ffffff';
      const dataUrl = await toPng(cardRef.current, {
        pixelRatio: 3,
        backgroundColor: bg,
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
      className="studio-squircle m-0 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5"
      style={{ boxShadow: 'var(--shadow-card)' }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-[var(--ink-primary)]">
              {title}
            </h3>
            {unitLabel && (
              <span className="text-[12px] font-normal text-[var(--ink-tertiary)]">
                · {unitLabel}
              </span>
            )}
            {badge && (
              <span
                className={`inline-flex items-center gap-1.5 rounded-[5px] px-2 py-0.5 text-[11px] font-medium ${
                  badge.tone === 'pinned'
                    ? 'bg-[var(--assumption-soft)] text-[var(--assumption)]'
                    : badge.tone === 'live'
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)]'
                }`}
              >
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{
                    backgroundColor:
                      badge.tone === 'pinned'
                        ? 'var(--assumption)'
                        : badge.tone === 'live'
                          ? 'var(--accent)'
                          : 'var(--ink-tertiary)',
                  }}
                />
                {badge.label}
              </span>
            )}
          </div>
          {subtitle && <p className="text-[12.5px] text-[var(--ink-secondary)]">{subtitle}</p>}
          {takeaway && (
            <p className="pt-0.5 text-[12.5px] font-medium text-[var(--ink-primary)]">
              {takeaway}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2.5" data-export-ignore="true">
          {hasForecastSplit && (
            <div className="flex items-center gap-3 text-[11.5px] text-[var(--ink-tertiary)]">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-[2px] bg-[var(--chart-series-1)]" />
                实际
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="inline-block h-2.5 w-2.5 rounded-[2px] border border-[var(--chart-series-1)]"
                  style={{
                    backgroundImage:
                      'repeating-linear-gradient(-45deg, transparent, transparent 2px, var(--chart-series-1) 2px, var(--chart-series-1) 3.2px)',
                  }}
                />
                预测
              </span>
            </div>
          )}
          {headerRight}
          <Button
            variant="ghost"
            size="xs"
            loading={exporting}
            onPress={handleExport}
            icon={
              exported ? (
                <Check className="h-3.5 w-3.5 text-[var(--positive)]" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )
            }
          >
            {exported ? '已下载' : '导出图片'}
          </Button>
        </div>
      </div>

      <div className="mt-4">{children}</div>

      {sourceNote && (
        <figcaption className="mt-3 flex items-center justify-between gap-3 border-t border-[var(--border-hairline)] pt-2.5 text-[11px] text-[var(--ink-muted)]">
          <span>{sourceNote}</span>
        </figcaption>
      )}
    </figure>
  );
}
