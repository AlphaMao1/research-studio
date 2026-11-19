import { AnimatePresence, motion } from 'motion/react';
import { RiCloseLine, RiDoubleQuotesL, RiExternalLinkLine, RiFileTextLine } from '@remixicon/react';
import { cx } from '@/utils/cx';
import { studioApi } from '../api/client';
import type { SourceAnchor, SourceContent } from '../api/types';

interface SourceInspectorDrawerProps {
  projectSlug: string;
  source: SourceContent | null;
  activeAnchor?: SourceAnchor | null;
  onClose: () => void;
}

export function SourceInspectorDrawer({
  projectSlug,
  source,
  activeAnchor,
  onClose,
}: SourceInspectorDrawerProps) {
  return (
    <AnimatePresence>
      {source && (
        <motion.aside
          key="source-drawer"
          aria-label="参考资料详情"
          initial={{ opacity: 0, x: 24 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: 20 }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          className="h-full w-[420px] shrink-0 p-3 ps-0"
        >
          <SourceDrawerBody
            projectSlug={projectSlug}
            source={source}
            activeAnchor={activeAnchor}
            onClose={onClose}
          />
        </motion.aside>
      )}
    </AnimatePresence>
  );
}

function SourceDrawerBody({
  projectSlug,
  source,
  activeAnchor,
  onClose,
}: {
  projectSlug: string;
  source: SourceContent;
  activeAnchor?: SourceAnchor | null;
  onClose: () => void;
}) {
  const pdfPage =
    typeof activeAnchor?.pdf_page === 'number'
      ? activeAnchor.pdf_page
      : activeAnchor?.pdf_page?.pdf ?? activeAnchor?.pdf_page?.printed;

  const hasCachedFile = Boolean(source.library_sha256 || source.library_path);
  const fileUrl = hasCachedFile ? studioApi.sourceFileUrl(projectSlug, source.source_id, pdfPage) : null;

  return (
    <div className="flex h-full flex-col rounded-3xl bg-background-secondary-default p-3">
      <div className="flex items-start justify-between gap-3 px-2 pt-1 pb-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-caption-1-semibold text-accent-600 dark:text-accent-400">
            <RiFileTextLine className="size-3.5" />
            <span>参考原文</span>
          </div>
          <h3 className="mt-1 truncate text-body-semibold text-text-primary" title={source.title}>
            {source.title}
          </h3>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-caption-1-regular text-text-tertiary">
            {source.published_at && <span className="tabular-nums">{source.published_at}</span>}
            {source.url && (
              <a
                href={source.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-accent-600 hover:underline dark:text-accent-400"
              >
                <span>打开原文链接</span>
                <RiExternalLinkLine className="size-3" />
              </a>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭参考侧栏"
          className="cursor-pointer rounded-xl p-1.5 text-foreground-icon-secondary transition-colors hover:bg-background-inner-default hover:text-foreground-icon-primary"
        >
          <RiCloseLine className="size-4" />
        </button>
      </div>

      <div className="flex-1 space-y-3.5 overflow-y-auto px-1 pb-1">
        {activeAnchor && (
          <div className="rounded-2xl bg-background-inner-default p-4 shadow-card ring-1 ring-accent-500/30">
            <div className="flex items-center justify-between gap-2 text-caption-1-semibold text-accent-600 dark:text-accent-400">
              <span className="inline-flex items-center gap-1.5">
                <RiDoubleQuotesL className="size-3.5" />
                <span>{activeAnchor.label || '引用片段'}</span>
              </span>
              {pdfPage && <span className="tabular-nums">第 {pdfPage} 页</span>}
            </div>
            {activeAnchor.quote && (
              <p className="mt-2 text-body-2-regular leading-relaxed text-text-primary">
                “{activeAnchor.quote}”
              </p>
            )}
            {activeAnchor.note && (
              <p className="mt-1.5 text-caption-1-regular text-text-secondary">{activeAnchor.note}</p>
            )}
          </div>
        )}

        {fileUrl && (
          <div className="rounded-2xl bg-background-inner-default p-3 shadow-card">
            <div className="mb-2 flex items-center justify-between px-1 text-caption-1-medium text-text-secondary">
              <span>PDF 预览</span>
              <a
                href={fileUrl}
                target="_blank"
                rel="noreferrer"
                className="text-accent-600 hover:underline dark:text-accent-400"
              >
                新窗口查看
              </a>
            </div>
            <iframe
              title={source.title}
              src={fileUrl}
              className="h-[340px] w-full rounded-xl border border-separator-border bg-background-full"
            />
          </div>
        )}

        {(source.anchors?.length ?? 0) > 0 && (
          <div className="space-y-2 pt-1">
            <div className="px-1.5 text-caption-1-semibold text-text-secondary">
              全部摘录 ({source.anchors?.length ?? 0})
            </div>
            {(source.anchors ?? []).map((anc) => {
              const isSelected = activeAnchor?.anchor_id === anc.anchor_id;
              const p = typeof anc.pdf_page === 'number' ? anc.pdf_page : anc.pdf_page?.printed ?? anc.pdf_page?.pdf;
              return (
                <div
                  key={anc.anchor_id}
                  className={cx(
                    'rounded-2xl bg-background-inner-default p-3.5 text-body-2-regular shadow-card transition-all',
                    isSelected && 'ring-1 ring-accent-500/40',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-body-2-semibold text-text-primary">
                      {anc.label || '摘录片段'}
                    </span>
                    {p && (
                      <span className="tabular-nums rounded-full bg-background-secondary-default px-2 py-0.5 text-caption-2-medium text-text-tertiary">
                        第 {p} 页
                      </span>
                    )}
                  </div>
                  {anc.quote && (
                    <p className="mt-1.5 text-caption-1-regular leading-relaxed text-text-secondary">
                      “{anc.quote}”
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
