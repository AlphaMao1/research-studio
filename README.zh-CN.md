# Research Studio（简体中文）

**把动态因果估值模型、投资判断、财报原文和 AI 助手真正连在一起的开源投研工作台。**

[**免登录在线体验沙箱 →**](https://research-studio-856206696998.us-central1.run.app) *（预装刚上市的 Anthropic `NASDAQ: ANT` 真实估值项目）* · [English](README.md) | **简体中文**

![Research Studio — 动态估值模型、因果机制图、盈利拆解与二维敏感性矩阵](docs/assets/hero-model-lab.gif)

---

## 它和其他 AI 投研工具有什么根本区别？

市面上大多数 AI 金融工具，本质上是吐出一篇 2,000 字的聊天报告：数字口径混算、改完就忘、最后你还得回到 37 张表的脆弱 Excel 里重搭。**Research Studio** 把**活的经营估值模型与研究者自己的认知演化**放在正中央：

### 1. 看得见、拖得动的因果估值模型——直接与你的判断和财报原文绑定
拖动任意核心假设滑块，**每股内在价值、因果机制图、单因素弹性龙卷风、利润拆解瀑布图与二维敏感性热力图**实时联动重算。
- **定性风险也能直接画进模型**：研究早期还没法量化的竞争约束或算力承诺墙，先作为虚线定性节点挂在因果图上，不影响数值求解。
- **反证自动预警**：每条关键假设都能绑定到你的判断和财报原句；一旦新证据证伪了某条前提，估值模型里对应的假设卡会自动亮起预警。

### 2. 像看代码 Diff 一样审阅 AI 的模型改动——看清估值后果再决定
![同底表沙盘模型 Diff — 基准 -1.5% vs 悲观 -33.2%](docs/assets/sandbox-model-diff.gif)

让 AI 助手去深挖风险或重构模型公式时，它**绝不会直接覆盖你的文件和结论**，而是在隔离回合里提交提案，让你先看清：
- **逐行公式与结构变化**（新增假设、变动连线、改写的计算公式一目了然）；
- **同一份底表上的多情景估值影响**——例如把 Anthropic 招股书里 `$451.6B` 的 2030 前算力承诺下限量化进模型，基准情景几乎不动（`-1.5%`），悲观情景每股估值直接再跌 **`-33.2%`（`$15.50 → $10.35`）**；
- **逐条采纳 / 反驳 + 一键原子撤回**：满意就合入主线，后悔了随时无损退回。

### 3. 完整留存“我为什么这么看、后来为什么改了主意”
| 认知判断账本与财报原文（石灰岩浅色） | 模型实验台与实时协同面板（瑞士石墨深色） |
| :---: | :---: |
| ![认知账本与核心立场](docs/assets/beliefs-light.png) | ![模型实验台与瑞士石墨深色](docs/assets/models-acp-graphite-dark.png) |

- **不可变判断演变链（`v1 → v2`）**：记录核心判断、直觉怀疑、待查空白与“什么情况会证明我错了”，直接挂载招股书/年报原句，复盘时完整回溯认知变化。
- **开箱覆盖美股 / A 股 / 港股免费数据**：支持 SEC EDGAR、A 股与港股公告/行情离线缓存，预装 **Anthropic（`NASDAQ: ANT`）** 与 **澜起科技（`688008.SH`）** 两个真实案例。
- **为日常深度阅读与出图打磨**：中英双语一键切换、**石灰岩 / 瑞士石墨**两套浅深色机构主题、3× 高清研报配图导出，所有研究资产均以纯文本存在你自己的本地 Git 文件夹里。

---

## 60 秒本地启动（免 API Key）

```powershell
# 1. 同步 Python 环境（Python 3.12+ 与 uv）
uv sync

# 2. 构建前端界面（Node 20+ 与 pnpm）
pnpm --dir apps/studio-web install --frozen-lockfile
pnpm --dir apps/studio-web run build

# 3. 启动免 Key 演示沙箱（支持界面一键重置）
uv run studio serve --demo --host 127.0.0.1 --port 8765
```

浏览器打开 `http://127.0.0.1:8765/` 即可完整体验。

---

## 底层架构与外部 AI 助手接入（开发者 / 工程视角）

> **为什么不内置大模型 API / 聊天窗？** 财务计算、量纲口径与个人判断账本必须 100% 确定可审计；而深度推理和检索能力交给手头最强的外部 Agent Harness（Kiro、Claude Code、Codex、OpenCode 或云端深度研究）效果远胜在软件里再造一个简化聊天框。

### 连接个人研究库
```powershell
$env:RESEARCH_WORKSPACE_DIR = '/path/to/your-research-workspace'
$env:RESEARCH_CACHE_DIR = '/path/to/your-research-cache'
uv run studio serve --host 127.0.0.1 --port 8765
```

底部 **当前焦点栏** 支持三种协同方式：
1. **本地 ACP 实时直连**：自动探测本机 `kiro-cli acp`（同时兼容 Claude / Codex / OpenCode / Gemini CLI），会话自动注入当前运行的 `/mcp` 地址与焦点上下文，在右侧面板实时流式查看推演与工具调用。
2. **标准本地 MCP（`/mcp`，11 个无状态回环工具）**：在 Kiro（`.kiro/settings/mcp.json`）或任意 MCP 客户端配置 `http://127.0.0.1:8765/mcp` 即可接入。
3. **云端交接包**：一键导出自包含 Markdown 上下文，直接发给网页端深度研究工具。

### 仓库版图与常用命令
- **`packages/studio-core`**：三层纯文本 Git 资产协议、38 位 `Decimal` 确定性公式/因果图/弹性/沙盘 Diff 引擎、SHA-256 ETag 乐观锁 + SSE、本地 MCP/ACP 桥接与 `studio` CLI。
- **`packages/data-engine`**：美股/A股/港股纯免费主备数据底座、Parquet 分片 + 内存 DuckDB 离线缓存（显式 `fetch` 与零网络 `query` 严格隔离）。
- **`apps/studio-web`**：中英双语 React 19 + TypeScript 工作台、原生 SVG/d3 金融图表、因果 DAG、沙盘 Diff 与双色板主题。
- **`Dockerfile` & `docs/DEPLOY_CLOUD_RUN.md`**：零密钥容器镜像与 Google Cloud Run 部署指南。

```powershell
# 校验项目公式、单位量纲与引用完整性
uv run studio --workspace-dir examples/workspace project check anthropic-s1

# 确定性模型推演 + 单因素弹性扫描
uv run studio --workspace-dir examples/workspace model run anthropic-s1 operating_cash_valuation --elasticity

# 预览待审提案的同底表沙盘模型 Diff
uv run studio --workspace-dir examples/workspace model diff anthropic-s1 operating_cash_valuation --round r01_commitment_wall_stress_test --item it_model_commitment_floor --scenario commitment_overhang
```

详细架构契约见 [AGENTS.md](AGENTS.md) 与 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。可选免费 API Key（`EDGAR_IDENTITY` / `TIINGO_API_KEY` / `FRED_API_KEY` 等）参考 `.env.example`。

## 许可证

本项目采用 [MIT License](LICENSE) 开源。
