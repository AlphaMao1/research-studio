# Research Studio — 工程与多模型协作宪章 (AGENTS.md)

本仓库是个人基本面投研工作台 **Research Studio** 的唯一权威源码库。任何进入本仓库工作的 Agent 必须严格遵守以下边界与纪律。

## 1. 物理三仓隔离（严禁混装）
- **`D:\Project\research-studio`（本仓库 · 工具源码仓）**：仅存放 `packages/data-engine`、`packages/studio-core`、`apps/studio-web`、CLI、测试与架构契约。严禁将真实行情库、PDF 原件、一次性实验垃圾或个人持仓项目写入本目录。
- **`D:\Research_Workspace`（个人投研内容 Git 仓）**：存放用户的公司/行业/专题研究项目纯文本资产（`project.json`、`base/`、`research/`、`models/`）。
- **`D:\Research_Cache`（本地分层存储，不进 Git）**：
  - `D:\Research_Cache\market\`：按需拉取的可再生行情、标准财报与宏观序列 Parquet 分片及清单。
  - `D:\Research_Cache\library\`：按内容 SHA-256 寻址保存的披露 PDF、路演字幕、私人访谈原件（免清理保留区）。

## 2. Git 分支与版本铁律
- **`main` 主干**：只保留日常高频投研真正需要的核心底座、推演原语与高水准界面，保持整洁可随时构建。
- **阶段开发分支**：按 `feat/stage1-data-engine`、`feat/stage2-studio-core`、`feat/stage3-studio-web` 独立分支推进，通过验证与代码审查后合入 `main`。
- **内容渠道隔离（`showcase/*`）**：为小红书/公众号/视频专门制作的演示界面、临时动效或单次展示功能，一律使用 `scripts/new-showcase.ps1` 创建独立的 `git worktree`（分支名 `showcase/<YYYYMMDD>-<topic>`），发布后打 Tag 留档，绝不直接污染 `main`。
- 未经用户明确指令，禁止擅自 `git push` 到远端或执行 `git reset --hard` / `git clean -fd`。

## 3. 多模型分工契约
- **Codex CLI · `gpt-6.2-astra` (`max`)**：负责架构与协议审阅挑刺，以及在实现遇到复杂瓶颈或边界难题时介入攻坚；其建议由 Antigravity 按个人单机场景筛选采纳。
- **Codex CLI · `gpt-6.2-sol` (`max`)**：主力负责后端与命令行包实现（`packages/data-engine`、`packages/studio-core`、CLI、薄 FastAPI 服务，默认直接启用 `max` 档）及运行隔离环境下的项目验证 Skill（`.cursor/skills/verify-research-studio/`）。**严禁触碰 `apps/studio-web` 前端源码，严禁生成 HTML/TSX 拼装脚本。**
- **Antigravity**：负责全局架构把关、**亲自设计与实现 `apps/studio-web` 组件化设计系统与工作台**（遵循 `apps/studio-web/DESIGN.md`、`modern-web-guidance` 与 VibeDesign 交互/排版/动效规范，基于 `react-aria-components` 构建可复用原子组件，采用 Strato 复合式 API 风格的原生 SVG/`d3` 出版级金融图表与定制 `Lightweight Charts`，**禁用 ECharts 与 PineTS**），并对 `Sol max` 每阶段交付执行**最终代码审查（Code Review）**。

## 4. 反过度防御与反形式主义硬约束（后端必读）
1. **禁止业务层合规式拦截**：投研的核心是在不完全信息下形成合理工作假设与明确倾向。草稿保存与项目加载**绝不拦截**未填完的口径、主观假设、低置信度判断或暂时算不通的公式；仅在执行数值计算（`run`）且存在量纲冲突/除零/缺期时返回结构化单元格级诊断（`null + reason` / `diagnostics`）。
2. **禁止堆砌无意义验证回执**：单元测试统一放在 `tests/` 下由 `pytest` 秒级运行；验证 Skill 运行于临时隔离目录（`TEMP` 或指定隔离路径），验证完毕清理临时服务进程，**严禁在 `docs/` 或仓库根目录堆砌 `validation/run-*`、`delivery-receipt.json` 等形式主义回执垃圾**。
3. **本机硬件与环境约束**：
   - 本机 C/D 共用 NVMe SSD（曾有 WHEA A330 历史），严禁全盘递归扫描、严禁高并发无节制磁盘读写、严禁使用单体膨胀 SQLite 存储原始 API 响应快照。
   - Python 环境与缓存统一优先使用 D 盘（`D:\Project\.python-runtime` 与 `D:\Project\.uv-cache`）。
   - **严禁调用或配置 Magpie**。
