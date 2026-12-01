# Research Studio（简体中文）

**零内置 AI 聊天窗的本地文件与 Git 原生基本面投研工作台。**

[English](README.md) | **简体中文**

面向个人基本面投研（美股 / A 股 / 港股 + 一二级行业博弈）的本地文件与 Git 原生研究工作台。采用类 HyperFrames Studio 的人机共用工作区范式：**零内置大模型 API / 聊天窗**，外部 Agent（Kiro / Claude Code / Codex 或任意 MCP 客户端）通过同一套无状态本地 MCP（`/mcp`）与 CLI 读写研究上下文并提交**沙箱提案**，人类研究者在本地 Web 工作台审阅一手证据、预览模型结构与数值 Diff、拨动确定性经营假设并完成独立研究定稿。

## 一键启动免 Key 演示沙箱（60 秒体验）

仓库已内置开箱即用的示例研究库（`examples/workspace`）与离线行情缓存（`examples/cache`），包含美股上市后最新旗舰案例 **`anthropic-s1`**（基于 Anthropic 2026-11-19 最终招股书 `424B4`、11-25 `8-K` 及纳斯达克 `ANT` 首周真实交易：`$83` 发行价破发争论、前九月 `$332.4` 亿收入与 `85.7%` 客户交付毛利率、Q3 `$50` 亿短期高价算力冲击、`$2,324` 亿备考现金与 `$9,009` 亿长期算力承诺墙）及 A 股案例 **`sh688008-montage`**（澜起科技）：

```powershell
# 1. 同步 Python 环境
uv sync

# 2. 构建前端静态产物
pnpm --dir apps/studio-web install --frozen-lockfile
pnpm --dir apps/studio-web run build

# 3. 启动演示沙箱（免 API Key，支持前端一键重置沙箱与 EN/中 实时切换）
uv run studio serve --demo --host 127.0.0.1 --port 8765
```

浏览器打开 `http://127.0.0.1:8765/` 即可进入工作台。

## 仓库与目录版图

- **`packages/data-engine`**：多市场纯免费主备数据底座（FTShare、BaoStock、东财/新浪、巨潮、SEC EDGAR XBRL、披露易，以及可选零付费注册源 Tiingo / Finnhub / FRED / EIA）、量纲与期间对齐、Parquet 分片 + 内存 DuckDB 缓存引擎。
- **`packages/studio-core`**：研究项目资产协议（`base / ledger / models / research / threads`）、带单位与 `measure_kind` 口径校验的确定性 `Decimal` 公式引擎、因果 DAG 与单因素弹性龙卷风、沙箱模型 Diff 与原子撤销、乐观锁（SHA-256 ETag）+ SSE 推送、本地 Loopback MCP 服务与 `studio` CLI。
- **`apps/studio-web`**：中英双语出版级视觉工作台（React 19 + TypeScript + Vite 6 + Tailwind v4 + 原生 SVG/d3 金融图表 + Lightweight Charts + 3× 高清配图导出）。
- **`examples/`**：内置旗舰演示项目与离线多市场缓存。
- **`Dockerfile` & `docs/DEPLOY_CLOUD_RUN.md`**：零密钥多阶段容器镜像与 Google Cloud Run 一键部署指南。

详细架构契约见 [AGENTS.md](AGENTS.md) 与 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 连接个人研究库启动

```powershell
$env:RESEARCH_WORKSPACE_DIR = 'D:\Research_Workspace'
$env:RESEARCH_CACHE_DIR = 'D:\Research_Cache'
uv run studio serve --host 127.0.0.1 --port 8765
```

前端热更新开发模式可在另一终端运行 `pnpm --dir apps/studio-web run dev`（默认 `http://127.0.0.1:5175`，自动代理 `/api` 至 `8765`）。

## 外部 Agent / CLI 常用命令

```powershell
# 多市场数据底座（显式拉取 fetch 与零网络查询 query 严格分离）
uv run studio data catalog
uv run studio data fetch --dataset bars --instrument 688008.SH --start 2025-01-01 --end 2026-11-19
uv run studio data query --dataset facts --section quarterly --instrument 688008.SH

# 研究项目检查、确定性推演与沙箱 Diff
uv run studio --workspace-dir examples/workspace project list
uv run studio --workspace-dir examples/workspace project check anthropic-s1
uv run studio --workspace-dir examples/workspace model run anthropic-s1 operating_cash_valuation --elasticity
uv run studio --workspace-dir examples/workspace model diff anthropic-s1 operating_cash_valuation --round r01_commitment_wall_stress_test --item it_model_commitment_floor --scenario commitment_overhang
```

## 可选免费注册 API Key 配置

复制 `.env.example` 为 `.env`（已被 `.gitignore` 排除），填入后自动启用更高配额主源（未填时自动降级至免 Key 备用链路）：
- `EDGAR_IDENTITY`：美股 SEC EDGAR 合规标识（格式：`Your Name your@email.com`）
- `TIINGO_API_KEY` / `FINNHUB_API_KEY` / `FRED_API_KEY` / `EIA_API_KEY` / `BLS_API_KEY`

## 许可证

本项目采用 [MIT License](LICENSE) 开源。
