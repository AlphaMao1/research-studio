import { useEffect, useState } from 'react';
import {
  RiChatQuoteLine,
  RiCloseLine,
  RiCrosshair2Line,
  RiDeleteBinLine,
  RiFileCopyLine,
  RiShareForwardLine,
  RiTerminalBoxLine,
} from '@remixicon/react';
import { cx } from '@/utils/cx';
import { studioApi } from '../api/client';
import type { AcpStatusResult, FocusState, PinnedRef } from '../api/types';
import { Button, useStudioToast } from '../components/ui';
import { useI18n } from '../lib/i18n';
import { friendlyErrorMessage, normalizePinnedRef } from '../lib/rsLinks';

interface FocusBarProps {
  projectSlug: string;
  projectTitle: string;
  focus: FocusState | null;
  acpStatus?: AcpStatusResult | null;
  acpOpen?: boolean;
  onOpenAcp?: (draftPrompt?: string) => void;
  onFocusUpdated: (next: FocusState) => void;
  onNavigateRsUri: (uri: string) => void;
  onOpenAnnotations: () => void;
}

export function FocusBar({
  projectSlug,
  projectTitle,
  focus,
  acpStatus,
  acpOpen,
  onOpenAcp,
  onFocusUpdated,
  onNavigateRsUri,
  onOpenAnnotations,
}: FocusBarProps) {
  const { notify } = useStudioToast();
  const { locale, tr } = useI18n();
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
      notify(tr('已清空当前焦点', 'Cleared live focus'));
    } catch (err) {
      notify(friendlyErrorMessage(err), 'error');
    }
  };

  const handleCopyLocalCue = async () => {
    if (noteDraft.trim() !== (focus?.user_note ?? '').trim()) {
      await handleSaveNote();
    }
    const mcpEndpoint =
      typeof window !== 'undefined' && /^(127\.0\.0\.1|localhost)$/.test(window.location.hostname)
        ? `${window.location.origin}/mcp`
        : 'http://127.0.0.1:8765/mcp';
    const text =
      locale === 'en'
        ? (() => {
            const refSummary =
              pinnedRefs.length > 0
                ? ` (pinned: ${pinnedRefs.map((r) => r.label).join(', ')})`
                : activeAnnCount > 0
                  ? ` (${activeAnnCount} active margin notes)`
                  : '';
            return `Read my live focus for Research Studio project "${projectTitle}" (${projectSlug})${refSummary} via MCP (${mcpEndpoint} -> studio_get_focus) or CLI (studio focus get ${projectSlug}). Advance the investigation grounded in my beliefs and margin notes, and submit your findings as an isolated proposal round for my review.`;
          })()
        : (() => {
            const refSummary =
              pinnedRefs.length > 0
                ? `（已圈选 ${pinnedRefs.map((r) => r.label).join('、')}）`
                : activeAnnCount > 0
                  ? `（含 ${activeAnnCount} 条活跃页边批注）`
                  : '';
            return `请通过 Research Studio 读取项目「${projectTitle}」（${projectSlug}）的当前实时焦点${refSummary}（MCP: ${mcpEndpoint} 调 studio_get_focus，或 CLI: studio focus get ${projectSlug}），基于我的当前判断与页边批注推进探索，并将结果作为提案提交到隔离回合待我审阅。`;
          })();
    try {
      await navigator.clipboard.writeText(text);
      notify(tr('已复制协同口令，可直接发给外部助手', 'Copied agent handoff cue to clipboard'));
    } catch {
      notify(tr('剪贴板写入失败，请手动允许浏览器剪贴板权限', 'Clipboard write failed — please allow browser clipboard access'), 'error');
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
      notify(tr('已复制完整自包含交接包，适合直接发往云端深度研究', 'Copied self-contained handoff bundle for cloud research'));
    } catch (err) {
      notify(friendlyErrorMessage(err), 'error');
    } finally {
      setPackingCloud(false);
    }
  };

  const hasContent = pinnedRefs.length > 0 || Boolean((focus?.user_note ?? '').trim());
  const showNoteRow = noteExpanded || Boolean(noteDraft.trim()) || pinnedRefs.length > 0 || activeAnnCount > 0;

  return (
    <div className="shrink-0 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)]/92 px-6 py-2.5 backdrop-blur-md">
      <div>
        {/* Row 1: Single-row compact refs + handoff buttons */}
        <div className="flex items-center gap-2.5">
          <div className="flex shrink-0 items-center gap-1.5 text-caption-1-semibold text-text-secondary">
            <span className="flex size-5 items-center justify-center rounded-md bg-accent-100/80 text-accent-600 dark:bg-accent-950 dark:text-accent-400">
              <RiCrosshair2Line className="size-3.5" />
            </span>
            <span className="whitespace-nowrap">{tr('当前焦点', 'Live Focus')}</span>
          </div>

          <div className="studio-scroll-fade-x no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 py-0.5">
            {pinnedRefs.map((ref, idx) => (
              <span
                key={ref.uri}
                className="inline-flex max-w-[220px] shrink-0 items-center gap-1 rounded-lg border border-[var(--border-card)] bg-[var(--bg-well)] py-0.5 ps-2 pe-1 text-caption-2-medium text-text-primary"
              >
                <button
                  type="button"
                  onClick={() => onNavigateRsUri(ref.uri)}
                  className="truncate cursor-pointer hover:text-accent-600 dark:hover:text-accent-400"
                  title={ref.label}
                >
                  <span className="me-1 font-mono text-[10px] font-semibold text-accent-600 dark:text-accent-400">
                    {idx + 1}
                  </span>
                  {ref.label}
                </button>
                <button
                  type="button"
                  aria-label={tr(`移除焦点 ${ref.label}`, `Unpin ${ref.label}`)}
                  onClick={() => handleRemoveRef(ref.uri)}
                  className="cursor-pointer rounded-md p-0.5 text-text-tertiary transition-colors hover:bg-[var(--bg-surface)] hover:text-text-primary"
                >
                  <RiCloseLine className="size-3" />
                </button>
              </span>
            ))}

            {activeAnnCount > 0 && (
              <button
                type="button"
                onClick={onOpenAnnotations}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-accent-200/70 bg-accent-50 px-2.5 py-0.5 text-caption-2-semibold text-accent-700 transition-colors hover:bg-accent-100 dark:hover:bg-accent-900/60 dark:border-accent-800/60 dark:bg-accent-950/70 dark:text-accent-300"
              >
                <RiChatQuoteLine className="size-3" />
                <span>{tr(`活跃批注 ${activeAnnCount}`, `Active notes ${activeAnnCount}`)}</span>
              </button>
            )}

            {pinnedRefs.length === 0 && activeAnnCount === 0 && (
              <button
                type="button"
                onClick={() => setNoteExpanded(true)}
                className="truncate cursor-pointer text-left text-caption-1-regular text-text-tertiary hover:text-text-secondary"
              >
                {tr(
                  '在任意判断、文稿或假设上点击「加入焦点」或留批注，或点此直接写一句关注重点…',
                  'Pin any belief, memo, or assumption to Focus, add a margin note, or click here to write a cue…',
                )}
              </button>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {hasContent && (
              <button
                type="button"
                onClick={handleClearFocus}
                title={tr('清空已圈选焦点', 'Clear pinned focus')}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-caption-2-medium text-text-tertiary transition-colors hover:bg-[var(--bg-well)] hover:text-text-primary"
              >
                <RiDeleteBinLine className="size-3.5" />
                <span>{tr('清空', 'Clear')}</span>
              </button>
            )}
            <Button
              variant="secondary"
              size="sm"
              loading={packingCloud}
              icon={<RiShareForwardLine className="size-3.5" />}
              onPress={handleCopyCloudPack}
            >
              {tr('云端交接包', 'Handoff Pack')}
            </Button>
            <Button
              variant={acpStatus?.available ? 'secondary' : 'primary'}
              size="sm"
              icon={<RiFileCopyLine className="size-3.5" />}
              onPress={handleCopyLocalCue}
            >
              {tr('复制协同口令', 'Copy Agent Cue')}
            </Button>
            {onOpenAcp && (
              <Button
                variant={acpStatus?.available ? 'primary' : acpOpen ? 'tertiary' : 'secondary'}
                size="sm"
                icon={<RiTerminalBoxLine className="size-3.5" />}
                onPress={async () => {
                  if (noteDraft.trim() !== (focus?.user_note ?? '').trim()) {
                    await handleSaveNote();
                  }
                  onOpenAcp(noteDraft.trim() || undefined);
                }}
              >
                {acpStatus?.available
                  ? tr(
                      acpStatus.default_agent === 'kiro' ? 'Kiro ACP 协同' : 'ACP 协同',
                      acpStatus.default_agent === 'kiro' ? 'Kiro ACP' : 'Live ACP',
                    )
                  : tr('ACP (本地)', 'ACP (Local)')}
              </Button>
            )}
          </div>
        </div>

        {/* Row 2: Shown on demand when focus has refs/annotations/note */}
        {showNoteRow && (
          <div className="mt-1.5 border-t border-[var(--border-hairline)] pt-1.5">
            <input
              type="text"
              aria-label={tr('本轮焦点补充说明', 'Focus note for external agent')}
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              onBlur={() => {
                handleSaveNote();
                if (!noteDraft.trim()) setNoteExpanded(false);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                  e.currentTarget.blur();
                }
              }}
              placeholder={tr(
                '补充一句给外部助手的本轮关注重点（回车保存）…',
                'Add a one-line research directive for your external agent (Enter to save)…',
              )}
              className={cx(
                'w-full rounded-md bg-transparent px-1 py-0.5 text-caption-1-regular text-text-primary placeholder:text-text-tertiary focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring/25',
                savingNote && 'opacity-60',
              )}
            />
          </div>
        )}
      </div>
    </div>
  );
}
