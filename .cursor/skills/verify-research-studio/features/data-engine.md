# Data engine

Fetch a bounded financial-data window, query the resulting cache, and retrieve original disclosures.

## Sub-features

- Instruments. Resolve historical Beijing codes and display trading and issuer identities.
- Bars. Retrieve real OHLCV and apply verified overlapping forward-adjustment factors.
- Facts. Query source facts with PIT, period, and currency semantics.
- Filings. List official disclosures and store original bytes by SHA-256.
- Compatibility. Read the same cache from the financial-data/2 CLI.

## How to get to it (user POV)

- Run uv run studio data catalog or uv run studio data search 837023.
- Use studio data fetch and studio data query or HTTP POST /api/v1/data/fetch and /api/v1/data/query.
- Use studio data filings and studio data download-filing or HTTP POST /api/v1/data/filings/list and /api/v1/data/filings/cache.
- Use research-data query --input - --data-home <path> --profile personal_advanced for the legacy JSON envelope.

## Driving it with CLI and HTTP

Preconditions: the workspace is installed, the network is reachable, and EDGAR_IDENTITY is available for SEC.

- Run uv run python .cursor/skills/verify-research-studio/verify_data.py. Read the doctor check and per-case results.
- The helper checks overlapping forward-adjustment windows for 688008.SH, the 837023 to 920123 code cutover, NVDA without Tiingo, Tencent in HKD and CNY, 00016.HK's non-calendar semi-annual H2, TTM and missing quarters, plus CNInfo/HKEXnews/SEC original filing digests.
- It reads rows from both processes, hashes downloaded originals and active Parquet partitions, checks for persistent DuckDB files, and checks cleanup.

## Gotchas

- A provider entry marked configured reflects local setup. Read the returned attempts for actual route selection.
- Query reads cache only. Use fetch explicitly to populate another window.
- Earnings restatements and quotations have different timestamps and financial statement currencies can differ from trading currencies.
- Upstream access failures surface as a failed case with the recorded request window and provider status.
