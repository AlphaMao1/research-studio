# Implementation Plan: MCP Contract Verification

## Overview

Add `tests/test_mcp_sovereignty_contracts.py` and verify it. No production, existing test or example files change.

## Tasks

- [x] 1. Inspect the existing codebase
  - Read `mcp.py`, `projects.py`, `tests/test_stage_a_interfaces.py` and `tests/test_demo_sandbox.py`
  - Confirm the `anthropic-s1` model, round and item IDs
  - _Requirements: 1, 2, 3, 4, 5_

- [x] 2. Create the test harness
  - [x] 2.1 Add `LocalAPI`, `_rpc`, `_call` and `_digest_tree` helpers
    - _Requirements: 1, 2, 3, 4, 5_
  - [x] 2.2 Add the `sandbox` fixture that copies `examples/workspace` and `examples/cache` to `tmp_path`
    - _Requirements: 4_

- [x] 3. Implement allowlist and security tests
  - [x] 3.1 Test the exact 11-tool allowlist, forbidden names, read-only hints and unknown-tool rejection
    - _Requirements: 1_
  - [x] 3.2 Test 403 rejection for non-loopback Host and Origin, and success for `127.0.0.1:8765` and `localhost:8765`
    - _Requirements: 2_

- [x] 4. Implement sovereignty tests
  - [x] 4.1 Test generic PUT and DELETE returning `asset_managed_endpoint_required` for `ledger/beliefs/*` and `threads/*`
    - _Requirements: 3_
  - [x] 4.2 Test the MCP read, model inspect, model diff and thread round-trip with zero committed-asset mutation
    - _Requirements: 4_

- [x] 5. Implement protocol tests
  - Test negotiation for `2025-03-26`, `2025-06-18` and an unsupported version, plus `GET /mcp` returning 405
  - _Requirements: 5_

- [x] 6. Verify
  - [x] 6.1 Run `uv run ruff check` and `uv run ruff format --check` on the new test file
  - [x] 6.2 Run `uv run pytest -q tests/test_mcp_sovereignty_contracts.py`
  - [x] 6.3 Confirm with `git status` that only the spec directory and the new test file were added

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "2.2"] },
    { "id": 2, "tasks": ["3.1", "3.2", "4.1", "4.2", "5"] },
    { "id": 3, "tasks": ["6.1", "6.2", "6.3"] }
  ]
}
```

## Notes

- The suite adds tests only. Production code, existing tests and example files are unchanged.
- The `.studio.lock` sidecar created by the workspace is excluded from the new-file check.
