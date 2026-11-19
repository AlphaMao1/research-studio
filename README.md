# Research Studio

面向个人基本面投研（A 股 / 美股 / 港股 + 一二级行业博弈）的本地文件与 Git 原生研究工作台。采用类 HyperFrames Studio 的人机共用工作区范式：**零内置大模型 API / 聊天窗**，外部 Agent（Antigravity / Codex CLI / Claude Code）通过同一套 CLI 与磁盘文件读写资产，人类研究者在本地 Web 工作台审阅证据、拨动经营假设并完成独立研究定稿。

## 仓库与目录版图

- **工具主仓（本仓库 `D:\Project\research-studio`）**
  - `packages/data-engine`：多市场纯免费主备数据底座（FTShare `v1` 免费接口、BaoStock、东财/新浪、巨潮、SEC EDGAR XBRL、披露易，以及可选零付费注册源 Tiingo / Finnhub / FRED / EIA）、量纲与期间对齐、Parquet 分片 + 内存 DuckDB 缓存引擎。
  - `packages/studio-core`：研究项目三层协议（`base / research / models`）、带单位与量纲校验的确定性公式引擎、乐观锁（SHA-256 ETag）+ SSE 磁盘变更推送、`studio` CLI 与本地 FastAPI 服务。
  - `apps/studio-web`：出版级视觉工作台前端（React 19 + TypeScript + Vite 6 + Tailwind v4 + 原生 SVG/d3-scale 金融图表 + Lightweight Charts + 3x 高清配图导出）。
  - `.agents/skills/research-studio-agent/SKILL.md`：供外部 Agent 直接加载的项目协作与建模操作手册。
  - `scripts/new-showcase.ps1`：内容创作与演示专用 `showcase/*` 独立 `git worktree` 创建脚本，彻底隔离演示分支与核心主干。
- **研究内容仓（`D:\Research_Workspace`，独立 Git 仓库）**：存放按项目隔离的纯文本研究资产（`projects/<slug>/{project.json, base/, research/, models/}`）。
- **本地市场与原件缓存（`D:\Research_Cache`，不入 Git）**：存放按需拉取的 Parquet 行情/财务分片与 SHA-256 寻址的公告 PDF 原件。

详细架构契约与多模型分工规范见 [AGENTS.md](AGENTS.md) 与 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 一键启动本地工作台

```powershell
# 1. 同步 Python 环境（仅首次或依赖变更时）
uv sync --python D:\Project\.python-runtime\cpython-3.12.12-windows-x86_64-none\python.exe --cache-dir D:\Project\.uv-cache

# 2. 构建前端静态产物（仅首次或前端改动后）
pnpm --dir apps/studio-web run build

# 3. 启动本地工作台（同时承载 API 与 Web 界面）
$env:RESEARCH_WORKSPACE_DIR = 'D:\Research_Workspace'
$env:RESEARCH_CACHE_DIR = 'D:\Research_Cache'
uv run studio serve --host 127.0.0.1 --port 8765
```

浏览器打开 `http://127.0.0.1:8765/` 即可进入工作台。前端开发热更新模式可在另一终端运行 `pnpm --dir apps/studio-web run dev`（默认 `http://127.0.0.1:5175`，自动代理 `/api` 至 `8765`）。

## 外部 Agent / CLI 常用命令

```powershell
# 多市场数据底座（显式拉取 fetch 与零网络查询 query 严格分离）
uv run studio data catalog
uv run studio data fetch --dataset bars --instrument 688008.SH --start 2025-01-01 --end 2026-11-19
uv run studio data query --dataset facts --section quarterly --instrument 688008.SH

# 研究项目与三类平级工作面操作
uv run studio project list
uv run studio project show sh688008-montage
uv run studio project check sh688008-montage
uv run studio model run sh688008-montage interconnect_bridge --scenario bull_ai_rack --waterfall forecast_2026_rev_bridge
uv run studio model compare sh688008-montage interconnect_bridge base bull_ai_rack stress_cross_quarter_delay
uv run studio model pin sh688008-montage interconnect_bridge snap_q4_review --scenario base
```

## 可选免费注册 API Key 配置

复制 `.env.example` 为 `.env`（已被 `.gitignore` 排除），注册后填入即可自动启用更高配额主源（未填时系统自动降级至免 Key 备用链路，不中断使用）：
- `EDGAR_IDENTITY`：美股 SEC EDGAR 合规标识（格式：`Your Name your@email.com`）
- `TIINGO_API_KEY`：美股长期复权日线与分红拆股主源
- `FINNHUB_API_KEY`：美股基础报价与一致预期免费源
- `FRED_API_KEY` / `EIA_API_KEY` / `BLS_API_KEY`：宏观利率、通胀与能源高频序列

## 内容创作与演示隔离（防止污染主干）

需要为小红书或视频录制临时展示功能时，切勿直接在 `main` 分支堆叠实验代码：

```powershell
pwsh scripts/new-showcase.ps1 xhs-demo-202611
```

该脚本会在同级目录创建独立的 `showcase/xhs-demo-202611` worktree，拍完内容后随时清理，保持 `main` 永远干净可控。
