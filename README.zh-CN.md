# Research Studio

**面向基本面投资的 AI 协同研究工作台：让 AI 承担绝大部分调研与拆解重活，但人始终掌握核心判断与经营假设的理解权与控制权。**

[**免登录在线体验沙箱 →**](https://research-studio-856206696998.us-central1.run.app) *（预装 Anthropic `NASDAQ: ANT` 与 [**段永平 × 拼多多 `NASDAQ: PDD` 11 年观点沙盘 →**](https://research-studio-856206696998.us-central1.run.app/?project=pdd-duan-zh&surface=models)）* · **简体中文** | **[English](README.md)**

![Research Studio — 人掌控全局的基本面投研协同闭环](docs/assets/hero-overview.png)

---

## 核心理念

市面上很多金融 AI 开源项目偏向技术面指标、行情信号或量化回测。**Research Studio** 从**一级 / 基本面投资者**的视角出发。

做一家公司的长期基本面研究，本来就不追求小数点后几位的“伪精准”。真正重要的是：**把你对这家公司商业模式的判断与理念，清晰地投射到长期经营假设与因果拆解上**——并且一旦新证据出现，立刻知道它会对未来经营产生什么影响。

### 1. 解决“研究”与“经营假设”始终脱节的同步问题
真实投研中，两条线常常各走各的：一边看财报、写笔记、更新观点，另一边模型里的经营假设却还停留在上个季度。
- 在判断账本里记录你的核心观点、直觉怀疑、待查空白和明确的**认错条件**，直接挂到招股书/财报原文。
- 把每条关键经营假设绑定回对应的判断；研究早期还没法量化的竞争约束或风险，也可以先以虚线节点画进**因果机制图**。
- 当新证据与前提发生冲突或你修订了判断（`v1 → v2`），模型里受影响的经营假设会自动亮起预警。

### 2. 划清人机分工边界：AI 干绝大部分重活，但不让项目失控
用 AI 做深度研究最大的风险，不是它写错几个字，而是**项目脱离人的控制**——AI 生成了一堆模型和长报告，但人已经看不懂这些假设是怎么来的、业务是怎么拆解的；自己都不理解的模型，真金白银绝不敢用。

![像看代码 Diff 一样先审阅 AI 对估值模型的改动](docs/assets/sandbox-model-diff.gif)

Research Studio 明确划定了人机边界：
- **AI 负责绝大部分重活**：拉取公告数据、做业务拆解、跑压力测试、提出模型重构与反证提案。
- **人保留理解权与最终控制权**：AI 的每一轮产出都落在隔离审阅区，直接摊开**逐行公式 Diff**、**因果拆解链路**以及**同底表多情景估值影响**（例如将 Anthropic `$451.6B` 2030 前算力承诺下限写入模型，乐观情景仅变动 `-1.1%`、基准情景 `-5.5%`，但悲观情景估值直接下降 **`-62.4%` / `$32.67 → $12.30`**）。由你逐条采纳、反驳，或一键原子撤回。

### 3. 为长期基本面复利而建，而非盯盘
基本面研究不需要每天盯盘，但需要把跨季度的思考演变沉淀下来，持续追踪真正威胁核心前提的信号，并把全部资产以纯文本握在自己手里。
- **美股 / A 股 / 港股免费数据底座**：支持 SEC EDGAR、A 股与港股公告/行情离线缓存（Parquet + DuckDB）。
- **日常深度阅读与出图体验**：全站 **EN / 中文** 一键切换、**石灰岩 / 瑞士石墨**两套浅深色机构主题、3× 高清研报配图导出，所有研究文件均为纯文本 Git 资产。

| 认知判断账本与财报原文（石灰岩浅色） | 模型实验台与经营驱动（瑞士石墨深色） |
| :---: | :---: |
| ![认知账本与核心立场](docs/assets/beliefs-light.png) | ![模型实验台与瑞士石墨深色](docs/assets/models-acp-graphite-dark.png) |

**双层估值架构（Model 1 三表基本盘 × Model 2 人类期权定价）**：将财报可核验的经营拆解与主观情景概率、远期增量市场期权滑块显式隔离：

![Model 2 人类期权定价与直出投资决策台](docs/assets/option-pricing-desk.png)

---

## 60 秒本地体验（免 API Key）

仓库内置完整可运行的 **演示沙箱**，包含三套真实案例与离线多市场缓存：
- **段永平 × 拼多多（`pdd-duan-zh` / `NASDAQ: PDD`）**：完整梳理段永平 2015–2026 年 344 条雪球原话、访谈与 SEC H&H `13F-HR` 持仓演化，严格对账 PDD 截至 2026 Q3 的 SEC `6-K` 三表；内置 **9 层物理业务→会计收入经营因果图**（国内主站 / 多多买菜 / Temu 全托管与半托管）、全口径清盘净金融资产（`$69.31B` / `$47.01/ADS`，严格低于 `$70.95B` 净资产）、待审阅的 2027E 关税压测回合（`r01`：基准 `$111.43 → $108.38`）以及 **十年期 4000 SKU 线上 Costco 人类期权滑块台**（默认 `$85.13` 对比 12/10 收盘 `$87.46`，左拉担忧即翻绿 · [直达在线沙盘 →](https://research-studio-856206696998.us-central1.run.app/?project=pdd-duan-zh&surface=models)）。
- **Anthropic（`anthropic-ant-zh` / `anthropic-s1` / `NASDAQ: ANT`）**：中英双版上市后深度估值拆解，内置三情景估值（悲观 `$12.30` / 基准 `$86.64` / 乐观 `$183.26`）、人类期权定价层 Model 2（期权调整后公允价值 `$97.21` 对比 12/2 收盘 `$111.78` → 观望）与算力承诺压测 Diff。

```powershell
# 1. 同步 Python 3.12 环境（uv 会自动安装匹配版本）
uv sync

# 2. 构建前端工作台（Node 20+ 与 pnpm）
pnpm --dir apps/studio-web install --frozen-lockfile
pnpm --dir apps/studio-web run build

# 3. 启动演示沙箱（界面左下角支持一键重置）
uv run studio serve --demo --host 127.0.0.1 --port 8765
```

或使用 Docker 免本地 Python/Node 环境一键启动：

```bash
docker build -t research-studio . && docker run --rm -p 127.0.0.1:8765:8080 research-studio
```

浏览器打开 `http://127.0.0.1:8765/` 即可体验。

---

## 面向 AI Agent 与开发者（协议、架构与契约）

本节提供面向外部 AI Agent（**Kiro**、Claude Code、Codex、OpenCode、Gemini CLI）与开发者的完整接入契约与架构说明。

### Agent 协同接口速查

| 接口面 | 地址 / 入口 | 定位与安全边界 |
| --- | --- | --- |
| **本地回环 MCP** | `http://127.0.0.1:8765/mcp` | 无状态 MCP 服务（11 个工具），强制校验 loopback `Host`/`Origin`。Agent 仅可读取焦点/资产/运行临时测算，并通过隔离回合提交提案，禁止直接覆写主线账本。 |
| **本地 ACP 直连桥接** | `/api/v1/acp/*`（默认探测 `kiro-cli acp`） | 从底部焦点栏直接拉起本地 ACP Harness，自动注入运行中的 `/mcp` 地址与焦点上下文，并在面板内流式呈现工具调用与权限确认。云端托管模式（`STUDIO_DISABLE_ACP=1`）自动禁用。 |
| **无头 CLI** | `uv run studio <group> <cmd>` | 与 Web/MCP 共享同一 Python 服务层，支持 `data / project / focus / model / thread / handoff`。 |
| **云端交接包** | `GET /api/v1/projects/{pid}/handoff-pack` | 导出自包含 Markdown 上下文，供无本地盘权限的网页端深度研究工具使用。 |

**11 个 MCP 工具**：
`studio_status` · `studio_list_projects` · `studio_get_focus` · `studio_get_project` · `studio_read_asset` · `studio_thread_open` · `studio_thread_save_notes` · `studio_thread_submit_proposal` · `studio_thread_status` · `studio_model_inspect` · `studio_model_diff`

**标准协同步骤**：
1. 调 `studio_get_focus(pid)` 获取人类当前圈选的 `rs://` 焦点、活跃页边批注与关注指令；
2. 调 `studio_read_asset` 与 `studio_model_inspect` 读取一手来源、判断与临时情景推演；
3. 开启隔离回合（`studio_thread_open`）、写入调研草稿（`studio_thread_save_notes`）并提交结构化提案（`studio_thread_submit_proposal`）。

### 架构与工程保证
- **38 位 `Decimal` 确定性编译引擎**：严格隔离单位、币种、量纲与期间口径（`Q_flow / YTD_flow / run_rate / point_balance / commitment / USD/share`），避免不同口径混算。
- **草稿保存与求值分离**：早期怀疑与未完成模型随时可存，公式与引用诊断仅在求值时精确暴露。
- **三目录物理隔离**：本源码仓、个人纯文本 Git 研究库（`RESEARCH_WORKSPACE_DIR`）、非 Git 离线缓存（`RESEARCH_CACHE_DIR`）。
- **乐观锁与原子撤销**：写入采用 SHA-256 `If-Match` 校验，支持漂移检测与一键原子撤销。

### 常用命令与目录结构
- `packages/studio-core`：项目资产协议、确定性公式/因果图/弹性/沙盘 Diff 引擎、FastAPI + SSE + MCP/ACP 桥接与 CLI。
- `packages/data-engine`：美/A/港股免付费主备数据连接器、XBRL 归一化与 Parquet/DuckDB 缓存。
- `apps/studio-web`：中英双语 React 19 + TypeScript 工作台、原生 SVG/d3 金融图表与双色板主题。
- `.kiro/`：Kiro 架构约束（Steering）、自动校验钩子（Hooks）、MCP 主权契约规格（Specs）与回环 MCP 配置。
- `Dockerfile` & [docs/DEPLOY_CLOUD_RUN.md](docs/DEPLOY_CLOUD_RUN.md)：零密钥多阶段镜像与 Cloud Run 部署指南。

```powershell
# 连接个人研究库启动
$env:RESEARCH_WORKSPACE_DIR = '/path/to/your-research-workspace'
$env:RESEARCH_CACHE_DIR = '/path/to/your-research-cache'
uv run studio serve --host 127.0.0.1 --port 8765

# 校验公式、单位量纲与引用完整性
uv run studio --workspace-dir examples/workspace project check anthropic-s1

# 确定性模型推演 + 单因素弹性扫描
uv run studio --workspace-dir examples/workspace model run anthropic-s1 operating_cash_valuation --elasticity
```

详细架构契约见 [AGENTS.md](AGENTS.md) 与 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。可选免费 API Key 参考 `.env.example`。

---

隶属 [investment-ai-lab](https://github.com/AlphaMao1/investment-ai-lab) · 更多项目见 [github.com/AlphaMao1](https://github.com/AlphaMao1) · 基于 [MIT License](LICENSE) 开源。
