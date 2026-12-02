import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  RiCheckLine,
  RiCloseLine,
  RiCrosshair2Line,
  RiLoader4Line,
  RiRefreshLine,
  RiSendPlane2Fill,
  RiShieldCheckLine,
  RiStopCircleLine,
  RiTerminalBoxLine,
  RiToolsLine,
} from '@remixicon/react';
import { cx } from '@/utils/cx';
import { studioApi } from '../../api/client';
import type {
  AcpMessage,
  AcpPermissionRequest,
  AcpSessionSnapshot,
  AcpStatusResult,
  AcpToolCall,
  FocusState,
} from '../../api/types';
import { useI18n } from '../../lib/i18n';
import { friendlyErrorMessage } from '../../lib/rsLinks';
import { Button, useStudioToast } from '../ui';

export interface AcpAgentDrawerProps {
  open: boolean;
  projectSlug: string;
  projectTitle: string;
  focus: FocusState | null;
  status: AcpStatusResult | null;
  initialDraft?: string;
  onConsumeInitialDraft?: () => void;
  onClose: () => void;
  onTurnFinished: () => void;
  onOpenThreads: () => void;
}

export function AcpAgentDrawer({
  open,
  projectSlug,
  projectTitle,
  focus,
  status,
  initialDraft,
  onConsumeInitialDraft,
  onClose,
  onTurnFinished,
  onOpenThreads,
}: AcpAgentDrawerProps) {
  const { notify } = useStudioToast();
  const { locale, tr } = useI18n();
  const agentSelectId = useId();

  const [selectedAgentId, setSelectedAgentId] = useState<string>('');
  const [session, setSession] = useState<AcpSessionSnapshot | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [promptInput, setPromptInput] = useState('');
  const [includeFocus, setIncludeFocus] = useState(true);
  const [sending, setSending] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  // Sync default agent & restore existing session for current project
  useEffect(() => {
    if (!status) return;
    if (!selectedAgentId && status.default_agent) {
      setSelectedAgentId(status.default_agent);
    }
    const existing = status.sessions.find((s) => s.pid === projectSlug && s.status !== 'closed');
    if (existing && (!session || session.pid !== projectSlug)) {
      setSession(existing);
    } else if (!existing && session && session.pid !== projectSlug) {
      setSession(null);
    }
  }, [status, projectSlug, selectedAgentId, session]);

  // Seed composer when dispatched from FocusBar note
  useEffect(() => {
    if (open && initialDraft && initialDraft.trim()) {
      setPromptInput(initialDraft.trim());
      onConsumeInitialDraft?.();
    }
  }, [open, initialDraft, onConsumeInitialDraft]);

  // Escape-to-close + focus restoration
  useEffect(() => {
    if (!open) return;
    prevFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('dialog[open]')) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select')) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      prevFocusRef.current?.focus();
    };
  }, [open, onClose]);

  // Stream live ACP session events over SSE
  useEffect(() => {
    if (!open || !session?.session_id) return;
    const sid = session.session_id;
    const es = new EventSource(`/api/v1/acp/sessions/${encodeURIComponent(sid)}/events`);

    const onSnapshot = (e: MessageEvent) => {
      try {
        const snap = JSON.parse(e.data) as AcpSessionSnapshot;
        setSession(snap);
      } catch {}
    };

    const onMessage = (e: MessageEvent) => {
      try {
        const msg = JSON.parse(e.data) as AcpMessage;
        setSession((prev) => {
          if (!prev) return prev;
          if (prev.messages.some((m) => m.id === msg.id)) return prev;
          return { ...prev, messages: [...prev.messages, msg] };
        });
      } catch {}
    };

    const onChunk = (e: MessageEvent) => {
      try {
        const { assistant_id, text } = JSON.parse(e.data) as {
          assistant_id: string;
          text: string;
        };
        setSession((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            messages: prev.messages.map((m) =>
              m.id === assistant_id ? { ...m, text: (m.text || '') + text } : m,
            ),
          };
        });
      } catch {}
    };

    const onThought = (e: MessageEvent) => {
      try {
        const { assistant_id, text } = JSON.parse(e.data) as {
          assistant_id: string;
          text: string;
        };
        setSession((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            messages: prev.messages.map((m) =>
              m.id === assistant_id ? { ...m, thought: (m.thought || '') + text } : m,
            ),
          };
        });
      } catch {}
    };

    const onToolCall = (e: MessageEvent) => {
      try {
        const tc = JSON.parse(e.data) as AcpToolCall;
        setSession((prev) => {
          if (!prev) return prev;
          const exists = prev.tool_calls.some((t) => t.id === tc.id);
          return {
            ...prev,
            tool_calls: exists
              ? prev.tool_calls.map((t) => (t.id === tc.id ? { ...t, ...tc } : t))
              : [...prev.tool_calls, tc],
          };
        });
      } catch {}
    };

    const onPermissionRequest = (e: MessageEvent) => {
      try {
        const perm = JSON.parse(e.data) as AcpPermissionRequest;
        setSession((prev) => {
          if (!prev) return prev;
          if (prev.pending_permissions.some((p) => p.request_id === perm.request_id)) return prev;
          return { ...prev, pending_permissions: [...prev.pending_permissions, perm] };
        });
      } catch {}
    };

    const onPermissionResolved = (e: MessageEvent) => {
      try {
        const { request_id } = JSON.parse(e.data) as { request_id: string };
        setSession((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            pending_permissions: prev.pending_permissions.filter(
              (p) => p.request_id !== request_id,
            ),
          };
        });
      } catch {}
    };

    const onUsage = (e: MessageEvent) => {
      try {
        const { context_usage_pct } = JSON.parse(e.data) as { context_usage_pct: number };
        setSession((prev) => (prev ? { ...prev, context_usage_pct } : prev));
      } catch {}
    };

    const onStatus = (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data) as {
          status: AcpSessionSnapshot['status'];
          error?: string;
        };
        setSession((prev) =>
          prev
            ? { ...prev, status: data.status, error: data.error ?? prev.error }
            : prev,
        );
      } catch {}
    };

    const onTurnDone = (e: MessageEvent) => {
      try {
        const { assistant_id } = JSON.parse(e.data) as { assistant_id: string };
        setSession((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            status: 'idle',
            messages: prev.messages.map((m) =>
              m.id === assistant_id ? { ...m, status: 'done' } : m,
            ),
          };
        });
        onTurnFinished();
      } catch {}
    };

    const onErrorEvent = (e: MessageEvent) => {
      try {
        const { message, assistant_id } = JSON.parse(e.data) as {
          message: string;
          assistant_id?: string;
        };
        setSession((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            error: message,
            messages: assistant_id
              ? prev.messages.map((m) =>
                  m.id === assistant_id ? { ...m, status: 'error', error: message } : m,
                )
              : prev.messages,
          };
        });
      } catch {}
    };

    es.addEventListener('snapshot', onSnapshot);
    es.addEventListener('message', onMessage);
    es.addEventListener('chunk', onChunk);
    es.addEventListener('thought', onThought);
    es.addEventListener('tool_call', onToolCall);
    es.addEventListener('permission_request', onPermissionRequest);
    es.addEventListener('permission_resolved', onPermissionResolved);
    es.addEventListener('usage', onUsage);
    es.addEventListener('status', onStatus);
    es.addEventListener('turn_done', onTurnDone);
    es.addEventListener('error', onErrorEvent);

    return () => {
      es.close();
    };
  }, [open, session?.session_id, onTurnFinished]);

  // Auto-scroll transcript to bottom as chunks arrive
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [session?.messages, session?.tool_calls, session?.pending_permissions]);

  const ensureSession = useCallback(
    async (forceNew = false): Promise<AcpSessionSnapshot | null> => {
      if (!status?.available) return null;
      if (!forceNew && session && session.pid === projectSlug && session.status !== 'closed') {
        return session;
      }
      setConnecting(true);
      try {
        const created = await studioApi.createAcpSession({
          pid: projectSlug,
          agent_id: selectedAgentId || status.default_agent,
          force_new: forceNew,
        });
        setSession(created);
        return created;
      } catch (err) {
        notify(friendlyErrorMessage(err), 'error');
        return null;
      } finally {
        setConnecting(false);
      }
    },
    [status, session, projectSlug, selectedAgentId, notify],
  );

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? promptInput).trim();
    if (!text || sending || session?.status === 'running') return;
    setSending(true);
    try {
      const active = await ensureSession(false);
      if (!active) return;
      if (!overrideText) setPromptInput('');
      await studioApi.sendAcpPrompt(active.session_id, {
        prompt: text,
        include_focus: includeFocus,
        locale,
      });
    } catch (err) {
      notify(friendlyErrorMessage(err), 'error');
    } finally {
      setSending(false);
    }
  };

  const handleCancel = async () => {
    if (!session) return;
    try {
      await studioApi.cancelAcpSession(session.session_id);
    } catch (err) {
      notify(friendlyErrorMessage(err), 'error');
    }
  };

  const handlePermission = async (requestId: string, optionId: string) => {
    if (!session) return;
    try {
      await studioApi.respondAcpPermission(session.session_id, requestId, optionId);
    } catch (err) {
      notify(friendlyErrorMessage(err), 'error');
    }
  };

  const availableAgents = (status?.agents ?? []).filter((a) => a.available);
  const pinnedCount = focus?.pinned_refs?.length ?? 0;
  const activeNotesCount = focus?.active_annotations?.length ?? 0;
  const isRunning = session?.status === 'running';

  return (
    <AnimatePresence>
      {open && (
        <motion.aside
          key="acp-agent-drawer"
          aria-label={tr('ACP 原生协同控制台', 'Native ACP Agent Console')}
          initial={{ opacity: 0, x: 24 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: 20 }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          className="absolute inset-y-0 end-0 z-40 flex h-full w-[448px] max-w-[94vw] flex-col border-s border-[var(--border-card)] bg-[var(--bg-surface)] shadow-2xl"
        >
          {/* Header */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-3">
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                <RiTerminalBoxLine className="size-4" />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-body-2-semibold text-text-primary">
                    {tr('ACP 实时协同', 'ACP Live Agent')}
                  </span>
                  {session?.mcp_attached && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100/90 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300">
                      <span className="size-1.5 rounded-full bg-emerald-500" />
                      MCP
                    </span>
                  )}
                  {typeof session?.context_usage_pct === 'number' && (
                    <span className="rounded-full bg-[var(--bg-well)] px-1.5 py-0.5 font-mono text-[10px] text-text-tertiary">
                      {session.context_usage_pct}% ctx
                    </span>
                  )}
                </div>
                <div className="truncate text-[11px] text-text-tertiary">
                  {projectTitle}
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {status?.available && (
                <button
                  type="button"
                  title={tr('开启全新 ACP 会话', 'Start fresh ACP session')}
                  disabled={connecting || isRunning}
                  onClick={() => void ensureSession(true)}
                  className="cursor-pointer rounded-lg p-1.5 text-text-tertiary transition-colors hover:bg-[var(--bg-hover)] hover:text-text-primary disabled:opacity-40"
                >
                  <RiRefreshLine className={cx('size-4', connecting && 'animate-spin')} />
                </button>
              )}
              <button
                type="button"
                aria-label={tr('关闭 ACP 面板', 'Close ACP console')}
                onClick={onClose}
                className="cursor-pointer rounded-lg p-1.5 text-text-tertiary transition-colors hover:bg-[var(--bg-hover)] hover:text-text-primary"
              >
                <RiCloseLine className="size-4" />
              </button>
            </div>
          </div>

          {/* Agent Bar or Hosted Demo Explanation */}
          {!status?.available ? (
            <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
              <div className="max-w-sm rounded-2xl border border-[var(--border-card)] bg-[var(--bg-well)]/75 p-5">
                <RiTerminalBoxLine className="mx-auto size-7 text-text-tertiary" />
                <h3 className="mt-3 text-body-2-semibold text-text-primary">
                  {status?.reason === 'disabled_in_hosted_env' || status?.reason === 'loopback_only'
                    ? tr('在线沙箱不启动本地 Agent 进程', 'Local ACP Harness Mode Only')
                    : tr('未检测到本地 ACP Agent', 'No Local ACP Agent Detected')}
                </h3>
                <p className="mt-1.5 text-caption-1-regular leading-relaxed text-text-secondary">
                  {status?.reason === 'disabled_in_hosted_env' || status?.reason === 'loopback_only'
                    ? tr(
                        '原生 ACP 桥接仅在本机运行（自动拉起 kiro-cli acp 并注入回环 /mcp）。在公开在线沙箱中，请使用底部「复制协同口令」或「云端交接包」。',
                        'Native ACP runs on localhost only (spawning kiro-cli acp with automatic loopback /mcp injection). In this public sandbox, use "Copy Agent Cue" or "Handoff Pack" in the Focus Bar.',
                      )
                    : tr(
                        '安装 Kiro CLI（kiro-cli acp）或其他标准 ACP 客户端，或设置环境变量 STUDIO_ACP_COMMAND 后重启 Studio 即可直连。',
                        'Install Kiro CLI (kiro-cli acp) or any ACP-compatible agent (or set STUDIO_ACP_COMMAND) to dispatch directly from Research Studio.',
                      )}
                </p>
              </div>
            </div>
          ) : (
            <>
              {/* Harness selector */}
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-well)]/55 px-4 py-2">
                <div className="flex items-center gap-2">
                  <label htmlFor={agentSelectId} className="text-[11px] font-medium text-text-tertiary">
                    {tr('协同引擎', 'Harness')}
                  </label>
                  <select
                    id={agentSelectId}
                    value={selectedAgentId || status.default_agent || ''}
                    disabled={isRunning || connecting}
                    onChange={(e) => {
                      setSelectedAgentId(e.target.value);
                      setSession(null);
                    }}
                    className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] px-2 py-1 text-[11.5px] font-medium text-text-primary"
                  >
                    {availableAgents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>
                {status.mcp_url && (
                  <span className="truncate font-mono text-[10.5px] text-text-tertiary" title={status.mcp_url}>
                    {status.mcp_url.replace(/^http:\/\//, '')}
                  </span>
                )}
              </div>

              {/* Transcript & Tool Trace */}
              <div ref={scrollRef} className="studio-scroll flex-1 space-y-3 overflow-y-auto p-4">
                {(!session || session.messages.length === 0) && (
                  <div className="space-y-3 rounded-2xl border border-[var(--border-card)] bg-[var(--bg-well)]/60 p-4">
                    <div className="text-caption-1-semibold text-text-primary">
                      {tr(
                        '直接在同一窗口与 Kiro ACP 协同研究',
                        'Collaborate live with Kiro ACP — zero window switching',
                      )}
                    </div>
                    <p className="text-caption-1-regular leading-relaxed text-text-secondary">
                      {tr(
                        '会话会自动注入本机 /mcp 地址与当前焦点。Agent 核验模型或提交提案后，结果会直接进入隔离「探索回合」待你审阅。',
                        'Studio injects its live /mcp endpoint and your pinned Focus automatically. Any model stress-test or proposal lands in an isolated Round for your review.',
                      )}
                    </p>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {[
                        tr(
                          '读取当前焦点与判断，核验最脆弱假设的盈亏平衡点并提交提案回合',
                          'Read my live focus and beliefs, audit the most fragile assumption breakeven via MCP, and submit an isolated proposal round',
                        ),
                        tr(
                          '检查当前模型的因果结构与核心风险，列出最需要补充一手证据的 2 个缺口',
                          'Inspect the active operating model via MCP and identify the top 2 gaps needing primary-source verification',
                        ),
                      ].map((preset, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => void handleSend(preset)}
                          className="cursor-pointer rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-left text-[11.5px] leading-snug text-text-secondary transition-colors hover:border-[var(--accent)] hover:text-text-primary"
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {session?.tool_calls && session.tool_calls.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {session.tool_calls.slice(-8).map((tc) => (
                      <span
                        key={tc.id}
                        className="inline-flex items-center gap-1 rounded-full border border-[var(--border-card)] bg-[var(--bg-well)] px-2 py-0.5 font-mono text-[10.5px] text-text-secondary"
                      >
                        {tc.status === 'completed' ? (
                          <RiCheckLine className="size-3 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <RiToolsLine className="size-3 text-[var(--accent)]" />
                        )}
                        <span className="max-w-[200px] truncate">{tc.title || tc.id}</span>
                      </span>
                    ))}
                  </div>
                )}

                {session?.messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={cx(
                      'rounded-2xl px-3.5 py-2.5 text-body-2-regular leading-relaxed',
                      msg.role === 'user'
                        ? 'ms-8 bg-[var(--accent-soft)] text-text-primary'
                        : 'border border-[var(--border-card)] bg-[var(--bg-well)]/60 text-text-primary',
                    )}
                  >
                    <div className="mb-1 flex items-center justify-between text-[10.5px] font-semibold text-text-tertiary">
                      <span>
                        {msg.role === 'user'
                          ? tr('你', 'You')
                          : session.agent_name || 'ACP Agent'}
                      </span>
                      {msg.status === 'streaming' && (
                        <span className="inline-flex items-center gap-1 text-[var(--accent)]">
                          <RiLoader4Line className="size-3 animate-spin" />
                          <span>{tr('推演中…', 'Working…')}</span>
                        </span>
                      )}
                    </div>

                    {msg.thought && (
                      <details className="mb-2 rounded-lg bg-[var(--bg-surface)]/70 px-2.5 py-1.5 text-[11.5px] text-text-tertiary">
                        <summary className="cursor-pointer font-medium">
                          {tr('查看思考过程', 'View reasoning trace')}
                        </summary>
                        <div className="mt-1 whitespace-pre-wrap leading-relaxed">{msg.thought}</div>
                      </details>
                    )}

                    {msg.role === 'assistant' ? (
                      <div className="studio-prose text-[13px]">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>
                          {msg.text || (msg.status === 'streaming' ? '…' : '')}
                        </ReactMarkdown>
                      </div>
                    ) : (
                      <div className="whitespace-pre-wrap text-[13px]">{msg.text}</div>
                    )}

                    {msg.error && (
                      <div className="mt-1.5 rounded-lg bg-rose-50 px-2.5 py-1.5 text-[11.5px] text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                        {msg.error}
                      </div>
                    )}
                  </div>
                ))}

                {/* Interactive Permission Approval Cards */}
                {session?.pending_permissions.map((perm) => (
                  <div
                    key={perm.request_id}
                    className="rounded-2xl border border-amber-300/80 bg-amber-50/80 p-3 dark:border-amber-700/60 dark:bg-amber-950/40"
                  >
                    <div className="flex items-center gap-1.5 text-caption-1-semibold text-amber-900 dark:text-amber-200">
                      <RiShieldCheckLine className="size-4 shrink-0" />
                      <span>{tr('工具权限确认', 'Tool Permission Request')}</span>
                    </div>
                    <p className="mt-1 text-caption-1-regular text-text-secondary">{perm.title}</p>
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {perm.options.map((opt) => (
                        <Button
                          key={opt.option_id}
                          variant={opt.kind.startsWith('allow') ? 'primary' : 'secondary'}
                          size="xs"
                          onPress={() => void handlePermission(perm.request_id, opt.option_id)}
                        >
                          {opt.name}
                        </Button>
                      ))}
                    </div>
                  </div>
                ))}

                {session && session.messages.length > 0 && !isRunning && (
                  <div className="flex justify-end pt-1">
                    <Button variant="secondary" size="xs" onPress={onOpenThreads}>
                      {tr('前往「探索回合」查看提案', 'Open Rounds to Review Proposals')}
                    </Button>
                  </div>
                )}
              </div>

              {/* Composer */}
              <div className="shrink-0 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
                <div className="mb-2 flex items-center justify-between gap-2 text-[11px] text-text-tertiary">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 select-none">
                    <input
                      type="checkbox"
                      checked={includeFocus}
                      onChange={(e) => setIncludeFocus(e.target.checked)}
                      className="rounded border-[var(--border-strong)] accent-[var(--accent)]"
                    />
                    <RiCrosshair2Line className="size-3.5 text-[var(--accent)]" />
                    <span>
                      {tr(
                        `附带实时焦点（${pinnedCount} 圈选 · ${activeNotesCount} 批注）`,
                        `Attach Live Focus (${pinnedCount} pinned · ${activeNotesCount} notes)`,
                      )}
                    </span>
                  </label>
                </div>

                <div className="flex items-end gap-2">
                  <textarea
                    rows={2}
                    aria-label={tr('发送给 ACP Agent 的指令', 'Prompt for ACP agent')}
                    value={promptInput}
                    onChange={(e) => setPromptInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (
                        e.key === 'Enter' &&
                        !e.shiftKey &&
                        !e.nativeEvent.isComposing &&
                        e.keyCode !== 229
                      ) {
                        e.preventDefault();
                        void handleSend();
                      }
                    }}
                    placeholder={tr(
                      '直接向 Kiro 下达研究任务或追问（回车发送，Shift+回车换行）…',
                      'Send a research directive or follow-up directly to Kiro (Enter to send)…',
                    )}
                    className="min-h-[52px] flex-1 resize-none rounded-xl border border-[var(--border-card)] bg-[var(--bg-well)]/55 px-3 py-2 text-body-2-regular text-text-primary placeholder:text-text-tertiary focus:border-[var(--accent)] focus:bg-[var(--bg-surface)]"
                  />
                  {isRunning ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={<RiStopCircleLine className="size-4" />}
                      onPress={handleCancel}
                    >
                      {tr('停止', 'Stop')}
                    </Button>
                  ) : (
                    <Button
                      variant="primary"
                      size="sm"
                      loading={connecting || sending}
                      icon={<RiSendPlane2Fill className="size-3.5" />}
                      onPress={() => void handleSend()}
                    >
                      {tr('发送', 'Send')}
                    </Button>
                  )}
                </div>
              </div>
            </>
          )}
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
