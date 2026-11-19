# Research Studio

面向个人基本面投研（A 股 / 美股 / 港股）的本地文件与 Git 原生研究工作台（类 HyperFrames Studio 形态，零内置大模型 API，支持外部 Agent 与人类研究者同源操作）。

## 仓库与目录布局
- `packages/data-engine`：多市场纯免费主备数据底座、量纲/期间标准化与 Parquet/DuckDB 按需缓存引擎
- `packages/studio-core`：研究项目三层协议（`base / research / models`）、声明式公式推演引擎、CLI 与本地 FastAPI 服务
- `apps/studio-web`：出版级视觉工作台前端（React 19 + TypeScript + Tailwind v4 + 原生 SVG/Visx 金融图表 + Lightweight Charts）
- `scripts/new-showcase.ps1`：内容创作专用 `showcase/*` 独立 `git worktree` 创建脚本

详细架构契约与多模型分工规范请先阅读 [AGENTS.md](AGENTS.md) 与 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。
