# Requirements Document

## Introduction

Research Studio exposes a loopback-only, stateless MCP endpoint (`POST /mcp`) so that external agents can read project context and propose changes without ever authoring human beliefs or committed models. This feature adds a standalone test suite, `tests/test_mcp_sovereignty_contracts.py`, that verifies the MCP allowlist, loopback security, the human-sovereignty write boundary, a full agent round-trip against the bundled `anthropic-s1` demo, and protocol negotiation. The feature adds tests only and changes no production code.

## Glossary

- **Studio_API**: The FastAPI application created by `studio_core.api.create_app`.
- **MCP_Endpoint**: The `POST /mcp` and `GET /mcp` routes of the Studio_API.
- **Contract_Suite**: The pytest module `tests/test_mcp_sovereignty_contracts.py`.
- **Tool_Allowlist**: The exact set of 11 tool names returned by `tools/list`.
- **Loopback_Authority**: A Host value of `localhost`, `127.0.0.1` or `[::1]` with an optional port of at most 65535.
- **Sandbox_Workspace**: A temporary copy of `examples/workspace` and `examples/cache` created by the Contract_Suite.
- **Committed_Assets**: Files under `ledger/` and `models/` of a project in the Sandbox_Workspace.
- **Managed_Asset_Error**: The `403` response with error code `asset_managed_endpoint_required`.
- **Pending_Revision**: Proposal item `it_model_commitment_floor` in round `r01_commitment_wall_stress_test` of project `anthropic-s1`.

## Requirements

### Requirement 1: MCP Tool Allowlist

**User Story:** As a maintainer, I want the MCP tool list pinned to an exact allowlist, so that no write tool for human-owned assets can be added unnoticed.

#### Acceptance Criteria

1. WHEN a `tools/list` request is sent to the MCP_Endpoint, THE Studio_API SHALL return a tool-name set equal to the Tool_Allowlist.
2. WHEN a `tools/list` request is sent to the MCP_Endpoint, THE Studio_API SHALL return exactly 11 tools.
3. WHEN a `tools/list` request is sent to the MCP_Endpoint, THE Studio_API SHALL return no tool name that contains `ledger`, `belief`, `annotation`, `review`, `undo`, `promote` or `put_asset`.
4. WHEN a `tools/call` request names a tool outside the Tool_Allowlist, THE Studio_API SHALL return JSON-RPC error code `-32602`.
5. WHEN a `tools/list` request is sent to the MCP_Endpoint, THE Studio_API SHALL mark `studio_model_inspect` and `studio_model_diff` with `readOnlyHint` true.

### Requirement 2: Loopback Security

**User Story:** As an analyst, I want the MCP endpoint to accept only loopback callers, so that no remote page or host can reach my research.

#### Acceptance Criteria

1. IF the Host header is not a Loopback_Authority, THEN THE Studio_API SHALL reject the MCP request with status 403.
2. IF the Origin header is not an `http://` Loopback_Authority, THEN THE Studio_API SHALL reject the MCP request with status 403.
3. WHEN the Host header is `127.0.0.1:8765` or `localhost:8765`, THE Studio_API SHALL answer a `ping` request with status 200.
4. WHEN a request carries a Loopback_Authority Origin, THE Studio_API SHALL echo that Origin in `access-control-allow-origin`.
5. IF a GET request to the MCP_Endpoint carries a non-loopback Host header, THEN THE Studio_API SHALL reject the request with status 403.

### Requirement 3: Generic Write Boundary

**User Story:** As an analyst, I want generic asset writes blocked for ledger and thread files, so that my beliefs and agent drafts change only through managed endpoints.

#### Acceptance Criteria

1. WHEN a PUT request targets `ledger/beliefs/<id>.json` through the generic asset endpoint, THE Studio_API SHALL return the Managed_Asset_Error.
2. WHEN a DELETE request targets `ledger/beliefs/<id>.json` through the generic asset endpoint, THE Studio_API SHALL return the Managed_Asset_Error.
3. WHEN a PUT request targets an asset under `threads/` through the generic asset endpoint, THE Studio_API SHALL return the Managed_Asset_Error.
4. WHEN a DELETE request targets an asset under `threads/` through the generic asset endpoint, THE Studio_API SHALL return the Managed_Asset_Error.
5. WHEN a rejected generic write targeted an existing asset, THE Studio_API SHALL leave the bytes of that asset unchanged.

### Requirement 4: Read and Exploration Round-Trip

**User Story:** As an analyst, I want a full agent workflow to run over MCP without altering my committed work, so that I can trust agents as read-only collaborators.

#### Acceptance Criteria

1. WHEN `studio_status` is called, THE Studio_API SHALL return `{"status": "ok"}`.
2. WHEN `studio_get_focus` is called for `anthropic-s1`, THE Studio_API SHALL return the same document as the REST focus endpoint.
3. WHEN `studio_model_inspect` is called for model `operating_cash_valuation` with the `base` scenario, THE Studio_API SHALL return a result without a tool error.
4. WHEN `studio_model_diff` is called with the Pending_Revision, THE Studio_API SHALL return a result for model `operating_cash_valuation` with `before_etag` equal to the SHA-256 of the committed `model.json`.
5. WHEN `studio_thread_open` is called with a new round ID, THE Studio_API SHALL create a round with status `open` under `threads/<round_id>/`.
6. WHEN `studio_thread_save_notes` is called with `expected_etag` null, THE Studio_API SHALL store the Markdown under `threads/<round_id>/` and return its ETag.
7. WHEN `studio_thread_status` is called after notes are saved, THE Studio_API SHALL return the draft notes ETag that `studio_thread_save_notes` returned.
8. WHEN the round-trip in criteria 1 through 7 completes, THE Sandbox_Workspace SHALL contain Committed_Assets whose file bytes equal their bytes before the round-trip.
9. WHEN the round-trip in criteria 1 through 7 completes, THE Sandbox_Workspace SHALL contain new files only under `threads/<round_id>/` for the new round, plus the `.studio.lock` write-serialization sidecar.
10. WHEN the Contract_Suite runs, THE Contract_Suite SHALL leave `examples/workspace` and `examples/cache` unmodified.

### Requirement 5: Protocol Negotiation

**User Story:** As an MCP client author, I want predictable protocol negotiation, so that clients on supported spec versions connect reliably.

#### Acceptance Criteria

1. WHEN `initialize` offers protocol version `2025-03-26`, THE Studio_API SHALL negotiate `2025-03-26`.
2. WHEN `initialize` offers protocol version `2025-06-18`, THE Studio_API SHALL negotiate `2025-06-18`.
3. WHEN `initialize` offers an unsupported protocol version, THE Studio_API SHALL negotiate `2025-06-18`.
4. WHEN `initialize` succeeds, THE Studio_API SHALL return the capabilities `{"tools": {}}` and no `mcp-session-id` header.
5. WHEN a GET request is sent to the MCP_Endpoint with a Loopback_Authority Host, THE Studio_API SHALL return status 405 with an `Allow` header of `POST`.
6. IF a request carries an unsupported `MCP-Protocol-Version` header, THEN THE Studio_API SHALL return status 400 with JSON-RPC error code `-32600`.
