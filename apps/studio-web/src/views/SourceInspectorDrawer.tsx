import { ExternalLink, FileText, Quote, X } from 'lucide-react';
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
  if (!source) return null;

  const pdfPage =
    typeof activeAnchor?.pdf_page === 'number'
      ? activeAnchor.pdf_page
      : activeAnchor?.pdf_page?.pdf ?? activeAnchor?.pdf_page?.printed;

  const hasCachedFile = Boolean(source.library_sha256 || source.library_path);
  const fileUrl = hasCachedFile ? studioApi.sourceFileUrl(projectSlug, source.source_id, pdfPage) : null;

  return (
    <aside
      aria-label="参考资料详情"
      className="flex h-full w-[416px] shrink-0 flex-col border-l border-[var(--border-hairline)] bg-[var(--bg-surface)]"
    >
      <div className="flex items-start justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--accent)]">
            <FileText className="h-3.5 w-3.5" />
            <span>参考原文</span>
          </div>
          <h3 className="mt-1 truncate text-[14px] font-semibold text-[var(--ink-primary)]" title={source.title}>
            {source.title}
          </h3>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11.5px] text-[var(--ink-tertiary)]">
            {source.published_at && <span className="tabular-nums">{source.published_at}</span>}
            {source.url && (
              <a
                href={source.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline"
              >
                <span>打开原文链接</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭参考侧栏"
          className="cursor-pointer rounded-[6px] p-1 text-[var(--ink-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {activeAnchor && (
          <div className="rounded-[10px] border border-[var(--accent)]/30 bg-[var(--accent-soft)] p-3.5">
            <div className="flex items-center justify-between gap-2 text-[12px] font-semibold text-[var(--accent)]">
              <span className="inline-flex items-center gap-1.5">
                <Quote className="h-3.5 w-3.5" />
                <span>{activeAnchor.label || '引用片段'}</span>
              </span>
              {pdfPage && <span className="tabular-nums">第 {pdfPage} 页</span>}
            </div>
            {activeAnchor.quote && (
              <p className="mt-2 text-[13px] leading-relaxed text-[var(--ink-primary)]">
                “{activeAnchor.quote}”
              </p>
            )}
            {activeAnchor.note && (
              <p className="mt-1.5 text-[11.5px] text-[var(--ink-secondary)]">{activeAnchor.note}</p>
            )}
          </div>
        )}

        {fileUrl && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11.5px] text-[var(--ink-tertiary)]">
              <span>PDF 预览</span>
              <a
                href={fileUrl}
                target="_blank"
                rel="noreferrer"
                className="text-[var(--accent)] hover:underline"
              >
                新窗口查看
              </a>
            </div>
            <iframe
              title={source.title}
              src={fileUrl}
              className="h-[340px] w-full rounded-[9px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
            />
          </div>
        )}

        {(source.anchors?.length ?? 0) > 0 && (
          <div className="space-y-2">
            <div className="text-[12px] font-semibold text-[var(--ink-secondary)]">
              全部摘录 ({source.anchors?.length ?? 0})
            </div>
            {(source.anchors ?? []).map((anc) => {
              const isSelected = activeAnchor?.anchor_id === anc.anchor_id;
              const p = typeof anc.pdf_page === 'number' ? anc.pdf_page : anc.pdf_page?.printed ?? anc.pdf_page?.pdf;
              return (
                <div
                  key={anc.anchor_id}
                  className={`rounded-[9px] border p-3 text-[12.5px] ${
                    isSelected
                      ? 'border-[var(--accent)] bg-[var(--bg-subtle)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[var(--ink-primary)]">
                      {anc.label || '摘录片段'}
                    </span>
                    {p && (
                      <span className="tabular-nums text-[11px] text-[var(--ink-tertiary)]">
                        第 {p} 页
                      </span>
                    )}
                  </div>
                  {anc.quote && (
                    <p className="mt-1.5 text-[12px] leading-relaxed text-[var(--ink-secondary)]">
                      “{anc.quote}”
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
}
