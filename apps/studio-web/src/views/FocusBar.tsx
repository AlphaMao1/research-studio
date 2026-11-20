import { useEffect, useState } from 'react';
import {
  RiChatQuoteLine,
  RiCloseLine,
  RiCrosshair2Line,
  RiDeleteBinLine,
  RiFileCopyLine,
  RiShareForwardLine,
} from '@remixicon/react';
import { cx } from '@/utils/cx';
import { studioApi } from '../api/client';
import type { FocusState, PinnedRef } from '../api/types';
import { Button, useStudioToast } from '../components/ui';
import { friendlyErrorMessage, normalizePinnedRef } from '../lib/rsLinks';

interface FocusBarProps {
  projectSlug: string;
  projectTitle: string;
  focus: FocusState | null;
  onFocusUpdated: (next: FocusState) => void;
  onNavigateRsUri: (uri: string) => void;
  onOpenAnnotations: () => void;
}

export function FocusBar({
  projectSlug,
  projectTitle,
  focus,
  onFocusUpdated,
  onNavigateRsUri,
  onOpenAnnotations,
}: FocusBarProps) {
  const { notify } = useStudioToast();
  const [noteDraft, setNoteDraft] = useState('');
  const [noteExpanded, setNoteExpanded] = useState(false);
  const [savingNote, setSavingNote] = useState(false);
  const [packingCloud, setPackingCloud] = useState(false);

  const pinnedRefs: PinnedRef[] = (focus?.pinned_refs ?? []).map(normalizePinnedRef);
  const activeAnnCount = focus?.active_annotations?.length ?? 0;

  useEffect(() => {
    setNoteDraft(focus?.user_note ?? '');
  }, [focus?.user_note, projectSlug]);

  const handleRemoveRef = async (uri: string) => {
    try {
      const nextRefs = pinnedRefs.filter((r) => r.uri !== uri);
      const updated = await studioApi.setFocus(projectSlug, { pinned_refs: nextRefs });
      onFocusUpdated(updated);
    } catch (err) {
      notify(friendlyErrorMessage(err), 'error');
    }
  };

  const handleSaveNote = async () => {
    const trimmed = noteDraft.trim();
    if (trimmed === (focus?.user_note ?? '').trim()) return;
    setSavingNote(true);
    try {
      const updated = await studioApi.setFocus(projectSlug, { user_note: trimmed });
      onFocusUpdated(updated);
    } catch (err) {
      notify(friendlyErrorMessage(err), 'error');
    } finally {
      setSavingNote(false);
    }
  };

  const handleClearFocus = async () => {
    try {
      const updated = await studioApi.clearFocus(projectSlug);
      onFocusUpdated(updated);
      notify('已清空当前焦点');
    } catch (err) {
      notify(friendlyErrorMessage(err), 'error');
    }
  };

  const handleCopyLocalCue = async () => {
    if (noteDraft.trim() !== (focus?.user_note ?? '').trim()) {
      await handleSaveNote();
    }
    const refSummary =
      pinnedRefs.length > 0
        ? `（已圈选 ${pinnedRefs.map((r) => r.label).join('、')}）`
        : activeAnnCount > 0
          ? `（含 ${activeAnnCount} 条活跃页边批注）`
          : '';
    const text = `请通过 Research Studio 读取项目「${projectTitle}」（${projectSlug}）的当前实时焦点${refSummary}（MCP: http://127.0.0.1:8765/mcp 调 studio_get_focus，或 CLI: studio focus get ${projectSlug}），基于我的当前判断与页边批注推进探索，并将结果作为提案提交到隔离回合待我审阅。`;
    try {
      await navigator.clipboard.writeText(text);
      notify('已复制协同口令，可直接发给外部助手');
    } catch {
      notify('剪贴板写入失败，请手动允许浏览器剪贴板权限', 'error');
    }
  };

  const handleCopyCloudPack = async () => {
    if (noteDraft.trim() !== (focus?.user_note ?? '').trim()) {
      await handleSaveNote();
    }
    setPackingCloud(true);
    try {
      const markdown = await studioApi.getHandoffPack(projectSlug);
      await navigator.clipboard.writeText(markdown);
      notify('已复制完整自包含交接包，适合直接发往云端深度研究');
    } catch (err) {
      notify(friendlyErrorMessage(err), 'error');
    } finally {
      setPackingCloud(false);
    }
  };

  const hasContent = pinnedRefs.length > 0 || Boolean((focus?.user_note ?? '').trim());
  const showNoteRow = noteExpanded || Boolean(noteDraft.trim()) || pinnedRefs.length > 0 || activeAnnCount > 0;

  return (
    <div className="shrink-0 px-7 pt-1 pb-3">
      <div className="rounded-2xl bg-background-secondary-default px-3 py-2">
        {/* Row 1: Single-row compact refs + handoff buttons (never wraps awkwardly) */}
        <div className="flex items-center gap-2">
          <div className="flex shrink-0 items-center gap-1.5 text-caption-1-semibold text-text-secondary">
            <RiCrosshair2Line className="size-3.5 text-accent-600 dark:text-accent-400" />
            <span className="whitespace-nowrap">当前焦点</span>
          </div>

          <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-0.5">
            {pinnedRefs.map((ref, idx) => (
              <span
                key={ref.uri}
                className="inline-flex max-w-[210px] shrink-0 items-center gap-1 rounded-full bg-background-inner-default py-0.5 ps-2.5 pe-1 text-caption-2-medium text-text-primary shadow-card"
              >
                <button
                  type="button"
                  onClick={() => onNavigateRsUri(ref.uri)}
                  className="truncate cursor-pointer hover:text-accent-600 dark:hover:text-accent-400"
                  title={ref.label}
                >
                  <span className="me-1 font-mono text-[10px] text-accent-600 dark:text-accent-400">
                    {idx + 1}
                  </span>
                  {ref.label}
                </button>
                <button
                  type="button"
                  aria-label={`移除焦点 ${ref.label}`}
                  onClick={() => handleRemoveRef(ref.uri)}
                  className="cursor-pointer rounded-full p-0.5 text-text-tertiary transition-colors hover:bg-background-secondary-default hover:text-text-primary"
                >
                  <RiCloseLine className="size-3" />
                </button>
              </span>
            ))}

            {activeAnnCount > 0 && (
              <button
                type="button"
                onClick={onOpenAnnotations}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full bg-accent-100/80 px-2.5 py-0.5 text-caption-2-semibold text-accent-700 transition-colors hover:bg-accent-100 dark:bg-accent-950/70 dark:text-accent-300"
              >
                <RiChatQuoteLine className="size-3" />
                <span>活跃批注 {activeAnnCount}</span>
              </button>
            )}

            {pinnedRefs.length === 0 && activeAnnCount === 0 && (
              <button
                type="button"
                onClick={() => setNoteExpanded(true)}
                className="truncate cursor-pointer text-left text-caption-1-regular text-text-tertiary hover:text-text-secondary"
              >
                在任意判断、文稿或假设上点击「加入焦点」或留批注，或点此直接写一句关注重点…
              </button>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {hasContent && (
              <button
                type="button"
                onClick={handleClearFocus}
                title="清空已圈选焦点"
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-caption-2-medium text-text-tertiary transition-colors hover:bg-background-inner-default hover:text-text-primary"
              >
                <RiDeleteBinLine className="size-3.5" />
                <span>清空</span>
              </button>
            )}
            <Button
              variant="secondary"
              size="sm"
              loading={packingCloud}
              icon={<RiShareForwardLine className="size-3.5" />}
              onPress={handleCopyCloudPack}
            >
              云端交接包
            </Button>
            <Button
              variant="primary"
              size="sm"
              icon={<RiFileCopyLine className="size-3.5" />}
              onPress={handleCopyLocalCue}
            >
              复制协同口令
            </Button>
          </div>
        </div>

        {/* Row 2: Shown on demand when focus has refs/annotations/note — keeps empty bar razor-thin */}
        {showNoteRow && (
          <div className="mt-1.5 border-t border-separator-border/50 pt-1.5">
            <input
              type="text"
              aria-label="本轮焦点补充说明"
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              onBlur={() => {
                handleSaveNote();
                if (!noteDraft.trim()) setNoteExpanded(false);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.currentTarget.blur();
                }
              }}
              placeholder="补充一句给外部助手的本轮关注重点（回车保存）…"
              className={cx(
                'w-full bg-transparent px-1 py-0.5 text-caption-1-regular text-text-primary placeholder:text-text-tertiary focus:outline-none',
                savingNote && 'opacity-60',
              )}
            />
          </div>
        )}
      </div>
    </div>
  );
}
