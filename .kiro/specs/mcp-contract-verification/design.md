# Design Document

## Overview

The Contract_Suite is a single pytest module, `tests/test_mcp_sovereignty_contracts.py`. It drives the Studio_API in-process through `httpx.ASGITransport` with base URL `http://127.0.0.1:8765`, following the pattern in `tests/test_stage_a_interfaces.py`. No production code, existing tests or example files change.

Each test runs against a `sandbox` fixture. The fixture copies `examples/workspace` and `examples/cache` into `tmp_path` and builds the app with `create_app(cache_dir=..., workspace_dir=...)`. Writes, focus state and the `.studio.lock` sidecar therefore land in the temporary copy.

## Architecture

```mermaid
flowchart LR
    T[pytest tests] -->|ASGITransport| A[create_app]
    A --> M[POST/GET /mcp, mcp.py]
    A --> P[REST /api/v1/projects, projects.py]
    A --> W[(tmp workspace copy)]
    A --> C[(tmp cache copy)]
    E[(examples/)] -. copied once .-> W
    E -. copied once .-> C
```

## Components and Interfaces

- `LocalAPI`: minimal sync wrapper that runs one async request per call (`get`, `post`, `put`, `delete`).
- `_rpc(client, method, params, request_id, headers)`: builds a JSON-RPC 2.0 envelope and posts it to `/mcp`.
- `_call(client, name, error=False, **arguments)`: sends `tools/call`, asserts `isError`, and returns the decoded JSON text content.
- `_digest_tree(root)`: maps each file's relative POSIX path to its SHA-256, used for before/after comparisons.
- `sandbox` fixture: returns `(client, project_dir, workspace, cache)`.

## Test Design

| Requirement | Test | Technique |
|---|---|---|
| 1 | `test_tools_list_is_exact_eleven_tool_allowlist_without_ledger_or_model_writes` | Set equality against a literal allowlist, forbidden-substring scan, unknown-tool `-32602` |
| 2 | `test_non_loopback_host_or_origin_is_rejected_with_403`, `test_loopback_host_succeeds_and_origin_is_echoed` | Parametrized headers on POST and GET |
| 3 | `test_generic_asset_writes_to_ledger_and_threads_are_forbidden` | Parametrized over a real belief file and a real thread file, byte comparison after rejection |
| 4 | `test_mcp_read_explore_and_diff_round_trip_leaves_committed_assets_untouched` | Ordered MCP call chain, tree digest before and after, example digest before and after |
| 5 | `test_initialize_negotiates_supported_protocol_versions`, `test_get_mcp_is_405_and_unsupported_protocol_header_is_400` | Parametrized versions, header checks |

Property-based testing is not used. Each behavior is a fixed contract with a small, enumerable input set, so parametrized examples cover it. Running 100 random iterations would add no information.

### Round-trip details

1. `studio_status` returns `{"status": "ok"}`.
2. `studio_get_focus` equals `GET {PREFIX}/focus`.
3. `studio_model_inspect` runs `operating_cash_valuation` in the `base` scenario.
4. `studio_model_diff` previews `r01_commitment_wall_stress_test` / `it_model_commitment_floor`. The test asserts `before_etag` equals the SHA-256 of the committed `model.json` bytes.
5. `studio_thread_open` creates round `r99_contract_probe`. `studio_thread_save_notes` stores notes with `expected_etag` null. `studio_thread_status` returns `notes_etag` equal to the saved ETag and equals the REST thread detail.
6. Digest comparison asserts that every pre-existing file is unchanged, that new files lie under `threads/r99_contract_probe/` (excluding `.studio.lock`), and that no new file appears under `ledger/` or `models/`.

## Error Handling

Failures surface as pytest assertion messages that name the changed path or the unexpected tool name. The `.studio.lock` sidecar is the only allowed non-thread addition because the workspace creates it for serialized writes.

## Testing Strategy

- `uv run ruff check tests/test_mcp_sovereignty_contracts.py` and `uv run ruff format --check` pass.
- `uv run pytest -q tests/test_mcp_sovereignty_contracts.py` passes without network access.
- `git status` shows only `.kiro/specs/mcp-contract-verification/` and the new test file.

## Data Models

The suite defines no persistent data models. Test data are the module constants `ALLOWLIST`, `FORBIDDEN_NAME_PARTS`, `PID`, `MODEL_ID`, `PENDING_ROUND`, `PENDING_ITEM` and `NEW_ROUND`, and the digest maps (relative path to SHA-256) produced by `_digest_tree`.

## Correctness Properties

Property 1: Exact tool allowlist

*For any* input in scope, the set of tool names returned by `tools/list` equals `ALLOWLIST` and has size 11.
**Validates: Requirements 1.1**

Property 2: Loopback-only access

*For any* input in scope, for every Host or Origin outside the loopback set, the MCP endpoint answers 403.
**Validates: Requirements 2.1**

Property 3: Managed asset write boundary

*For any* input in scope, for every generic PUT or DELETE on `ledger/beliefs/*` or `threads/*`, the response is 403 `asset_managed_endpoint_required` and the file bytes are unchanged.
**Validates: Requirements 3.1**

Property 4: Round-trip leaves committed assets intact

*For any* input in scope, after the MCP round-trip, every pre-existing file in the sandbox project is byte-identical and every new file lies under `threads/<round_id>/`.
**Validates: Requirements 4.1**

Property 5: Protocol negotiation

*For any* offered protocol version, the negotiated version is the offer when supported and `2025-06-18` otherwise.
**Validates: Requirements 5.1**
