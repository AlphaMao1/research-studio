---
name: verify-research-studio
description: Verify Research Studio's Stage 1 data CLI and FastAPI with isolated real-market fetches, point-in-time queries, and original filing downloads.
---

# Verify Research Studio

## Launch

From the repository root, install the workspace using the interpreter and cache paths specified in AGENTS.md and the Stage 1 setup. Run:

~~~powershell
uv sync --python D:\Project\.python-runtime\cpython-3.12.12-windows-x86_64-none\python.exe --cache-dir D:\Project\.uv-cache
$env:UV_CACHE_DIR = 'D:\Project\.uv-cache'
uv run python .cursor/skills/verify-research-studio/verify_data.py
~~~

The helper starts the actual Studio service on a free loopback port and passes an empty temporary cache via --cache-dir. It exercises the child process with Tiingo and Finnhub keys removed. The existing FTShare and BaoStock interpreter is used when available. SEC paths require EDGAR_IDENTITY in the inherited environment.

## Doctor

Run uv run studio data catalog to confirm the installed CLI resolves and the provider configuration states are visible without contacting the sources. The helper's startup check requires a successful catalog GET from its child process before it starts any fetch.

## Drive

Follow the [feature map](features/README.md). The helper uses real bounded upstream requests, the public API, and the financial-data/2 CLI. For a narrower manual drill, start uv run studio serve --port 8765 --cache-dir <disposable-folder> using a free port, call the specific recipe, then stop that process.

## Evidence

Read the helper's PASS lines and exit code. Each line records the window, selected providers and fallback attempts, or the values and side effects that prove the behavior. The transcript stays with the verification run. Keep source documents, Parquet data, and service logs in the disposable cache.

## Cleanup

The helper stops only the server process it created and removes its temporary directory on success or failure. A successful run ends with the cleanup check. For a manual run, stop the service you started and remove the explicitly selected disposable cache.

## Helpers

verify_data.py is invoked by the launch command above. Use --temp-parent to choose a writable local parent directory for the disposable cache.
