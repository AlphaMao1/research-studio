# Research Studio

面向个人基本面投研（A 股 / 美股 / 港股）的本地文件与 Git 原生研究工作台（类 HyperFrames Studio 形态，零内置大模型 API，支持外部 Agent 与人类研究者同源操作）。

## 仓库与目录布局
- `packages/data-engine`：多市场纯免费主备数据底座、量纲/期间标准化与 Parquet/DuckDB 按需缓存引擎
- `packages/studio-core`：研究项目三层协议（`base / research / models`）、声明式公式推演引擎、CLI 与本地 FastAPI 服务
- `apps/studio-web`：出版级视觉工作台前端（React 19 + TypeScript + Tailwind v4 + 原生 SVG/Visx 金融图表 + Lightweight Charts）
- `scripts/new-showcase.ps1`：内容创作专用 `showcase/*` 独立 `git worktree` 创建脚本

详细架构契约与多模型分工规范请先阅读 [AGENTS.md](AGENTS.md) 与 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## Stage 1 数据入口

```powershell
uv sync --python D:\Project\.python-runtime\cpython-3.12.12-windows-x86_64-none\python.exe --cache-dir D:\Project\.uv-cache
uv run studio data catalog
uv run studio data search 837023
uv run studio data fetch --dataset bars --instrument NVDA --start 2025-10-09 --end 2025-10-16
uv run studio data query --dataset bars --instrument NVDA --start 2025-10-09 --end 2025-10-16
uv run studio serve
```

本地 API 使用 `http://127.0.0.1:8765/api/v1/data`。请求格式见 [OpenAPI 契约](docs/openapi.v1.json)。缓存默认位于 `D:\Research_Cache`，可通过 `RESEARCH_CACHE_DIR`、`--cache-dir` 或兼容参数 `--data-home` 指定。

`query` 只读缓存。`fetch` 使用按窗口查询的免费来源，返回 `coverage`、`missing`、`provider_used` 和来源尝试结果。财务查询可指定 `section` 为 `quarterly`、`annual`、`half_year` 或 `ttm`。使用 `pit_mode=as_filed` 时传入 `as_of`，查询只选择有可核对披露时间的口径。东财港股三表摘要缺少可靠的披露版本时间，适用于 `latest` 查询。

`research-data query --input request.json --output result.json` 返回 `financial-data/2` JSON。旧的 `personal_advanced` profile 映射为 `personal_free`。公开演示使用 `free_demo`，数据清单和分片按 profile 隔离。

SEC 请求读取进程环境中的 `EDGAR_IDENTITY`。Tiingo、Finnhub 和 EIA 的连接状态可通过 `catalog` 查看。真实窗口验证见 [verify-research-studio](.cursor/skills/verify-research-studio/SKILL.md)。
