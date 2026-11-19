---
name: verify-research-studio
description: Verify the Research Studio data engine, project workspace and modeling CLI and API in disposable directories.
---

# Verify Research Studio

## Launch

From the repository root, install the workspace using the interpreter and cache paths in AGENTS.md:

~~~powershell
uv sync --python D:\Project\.python-runtime\cpython-3.12.12-windows-x86_64-none\python.exe --cache-dir D:\Project\.uv-cache
$env:UV_CACHE_DIR = 'D:\Project\.uv-cache'
uv run python .cursor/skills/verify-research-studio/verify_studio.py --temp-parent D:\Project
uv run python .cursor/skills/verify-research-studio/verify_data.py --temp-parent D:\Project
~~~

Each helper starts one Studio service on a free loopback port. The project helper uses a disposable workspace and a Stage 1 cache seeded with a representative annual financial fixture. It verifies a qualitative industry project and a company operating model via the real CLI and HTTP API. The data helper makes bounded provider requests in a separate cache with Tiingo and Finnhub keys removed. It uses the existing FTShare and BaoStock interpreters when available and requires EDGAR_IDENTITY for SEC paths.

## Doctor

Run `uv run studio data catalog` to confirm the installed CLI resolves and the provider configuration is visible. Both helpers check their service's catalog before driving it. The project helper also checks the projects endpoint.

## Drive

Follow the [feature map](features/README.md). For a narrower manual drill, start `studio serve --port 8765 --cache-dir <temporary-cache> --workspace-dir <temporary-workspace>` with a free port and use the relevant recipe. Stop that service after the drill.

## Evidence

Use the PASS lines and exit code. They show selected providers and windows for Stage 1, and observable behavior such as ETag conflicts, Range responses, scenario results, pinned values and change events for Stage 2.

## Cleanup

Each helper stops only the service it created and removes its own temporary directory on success or failure. A successful run ends with the cleanup check. For manual verification, stop the service you started and remove the explicitly selected disposable directories.
