# Research Studio — 阶段交接档案 (handoff.current.md)

> 更新时间：2026-11-20  
> 当前版本：`main` @ `fc97ac8`（Stage A 双向认知主权工作台 + Stage B 经营机制图谱与结构演化均已完成并本地合并）

---

## 1. 物理三仓与协同注册状态

- **源码仓**：`D:\Project\research-studio`（`main` @ `fc97ac8`，`feat/stage4a-bidirectional-studio` 与 `feat/stage4b-mechanism-models` 均已 `--no-ff` 本地合并，未推送远端）
- **投研内容仓**：`D:\Research_Workspace`（两项真实项目：`sh688008-montage` 澜起科技已补齐 Stage A 认知判断/演变链/页边批注/探索提案与 Stage B 判断绑定及定性骨架；`ai-cloud-pricing-game` 保持旧版结构零回归兼容）
- **本地缓存仓**：`D:\Research_Cache`（非 Git；行情 Parquet/DuckDB、原件库 `library/`、运行时状态 `studio-runtime/focus/` 与 `studio-runtime/undo/` 严格隔离于 Git 内容仓之外）
- **MCP 注册**：`C:\Users\lenovo\.gemini\config\mcp_config.json` 已接入 `"research-studio": {"url": "http://127.0.0.1:8765/mcp"}`（仅本机回环访问，零反代风险，严禁子进程包裹 `agy acp`）
- **领域 Skill 同步**：`D:\AI_Skills\research-studio-agent\` 已建档注册于 `D:\AI_Skills\skills.manifest.json` 并通过 junction 同步至 Codex；与 `.agents/skills/research-studio-agent/SKILL.md` 保持 Stage B 11 工具与模型重构协议一致

---

## 2. 已落地的完整能力（Stage A + Stage B）

### Stage A：人类认知主权与双向探索审阅底座 (`4be1cf1`)
- **认知总账 (`ledger/beliefs/*`) 与页边批注 (`ledger/annotations/*`)**：围绕“我怎么想”（`my_call` 我的判断 / `hunch` 我的怀疑 / `open_question` 待补空白）与客观证据状态（`verified` / `partial` / `contested` / `unverified`）正交建模；单向不可变 `supersedes` 演变链保留历史认知迭代。通用资产接口对 `ledger/*` 与 `threads/*` 返回 `403`，严守人类认知主权。
- **实时协同焦点 (`studio-runtime/focus/*`) 与对称深链 (`rs://<slug>/<kind>/<id>#...`)**：前端底栏支持钉选对象、附加关注句、一键复制协同口令或导出云端交接包（`studio handoff pack`）。
- **隔离探索回合 (`threads/<rid>/`)、选择性审阅与原子撤销**：外部 Agent 仅写入隔离草稿并提交原子提案；人类逐项选择「采纳 / 忽略 / 不同意追问」（支持亲笔改写与反驳转活跃批注），经单把外层 `.studio.lock` + 三态 `base_etags` + 预写前像快照合入，支持校验后像 ETag 的原子撤销。
- **Stateless Streamable HTTP MCP (`/mcp`) ≡ `studio` CLI ≡ REST + SSE**：`LocalMcpMiddleware` 校验 loopback `Host`/`Origin`，提供 11 个只读 + 隔离草稿工具，零主工作区直写工具；`data-engine` 与 `studio-core` 入口自动幂等加载仓库根 `.env`（不覆盖系统环境变量）。

### Stage B：经营因果机制图、活假设双向驱动与结构重构沙盘 (`fc97ac8`)
- **清洁多期分支与逐期拓扑排序**：`model.json` 支持可选 `actuals`、`forecast`、`period_expressions`（优先级 `period_expressions[p] > actuals > forecast > expression`），按期执行拓扑排序（允许实绩期与预测期因果方向合法反转），隔离 `cum_sum` 节点级缓存，并支持混合周期瀑布图（`kind: "sum" | "product" | "mixed"`）。
- **定性因果骨架 (`kind: "qualitative"`)**：研究早期可直接在模型中建立尚未量化的变量/风险骨架（支持 `depends_on`、`affects`、`mechanism`、`open_question`、`belief_refs`），不阻塞数值计算、情景对比、快照冻结与文稿内嵌。
- **研究 ↔ 模型双向驱动**：
  - **研究 → 模型 (`belief_alerts`)**：容错懒加载账本索引，对关联判断已修订（含最新链端）、存疑反证、缺失、损坏或待查自动在假设卡与因果图上预警。
  - **模型 → 研究 (`elasticity` / 单因素区间影响)**：内部 `Decimal` 精度与非单调 `max - min` 波动幅度扫描，结合证据强度识别高影响脆弱假设，一键钉选并发起针对性核验。
- **模型结构重构沙盘 (`diff_model`) 与统一审阅 (`propose_model_revision`)**：
  - `POST /api/v1/projects/{pid}/models/{mid}/diff`、`studio model diff`、`studio_model_diff` 在单次持锁捕获的同一份底表快照上计算结构变更、受影响情景（区分本次移除、原已失效、单位/量级变化）与同数据结果差异。
  - 第 9 种原子提案操作 `propose_model_revision` 复用 Stage A 的 `base_etags`、人工覆盖与整批原子撤销；前端在「模型」顶栏与「探索」提案卡均提供交互式沙盘对比，且支持假设逻辑与定性骨架的内联编辑。

---

## 3. 验证基线与数据通道状态

- **后端**：`uv run ruff check .` 全清；`uv run pytest -q` **110 passed, 0 warnings**（覆盖旧引擎 + Stage A + Stage B）。
- **前端**：`npm --prefix D:\Project\research-studio\apps\studio-web run build`（`tsc -b && vite build`）**0 errors**；两轮独立临时实例实机明/暗双主题浏览器 E2E 验证通过（0 控制台错误、0 意外失败请求）。
- **数据源**：Windows User 环境变量已配 `EDGAR_IDENTITY`、`FRED_API_KEY`、`TIINGO_API_KEY`；亦支持在 `D:\Project\research-studio\.env` 追加可选增强源（`FINNHUB_API_KEY`、`EIA_API_KEY`），重启服务自动生效。

---

## 4. 本地启动命令

```powershell
$env:UV_CACHE_DIR = 'D:\Project\.uv-cache'
$env:RESEARCH_CACHE_DIR = 'D:\Research_Cache'
$env:RESEARCH_WORKSPACE_DIR = 'D:\Research_Workspace'
uv --directory D:\Project\research-studio run studio serve --host 127.0.0.1 --port 8765 --cache-dir D:\Research_Cache --workspace-dir D:\Research_Workspace
```

启动后访问 `http://127.0.0.1:8765` 使用界面，Antigravity / Codex / Claude Code 可直接通过 `http://127.0.0.1:8765/mcp` 协同读写焦点、运行模型洞察/沙盘 Diff 与提交隔离探索提案。
