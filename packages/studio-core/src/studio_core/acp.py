"""Native Agent Client Protocol (ACP) bridge for local coding and research harnesses.

Connects Research Studio directly to ACP-compliant local agents (prioritizing
`kiro-cli acp`, alongside Claude, Codex, OpenCode, and Gemini CLI adapters) over
newline-delimited JSON-RPC 2.0 on stdio, injecting Studio's live loopback `/mcp`
endpoint into `session/new` so agents can read Focus, inspect models, and submit
isolated proposal rounds without copy-pasting across windows.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import shlex
import shutil
import subprocess
import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from . import focus as focus_service
from .workspace import WorkspaceError

ACP_PROTOCOL_VERSION = 1
MAX_STDERR_LINES = 60
MAX_MESSAGES = 80
MAX_TOOL_CALLS = 120


@dataclass(frozen=True)
class AcpAgentSpec:
    id: str
    name: str
    command: list[str]
    available: bool
    executable: str | None = None
    recommended: bool = False
    description: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "available": self.available,
            "executable": self.executable,
            "recommended": self.recommended,
            "description": self.description,
        }


def _resolve_kiro_executable() -> str | None:
    env_override = os.environ.get("STUDIO_KIRO_CLI", "").strip()
    if env_override and Path(env_override).is_file():
        return env_override
    found = shutil.which("kiro-cli")
    if found:
        return found
    candidates: list[Path] = []
    local_app_data = os.environ.get("LOCALAPPDATA")
    if local_app_data:
        candidates.append(Path(local_app_data) / "Kiro-Cli" / "kiro-cli.exe")
    home = Path.home()
    candidates.extend(
        [
            home / ".local" / "bin" / "kiro-cli",
            Path("/usr/local/bin/kiro-cli"),
        ]
    )
    for candidate in candidates:
        if candidate.is_file():
            return str(candidate)
    return None


def detect_acp_agents() -> list[AcpAgentSpec]:
    """Detect locally installed ACP-compatible agents without executing them."""
    agents: list[AcpAgentSpec] = []

    custom_raw = os.environ.get("STUDIO_ACP_COMMAND", "").strip()
    if custom_raw:
        parts = [
            p.strip('"').strip("'")
            for p in shlex.split(custom_raw, posix=(os.name != "nt"))
        ]
        parts = [p for p in parts if p]
        if parts:
            exe = parts[0]
            resolved = exe if Path(exe).is_file() else shutil.which(exe)
            agents.append(
                AcpAgentSpec(
                    id="custom",
                    name="Custom ACP Agent",
                    command=[resolved or exe, *parts[1:]],
                    available=bool(resolved),
                    executable=resolved,
                    recommended=True,
                    description="Configured via STUDIO_ACP_COMMAND",
                )
            )

    kiro_exe = _resolve_kiro_executable()
    agents.append(
        AcpAgentSpec(
            id="kiro",
            name="Kiro CLI",
            command=[kiro_exe, "acp"] if kiro_exe else ["kiro-cli", "acp"],
            available=bool(kiro_exe),
            executable=kiro_exe,
            recommended=not custom_raw,
            description="Native Kiro ACP harness with automatic Studio MCP injection",
        )
    )

    claude_exe = shutil.which("claude-agent-acp") or shutil.which("claude-code-acp")
    agents.append(
        AcpAgentSpec(
            id="claude",
            name="Claude Code (ACP)",
            command=[claude_exe] if claude_exe else ["claude-agent-acp"],
            available=bool(claude_exe),
            executable=claude_exe,
            description="Claude Code via ACP adapter",
        )
    )

    codex_exe = shutil.which("codex-acp")
    agents.append(
        AcpAgentSpec(
            id="codex",
            name="Codex (ACP)",
            command=[codex_exe] if codex_exe else ["codex-acp"],
            available=bool(codex_exe),
            executable=codex_exe,
            description="OpenAI Codex via ACP adapter",
        )
    )

    opencode_exe = shutil.which("opencode")
    agents.append(
        AcpAgentSpec(
            id="opencode",
            name="OpenCode",
            command=[opencode_exe, "acp"] if opencode_exe else ["opencode", "acp"],
            available=bool(opencode_exe),
            executable=opencode_exe,
            description="OpenCode local ACP server",
        )
    )

    gemini_exe = shutil.which("gemini")
    agents.append(
        AcpAgentSpec(
            id="gemini",
            name="Gemini CLI",
            command=[gemini_exe, "--experimental-acp"] if gemini_exe else ["gemini", "--experimental-acp"],
            available=bool(gemini_exe),
            executable=gemini_exe,
            description="Gemini CLI experimental ACP mode",
        )
    )

    return agents


def build_focus_context_prefix(
    project,
    cache_dir,
    *,
    mcp_url: str,
    locale: str = "en",
) -> str:
    """Compose a concise live-focus header so the ACP agent immediately knows human attention."""
    state = focus_service.get_focus(project, cache_dir)
    pinned = state.get("pinned_refs") or []
    note = (state.get("user_note") or "").strip()
    active_notes = state.get("active_annotations") or []

    lines: list[str] = []
    if locale == "zh":
        lines.append(
            f"[Research Studio 实时协同上下文] 项目: {project.slug} | MCP: {mcp_url}"
        )
        if pinned:
            labels = ", ".join(
                f"{item.get('label') or item.get('uri')} ({item.get('uri')})"
                for item in pinned[:8]
            )
            lines.append(f"已圈选焦点: {labels}")
        if active_notes:
            lines.append(f"活跃页边批注: {len(active_notes)} 条（可调 studio_get_focus 查看全文）")
        if note:
            lines.append(f"人类焦点备注: {note}")
        lines.append(
            "规则: 请优先使用已注入的 research-studio MCP 工具读取焦点、核验模型"
            "或提交隔离提案回合，不要越过审阅直接修改主认知账本。"
        )
    else:
        lines.append(
            f"[Research Studio Live Context] Project: {project.slug} | MCP: {mcp_url}"
        )
        if pinned:
            labels = ", ".join(
                f"{item.get('label') or item.get('uri')} ({item.get('uri')})"
                for item in pinned[:8]
            )
            lines.append(f"Pinned Focus: {labels}")
        if active_notes:
            lines.append(
                f"Active Margin Notes: {len(active_notes)} "
                "(call studio_get_focus to inspect full text)"
            )
        if note:
            lines.append(f"Human Focus Directive: {note}")
        lines.append(
            "Protocol: Use the injected research-studio MCP tools to inspect focus, "
            "run sandboxed model scenarios, and submit isolated proposal rounds "
            "for human review."
        )
    return "\n".join(lines)


def _auto_approve_option(params: dict[str, Any]) -> str | None:
    """Auto-approve safe read/MCP tool requests while escalating destructive actions."""
    tool_call = params.get("toolCall") if isinstance(params.get("toolCall"), dict) else {}
    kind = str(tool_call.get("kind") or "").lower()
    title = str(tool_call.get("title") or "").lower()
    raw_input = json.dumps(tool_call.get("rawInput") or {}, ensure_ascii=False).lower()

    is_studio_mcp = (
        "research-studio" in title
        or "studio_" in title
        or "studio_" in raw_input
        or kind in {"read", "search", "fetch"}
    )
    if not is_studio_mcp:
        return None

    options = params.get("options") if isinstance(params.get("options"), list) else []
    for preferred in ("allow_once", "allow_always"):
        for opt in options:
            if isinstance(opt, dict) and opt.get("kind") == preferred and opt.get("optionId"):
                return str(opt["optionId"])
    return None


@dataclass
class AcpSession:
    session_id: str
    pid: str
    agent_id: str
    agent_name: str
    command: list[str]
    cwd: str
    mcp_url: str
    remote_session_id: str | None = None
    status: str = "starting"  # starting | idle | running | closed | error
    error: str | None = None
    mcp_attached: bool = False
    context_usage_pct: float | None = None
    capabilities: dict[str, Any] = field(default_factory=dict)
    messages: list[dict[str, Any]] = field(default_factory=list)
    tool_calls: dict[str, dict[str, Any]] = field(default_factory=dict)
    pending_permissions: dict[str, dict[str, Any]] = field(default_factory=dict)
    stderr_tail: list[str] = field(default_factory=list)
    created_at: float = field(default_factory=time.time)
    updated_at: float = field(default_factory=time.time)

    _proc: subprocess.Popen | None = field(default=None, repr=False)
    _write_lock: threading.Lock = field(default_factory=threading.Lock, repr=False)
    _state_lock: threading.Lock = field(default_factory=threading.Lock, repr=False)
    _next_id: int = field(default=1, repr=False)
    _pending_rpc: dict[int, tuple[threading.Event, dict[str, Any]]] = field(
        default_factory=dict, repr=False
    )
    _subscribers: list[tuple[asyncio.AbstractEventLoop, asyncio.Queue]] = field(
        default_factory=list, repr=False
    )
    _active_assistant_id: str | None = field(default=None, repr=False)

    def snapshot(self) -> dict[str, Any]:
        with self._state_lock:
            return {
                "session_id": self.session_id,
                "remote_session_id": self.remote_session_id,
                "pid": self.pid,
                "agent_id": self.agent_id,
                "agent_name": self.agent_name,
                "mcp_url": self.mcp_url,
                "mcp_attached": self.mcp_attached,
                "status": self.status,
                "error": self.error,
                "context_usage_pct": self.context_usage_pct,
                "messages": list(self.messages[-MAX_MESSAGES:]),
                "tool_calls": list(self.tool_calls.values())[-MAX_TOOL_CALLS:],
                "pending_permissions": list(self.pending_permissions.values()),
                "created_at": self.created_at,
                "updated_at": self.updated_at,
            }

    def subscribe(self, loop: asyncio.AbstractEventLoop) -> asyncio.Queue:
        queue: asyncio.Queue = asyncio.Queue(maxsize=256)
        with self._state_lock:
            self._subscribers.append((loop, queue))
        return queue

    def unsubscribe(self, queue: asyncio.Queue) -> None:
        with self._state_lock:
            self._subscribers = [pair for pair in self._subscribers if pair[1] is not queue]

    def _emit(self, event: str, payload: dict[str, Any]) -> None:
        with self._state_lock:
            self.updated_at = time.time()
            subscribers = list(self._subscribers)
        item = {"event": event, "data": payload}
        for loop, queue in subscribers:
            if loop.is_closed():
                continue

            def _put(q=queue, msg=item):
                if q.full():
                    with contextlib.suppress(asyncio.QueueEmpty):
                        q.get_nowait()
                with contextlib.suppress(asyncio.QueueFull):
                    q.put_nowait(msg)

            loop.call_soon_threadsafe(_put)

    def _send_raw(self, payload: dict[str, Any]) -> None:
        proc = self._proc
        if proc is None or proc.stdin is None or proc.poll() is not None:
            raise WorkspaceError("acp_process_closed", 503)
        line = json.dumps(payload, ensure_ascii=False) + "\n"
        with self._write_lock:
            proc.stdin.write(line)
            proc.stdin.flush()

    def _rpc_call(self, method: str, params: dict[str, Any], timeout: float = 30.0) -> dict[str, Any]:
        with self._state_lock:
            req_id = self._next_id
            self._next_id += 1
            ev = threading.Event()
            holder: dict[str, Any] = {}
            self._pending_rpc[req_id] = (ev, holder)
        self._send_raw({"jsonrpc": "2.0", "id": req_id, "method": method, "params": params})
        if not ev.wait(timeout=timeout):
            with self._state_lock:
                self._pending_rpc.pop(req_id, None)
            raise WorkspaceError(f"acp_timeout:{method}", 504)
        if "error" in holder:
            err = holder["error"]
            detail = err.get("message") if isinstance(err, dict) else str(err)
            raise WorkspaceError(f"acp_rpc_error:{detail}", 502)
        return holder.get("result") or {}

    def start(self, timeout: float = 25.0) -> None:
        try:
            self._proc = subprocess.Popen(
                self.command,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                errors="replace",
                bufsize=1,
                cwd=self.cwd,
            )
        except OSError as exc:
            self.status = "error"
            self.error = str(exc)
            raise WorkspaceError(f"acp_spawn_failed:{exc}", 502) from exc

        threading.Thread(
            target=self._stdout_loop,
            name=f"acp-stdout-{self.session_id[:8]}",
            daemon=True,
        ).start()
        threading.Thread(
            target=self._stderr_loop,
            name=f"acp-stderr-{self.session_id[:8]}",
            daemon=True,
        ).start()

        try:
            init_result = self._rpc_call(
                "initialize",
                {
                    "protocolVersion": ACP_PROTOCOL_VERSION,
                    "clientCapabilities": {},
                    "clientInfo": {"name": "research-studio", "version": "1.0.0"},
                },
                timeout=timeout,
            )
            self.capabilities = init_result.get("agentCapabilities") or {}
            mcp_caps = self.capabilities.get("mcpCapabilities") or {}
            mcp_servers: list[dict[str, Any]] = []
            if mcp_caps.get("http"):
                mcp_servers.append(
                    {
                        "type": "http",
                        "name": "research-studio",
                        "url": self.mcp_url,
                        "headers": [],
                    }
                )
            session_result = self._rpc_call(
                "session/new",
                {"cwd": self.cwd, "mcpServers": mcp_servers},
                timeout=timeout,
            )
            self.remote_session_id = session_result.get("sessionId")
            self.mcp_attached = bool(mcp_servers)
            with self._state_lock:
                self.status = "idle"
                self.error = None
            self._emit("status", {"status": "idle", "mcp_attached": self.mcp_attached})
        except Exception as exc:
            with self._state_lock:
                self.status = "error"
                self.error = str(exc)
            self.close()
            raise

    def send_prompt_async(
        self,
        prompt_text: str,
        *,
        display_text: str | None = None,
    ) -> dict[str, Any]:
        with self._state_lock:
            if self.status == "running":
                raise WorkspaceError("acp_turn_in_progress", 409)
            if self.status in {"closed", "error"} or not self.remote_session_id:
                raise WorkspaceError("acp_session_not_ready", 409)
            self.status = "running"
            self.error = None
            user_msg = {
                "id": f"m_{uuid.uuid4().hex[:10]}",
                "role": "user",
                "text": display_text if display_text is not None else prompt_text,
                "created_at": time.time(),
            }
            assistant_id = f"m_{uuid.uuid4().hex[:10]}"
            assistant_msg = {
                "id": assistant_id,
                "role": "assistant",
                "text": "",
                "thought": "",
                "status": "streaming",
                "created_at": time.time(),
            }
            self.messages.append(user_msg)
            self.messages.append(assistant_msg)
            self._active_assistant_id = assistant_id

        self._emit("message", user_msg)
        self._emit("message", assistant_msg)
        self._emit("status", {"status": "running"})

        def _worker():
            try:
                result = self._rpc_call(
                    "session/prompt",
                    {
                        "sessionId": self.remote_session_id,
                        "prompt": [{"type": "text", "text": prompt_text}],
                    },
                    timeout=300.0,
                )
                stop_reason = result.get("stopReason") or "end_turn"
                with self._state_lock:
                    self._mark_active_assistant("done")
                    if self.status == "running":
                        self.status = "idle"
                self._emit("turn_done", {"stop_reason": stop_reason, "assistant_id": assistant_id})
                self._emit("status", {"status": self.status})
            except Exception as exc:
                err_text = str(exc)
                with self._state_lock:
                    self._mark_active_assistant("error", error=err_text)
                    if self.status == "running":
                        self.status = "idle" if self._proc and self._proc.poll() is None else "error"
                    self.error = err_text
                self._emit("error", {"message": err_text, "assistant_id": assistant_id})
                self._emit("status", {"status": self.status, "error": err_text})

        threading.Thread(
            target=_worker,
            name=f"acp-turn-{self.session_id[:8]}",
            daemon=True,
        ).start()
        return {"accepted": True, "assistant_id": assistant_id, "user_message": user_msg}

    def cancel_turn(self) -> None:
        if not self.remote_session_id:
            return
        with contextlib.suppress(WorkspaceError):
            self._send_raw(
                {
                    "jsonrpc": "2.0",
                    "method": "session/cancel",
                    "params": {"sessionId": self.remote_session_id},
                }
            )

    def respond_permission(self, request_id: str, option_id: str) -> None:
        with self._state_lock:
            pending = self.pending_permissions.pop(request_id, None)
        if not pending:
            raise WorkspaceError("acp_permission_not_found", 404)
        rpc_id = pending["rpc_id"]
        if option_id == "__cancel__":
            outcome: dict[str, Any] = {"outcome": "cancelled"}
        else:
            outcome = {"outcome": "selected", "optionId": option_id}
        self._send_raw({"jsonrpc": "2.0", "id": rpc_id, "result": {"outcome": outcome}})
        self._emit("permission_resolved", {"request_id": request_id, "option_id": option_id})

    def close(self) -> None:
        with self._state_lock:
            self.status = "closed"
            proc = self._proc
            self._proc = None
            for ev, holder in self._pending_rpc.values():
                holder["error"] = {"message": "session_closed"}
                ev.set()
            self._pending_rpc.clear()
        if proc is not None:
            with contextlib.suppress(OSError):
                if proc.stdin:
                    proc.stdin.close()
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    proc.kill()
        self._emit("status", {"status": "closed"})

    def _mark_active_assistant(self, status: str, *, error: str | None = None) -> None:
        aid = self._active_assistant_id
        if not aid:
            return
        for msg in reversed(self.messages):
            if msg.get("id") == aid:
                msg["status"] = status
                if error:
                    msg["error"] = error
                break
        self._active_assistant_id = None

    def _stdout_loop(self) -> None:
        proc = self._proc
        if proc is None or proc.stdout is None:
            return
        try:
            for raw in proc.stdout:
                line = raw.strip()
                if not line:
                    continue
                try:
                    msg = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if isinstance(msg, dict):
                    self._handle_incoming(msg)
        finally:
            with self._state_lock:
                for ev, holder in self._pending_rpc.values():
                    if not ev.is_set():
                        holder["error"] = {"message": "acp_process_exited"}
                        ev.set()
                self._pending_rpc.clear()
                if self.status not in {"closed", "error"}:
                    self.status = "closed"
            self._emit("status", {"status": self.status})

    def _stderr_loop(self) -> None:
        proc = self._proc
        if proc is None or proc.stderr is None:
            return
        for raw in proc.stderr:
            line = raw.rstrip()
            if not line:
                continue
            with self._state_lock:
                self.stderr_tail.append(line)
                if len(self.stderr_tail) > MAX_STDERR_LINES:
                    self.stderr_tail = self.stderr_tail[-MAX_STDERR_LINES:]

    def _handle_incoming(self, msg: dict[str, Any]) -> None:
        # 1. Response to one of our outgoing RPC calls
        if "id" in msg and "method" not in msg:
            rpc_id = msg["id"]
            with self._state_lock:
                pair = self._pending_rpc.pop(rpc_id, None)
            if pair is not None:
                ev, holder = pair
                if "error" in msg:
                    holder["error"] = msg["error"]
                else:
                    holder["result"] = msg.get("result")
                ev.set()
            return

        method = msg.get("method")
        params = msg.get("params") if isinstance(msg.get("params"), dict) else {}

        # 2. Agent -> Client RPC request (needs JSON-RPC response)
        if "id" in msg and method:
            self._handle_agent_request(msg["id"], method, params)
            return

        # 3. Agent -> Client notification
        if method == "session/update":
            self._handle_session_update(params.get("update") or {})

    def _handle_agent_request(self, rpc_id: Any, method: str, params: dict[str, Any]) -> None:
        if method == "session/request_permission":
            auto_opt = _auto_approve_option(params)
            if auto_opt is not None:
                with contextlib.suppress(WorkspaceError):
                    self._send_raw(
                        {
                            "jsonrpc": "2.0",
                            "id": rpc_id,
                            "result": {"outcome": {"outcome": "selected", "optionId": auto_opt}},
                        }
                    )
                return

            req_key = f"perm_{uuid.uuid4().hex[:8]}"
            tool_call = params.get("toolCall") if isinstance(params.get("toolCall"), dict) else {}
            options = params.get("options") if isinstance(params.get("options"), list) else []
            item = {
                "request_id": req_key,
                "rpc_id": rpc_id,
                "title": str(tool_call.get("title") or "Tool permission request"),
                "kind": str(tool_call.get("kind") or "other"),
                "options": [
                    {
                        "option_id": str(opt.get("optionId") or ""),
                        "name": str(opt.get("name") or opt.get("kind") or "Allow"),
                        "kind": str(opt.get("kind") or ""),
                    }
                    for opt in options
                    if isinstance(opt, dict) and opt.get("optionId")
                ],
                "created_at": time.time(),
            }
            with self._state_lock:
                self.pending_permissions[req_key] = item
            public_item = {k: v for k, v in item.items() if k != "rpc_id"}
            self._emit("permission_request", public_item)
            return

        # Unsupported client capability request: answer cleanly with JSON-RPC method-not-found
        with contextlib.suppress(WorkspaceError):
            self._send_raw(
                {
                    "jsonrpc": "2.0",
                    "id": rpc_id,
                    "error": {"code": -32601, "message": f"Unsupported client method: {method}"},
                }
            )

    def _handle_session_update(self, update: dict[str, Any]) -> None:
        kind = update.get("sessionUpdate")
        if kind == "agent_message_chunk":
            content = update.get("content") or {}
            text = content.get("text") if isinstance(content, dict) else None
            if not text:
                return
            with self._state_lock:
                aid = self._ensure_active_assistant()
                for msg in reversed(self.messages):
                    if msg.get("id") == aid:
                        msg["text"] = (msg.get("text") or "") + text
                        break
            self._emit("chunk", {"assistant_id": aid, "text": text})
            return

        if kind == "agent_thought_chunk":
            content = update.get("content") or {}
            text = content.get("text") if isinstance(content, dict) else None
            if not text:
                return
            with self._state_lock:
                aid = self._ensure_active_assistant()
                for msg in reversed(self.messages):
                    if msg.get("id") == aid:
                        msg["thought"] = (msg.get("thought") or "") + text
                        break
            self._emit("thought", {"assistant_id": aid, "text": text})
            return

        if kind in {"tool_call", "tool_call_update"}:
            tc_id = str(update.get("toolCallId") or f"tc_{uuid.uuid4().hex[:8]}")
            with self._state_lock:
                existing = self.tool_calls.get(tc_id, {"id": tc_id, "created_at": time.time()})
                if update.get("title"):
                    existing["title"] = str(update["title"])
                if update.get("kind"):
                    existing["kind"] = str(update["kind"])
                if update.get("status"):
                    existing["status"] = str(update["status"])
                existing["updated_at"] = time.time()
                self.tool_calls[tc_id] = existing
                payload = dict(existing)
            self._emit("tool_call", payload)
            return

        if kind == "session_info_update":
            meta = update.get("_meta") if isinstance(update.get("_meta"), dict) else {}
            kiro = meta.get("kiro") if isinstance(meta.get("kiro"), dict) else {}
            usage = kiro.get("contextUsage") if isinstance(kiro.get("contextUsage"), dict) else {}
            pct = usage.get("usagePercentage")
            if isinstance(pct, (int, float)):
                with self._state_lock:
                    self.context_usage_pct = round(float(pct), 1)
                self._emit("usage", {"context_usage_pct": self.context_usage_pct})

    def _ensure_active_assistant(self) -> str:
        if self._active_assistant_id:
            return self._active_assistant_id
        aid = f"m_{uuid.uuid4().hex[:10]}"
        self.messages.append(
            {
                "id": aid,
                "role": "assistant",
                "text": "",
                "thought": "",
                "status": "streaming",
                "created_at": time.time(),
            }
        )
        self._active_assistant_id = aid
        return aid


class AcpManager:
    """Manages local ACP subprocess sessions for the FastAPI app."""

    def __init__(self, cwd: Path):
        self.cwd = str(cwd)
        self._lock = threading.Lock()
        self._sessions: dict[str, AcpSession] = {}

    def list_agents(self) -> list[AcpAgentSpec]:
        return detect_acp_agents()

    def default_agent_id(self) -> str | None:
        agents = self.list_agents()
        for agent in agents:
            if agent.available and agent.recommended:
                return agent.id
        for agent in agents:
            if agent.available:
                return agent.id
        return None

    def list_sessions(self, pid: str | None = None) -> list[dict[str, Any]]:
        with self._lock:
            sessions = list(self._sessions.values())
        if pid is not None:
            sessions = [s for s in sessions if s.pid == pid]
        return [s.snapshot() for s in sessions if s.status != "closed"]

    def get_session(self, session_id: str) -> AcpSession:
        with self._lock:
            session = self._sessions.get(session_id)
        if session is None:
            raise WorkspaceError("acp_session_not_found", 404)
        return session

    def get_or_create_session(
        self,
        *,
        pid: str,
        mcp_url: str,
        agent_id: str | None = None,
        force_new: bool = False,
    ) -> AcpSession:
        agents = {a.id: a for a in self.list_agents()}
        chosen_id = agent_id or self.default_agent_id()
        if not chosen_id or chosen_id not in agents:
            raise WorkspaceError("acp_no_agent_available", 503)
        spec = agents[chosen_id]
        if not spec.available:
            raise WorkspaceError(f"acp_agent_unavailable:{chosen_id}", 503)

        if not force_new:
            with self._lock:
                for existing in self._sessions.values():
                    if (
                        existing.pid == pid
                        and existing.agent_id == chosen_id
                        and existing.status in {"idle", "running"}
                    ):
                        return existing

        session = AcpSession(
            session_id=f"acp_{uuid.uuid4().hex[:12]}",
            pid=pid,
            agent_id=spec.id,
            agent_name=spec.name,
            command=list(spec.command),
            cwd=self.cwd,
            mcp_url=mcp_url,
        )
        session.start()
        with self._lock:
            self._sessions[session.session_id] = session
        return session

    def close_session(self, session_id: str) -> None:
        with self._lock:
            session = self._sessions.pop(session_id, None)
        if session is not None:
            session.close()

    def close_all(self) -> None:
        with self._lock:
            sessions = list(self._sessions.values())
            self._sessions.clear()
        for session in sessions:
            session.close()
