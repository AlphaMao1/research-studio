# Research Studio — Stage A 冻结技术契约（v1.1 · 经 `gpt-6.2-astra max` 审阅校准）

> 分支：`feat/stage4a-bidirectional-studio`  
> 上位架构依据：[bidirectional-agent-studio-architecture-study.md](../../docs/bidirectional-agent-studio-architecture-study.md)、[ARCHITECTURE.md](ARCHITECTURE.md)、[AGENTS.md](../AGENTS.md)  
> 范围边界：**仅覆盖 Stage A（双向认知底座 + MCP/CLI 安全总线 + `.env` 自动加载）**；模型结构演化与因果机制图留待 Stage B。

---

## 一、核心原则与主权边界（不可违背）

1. **人类认知主权与写权限分离**：
   - `ledger/beliefs/*`（人类判断/怀疑/空白及演变链）与 `ledger/annotations/*`（人类页边随手批注）是第一主权资产。
   - **资产识别与写权限分离**：`workspace.py` 扩展识别 `ledger/*` 与 `threads/*`，但通用资产写删入口（`PUT/DELETE /api/v1/projects/{pid}/assets/{aid}`、`studio asset put/delete`）对 `ledger/*` 与 `threads/*` **一律只读拒绝（HTTP `403` / `asset_managed_endpoint_required`）**，防止绕过审阅或主权边界。
   - 人类判断与批注只能经专用人类端点（`/beliefs`、`/annotations`）或在 `review` 审阅时经人工显式确认写入；Agent 经专用探索入口（`/threads/{rid}/notes`、`/threads/{rid}/proposal` 及对应 MCP 工具）写入探索草稿与提案，且须校验预期 ETag。
2. **单对象独立文件 + 单向不可变链边**：
   - 沿用 `ARCHITECTURE.md` 单对象单文件铁律；每条判断、每条批注、每个探索回合均独立成文件。
   - **判断演变链只存 `supersedes`**：`revise` 不改写旧判断文件，仅在项目锁内验证前驱仍是当前链尾（未被其他判断 `supersedes`）且新 `belief_id` 不存在，原子新建一条判断（保留旧判断原有 `kind`）。查询与列表响应自动派生 `superseded_by` 与 `is_revised`。普通更新禁止改 `supersedes` 链边，已入链条目禁止删除。
3. **运行态与 Git 仓物理隔离**：
   - 易变的实时焦点 `focus` 与审阅前像快照 `undo` 统一写入 `<cache_dir>/studio-runtime/`，**绝不写入 `D:\Research_Workspace`**。
4. **Skill 上下文自动触发，零 GUI 下拉选单**：
   - 工作台不内置具体投研方法论，也不设 Skill 下拉框；仅向外部 Agent 暴露实时焦点、人类主权状态与已查来源防重索引，由官方外部 Agent（Antigravity / Codex / Claude Code）按语义上下文自主触发 `D:\AI_Skills\` 领域 Skill。
5. **账号安全红线**：
   - 本阶段仅暴露本地 **无状态 Streamable HTTP MCP (`/mcp`) ≡ CLI ≡ HTTP + SSE**，**严禁子进程包装 `agy acp`**。
6. **反过度防御**：
   - 草稿保存、判断新建与提案提交不拦截未填完的字段或主观假设；仅执行路径安全、主权写权限、ETag/基线漂移与单文件原子写校验。

---

## 二、L0 文件协议增量扩展（100% 向后兼容）

### 2.1 `D:\Research_Workspace\projects\<slug>\` 新增目录

打开既有旧项目（不含 `ledger/`、`threads/`）后工作树零变动；`show_project` 保留原 `project/assets/diagnostics`、原有 `project.json.stance` 及原 4 组 `project/base/research/models`，新增 `ledger: []` 与 `threads: []` 两组。

```text
<project_slug>/
├── ledger/
│   ├── beliefs/<belief_id>.json          # asset kind: "belief" (JSON)
│   └── annotations/<annotation_id>.json  # asset kind: "annotation" (JSON)
└── threads/
    └── <round_id>/
        ├── thread.json                   # asset kind: "thread" (JSON)
        ├── notes.md                      # asset kind: "thread_notes" (Markdown UTF-8 编解码！)
        └── proposal.json                 # asset kind: "proposal" (JSON)
```

- **路径与解析收口**：
  - `ASSET_PATTERNS`、`Project.ids()`、`events.py` 目录过滤与 `show_project` 分组同步覆盖 `ledger` 与 `threads`；
  - `thread_notes`（`threads/<rid>/notes.md`）显式复用 Markdown 文本编解码，不走 JSON；
  - `asset_for_file` 中 `.meta.json → .csv` 的折叠严格限定在 `(?:base|research)/tables/`。

#### (1) `ledger/beliefs/<belief_id>.json`
```json
{
  "belief_id": "b_signoff_timing",
  "title": "Q4 收入环比波动主要源于跨季签收节奏而非云厂砍单",
  "kind": "my_call",
  "statement": "核心判断正文（人类主权，仅人类界面或审阅亲笔确认后写入）",
  "reasoning": "合同负债与存货备货同步抬升，互连毛利率仍稳在 61% 以上。",
  "falsifier": "若连续两季合同负债与存货同步回落，或互连毛利率跌破 58%，则证伪。",
  "conviction": "high",
  "evidence_status": "partial",
  "source_refs": ["ir_2026_signoff#delivery_cadence"],
  "linked_targets": [
    "rs://sh688008-montage/model/interconnect_bridge#assumption=q4_signoff_slip_pct"
  ],
  "supersedes": null,
  "revision_note": null,
  "origin_thread_id": null,
  "created_at": "2026-11-20T02:00:00+00:00",
  "updated_at": "2026-11-20T02:00:00+00:00"
}
```
- 落盘 `kind` 枚举：`"my_call"`（我的判断/押注）| `"hunch"`（我的怀疑/直觉）| `"open_question"`（待补空白）。
- 派生字段（API/CLI 返回，不落盘冗余）：`superseded_by: str | None`、`is_revised: bool`（由同项目所有 belief 的 `supersedes` 边确定性派生）。
- 客观证据副轴 `evidence_status`：`"verified"` | `"partial"` | `"contested"` | `"unverified"`。
- `conviction` 可选：`"high"` | `"medium"` | `"low"` | `null`。

#### (2) `ledger/annotations/<annotation_id>.json`
```json
{
  "annotation_id": "ann_20261120_a1b2",
  "target_uri": "rs://sh688008-montage/model/interconnect_bridge#assumption=retimer_shipments_2026",
  "target_label": "2026E AI 运力芯片出货量",
  "quote": "8 卡 AI 服务器单机标配 8–16 颗 Retimer",
  "body": "这里把 Retimer 和 MRCD 混在一条出货假设里太粗了，需核实北美云厂 AEC 铜缆对板级 Retimer 的真实替代率。",
  "intent": "challenge",
  "status": "active",
  "addressed_by_thread": null,
  "response_summary": null,
  "created_at": "2026-11-20T02:10:00+00:00",
  "updated_at": "2026-11-20T02:10:00+00:00"
}
```
- `intent`：`"question"` | `"challenge"` | `"note"` | `"todo"`
- `status`：`"active"` | `"addressed"` | `"resolved"`（Agent 经 `address_annotation` 审阅采纳后仅标 `addressed` 并记 `response_summary`；最终 `resolved` 始终由人类点击决定）。

#### (3) `threads/<round_id>/thread.json` & `proposal.json`
- `thread.json`（服务端维护状态与指针，外部 Agent 不直接写该文件）：
  - `round_id`（合法 identifier）
  - `title`、`question`
  - `relation_kind`：`"opens"` | `"supports"` | `"drills_into"` | `"challenges"`
  - `parent_uris`：`list[str]`
  - `status`：收敛为 4 态 `"open"` | `"ready_for_review"` | `"reviewed"` | `"archived"`（全采纳/部分采纳/全拒或反驳均从条目计数派生，全数拒绝或反驳后亦正常进入 `reviewed`）。
  - `owner_agent`：`str | None`
  - `promote_history`：`list[dict]`（按时间记录已执行的 `promote_id`、`timestamp`、`item_ids`、`undone: bool`）
  - `last_promote_id`：`str | None`（当前最近一次未撤销的成功批次 ID）
  - `created_at`、`updated_at`
- `proposal.json`：
  - `round_id`、`summary`
  - `base_etags`：`dict[str, str | None]`（按目标 `aid` 记录 Agent 实际读取或明确声明创建时的基线；**严格三态区分**：
    - 缺键：该目标未声明基线（允许存草稿，但针对已有目标的修改若未提供基线，除非人工显式 `force=true`，审阅时返回 `412` 防静默覆盖）；
    - 显式 `null`：声明目标必须尚不存在（若盘上已存在则 `412`）；
    - 哈希字符串：声明目标当前盘面 ETag 必须精确匹配（表沿用 CSV+meta 组合 ETag）。）
  - `items[]`：每项含稳定 `item_id`、`op`、`title`、`summary`、`payload`、`status`（`"pending" | "accepted" | "rejected" | "rebutted"`）、`decision_at`、`rebuttal_annotation_id`、`applied_promote_id`。**已决定项冻结**，后续再提案须使用新 `item_id`（旧已决定项原样保留不可篡改）。
  - **严格定义 8 种原子提案操作 `op` 及人工确认效果**：
    1. `add_source`：新增 `base/sources/<source_id>.json`，或向已有 `source_id` **仅追加新 `anchor_id`**。**主权保护**：禁止静默修改或覆盖已有 `anchor_id` 的引文/位置，禁止静默篡改已有来源的 `library_sha256` 或 `url`（换原件或改既有引文须用新 ID，或人类显式 `force`）。
    2. `upsert_document`：新增或更新 `research/<doc_slug>.md`（`mode: "replace" | "append"`）。
    3. `upsert_table`：新增或更新 `research/tables/<table_id>.{csv,meta.json}`。
    4. `upsert_chart`：新增或更新 `research/charts/<chart_id>.json`。
    5. `attach_evidence_to_belief`：向已有 `belief_id` 去重追加 `source_refs`，并应用人类确认的 `evidence_status`（**绝不修改人类 `statement`**）。
    6. `challenge_belief`：针对已有 `belief_id` 记录反证与质疑（附 `counter_evidence`、`source_refs`、`suggested_statement`）。采纳默认先标 `evidence_status="contested"` 并追加反证来源；**仅当人类在 `human_override` 中显式提交亲笔确认的 `revise: true` + `new_belief_id` + `statement` 时，才额外沿单向 `supersedes` 链创建新判断**。
    7. `propose_belief`：创建一条新 `belief`（默认允许人类经 `human_override` 改写成自己的 `title`/`statement`/`kind`/`reasoning`/`falsifier` 后落盘）。
    8. `address_annotation`：将指定 `annotation_id` 标记为 `addressed`，写入 `addressed_by_thread` 与 `response_summary`（不直接关闭为 `resolved`）。

### 2.2 `<cache_dir>/studio-runtime/`（非 Git 运行态）

```text
<cache_dir>/studio-runtime/
├── focus/<project_slug>.json                 # 实时焦点（active_surface, active_target, pinned_refs[], user_note, focus_seq, updated_at）
└── undo/<project_slug>/<promote_id>.json     # 审阅前像快照（覆盖每个实际改动的物理文件原字节 base64 或 existed=false + post_etags + 结果回执）
```

---

## 三、批写并发、幂等审阅与单批次撤销（Windows 单机安全协议）

1. **外层单锁 + 内部无锁辅助**：
   - `review`、`undo` 与 `revise` 均在最外层获取一次项目 `.studio.lock`，内部全部复用不再重入取锁的文件读写辅助函数（避免与 `Project.put/get/etag` 的表锁重入）。
   - “原子性”诚实限定到单文件 `os.replace`（遵守 `ARCHITECTURE.md` 不自建跨文件 WAL 约束）。
2. **`review` 校验与落盘顺序（锁内执行）**：
   - ① 若请求携带的 `promote_id` 已在 `thread.promote_history` 中记录为成功批次，**幂等直接返回该批次已存结果**（绝不重复 `append` 文档或重复创建反驳批注）；
   - ② 校验请求携带的 `proposal_etag` 必须等于当前磁盘 `proposal.json` 的 ETag（不符整批返回 `412`）；
   - ③ 校验所有选中项均为 `pending`，核对每个写入目标的 `base_etags`（显式 `null` 要求文件不存在，哈希要求精确匹配；`force=true` 仅跳过 `base_etags` 漂移检查，不跳过 `proposal_etag` 校验）；
   - ④ **同批同路径合并**：若同批多个被采纳项作用于同一物理路径（如两条 `attach_evidence_to_belief` 作用于同一 `belief_id`），在内存中按序规约为一份最终内容；
   - ⑤ 全量编码校验通过后，先计算所有待写物理文件的原字节/缺失状态与计划 `post_etags`，**先将完整 undo 快照原子写入 `<cache_dir>/studio-runtime/undo/<slug>/<promote_id>.json`**；
   - ⑥ 逐文件执行 `os.replace`（含业务文件、新建反驳批注、`proposal.json`、`thread.json`）；若中途某文件替换失败，按前像对已写文件核对 post_etag 后尝试逆向恢复，若逆向恢复亦遇 Windows 句柄占用失败，保留快照并在错误响应中返回 `unrestored_paths[]`。
3. **`rebut` 精简闭环**：
   - 人类在 `review` 中对某 `item_id` 选 `action: "rebut"` 并填写 `rebuttal_text` 时，在同批内生成一条锚定 `rs://<slug>/thread/<rid>#item=<item_id>` 的 `active` 批注（写入 `ledger/annotations/`）。**不再二次写入 `<cache_dir>/studio-runtime/focus/`**（因为 `GET /focus` 实时聚合全部 `active` 批注，既自然可见又不覆盖用户后续选中的焦点）。
4. **`undo(rid, promote_id)` 点名批次恢复**：
   - 必须显式指定 `promote_id`，且只允许撤销该回合**最近一次未撤销的成功批次**（`promote_id == thread.last_promote_id`）；
   - 若 `<cache_dir>/studio-runtime/undo/<slug>/<promote_id>.json` 不存在（例如 Git 仓迁移到另一台机器），明确返回 `409` `undo_snapshot_unavailable`；
   - 在项目锁内一次性校验快照中**全部物理文件**（含业务文件、反驳批注、`proposal.json`、`thread.json`）当前盘面 ETag 与快照 `post_etags` 精确一致（任一不符整批 `412` 拒绝，绝不覆盖后续人工修改），通过后逐文件恢复前像并在快照中标记 `undone=true`。

---

## 四、对称双向深链（`rs://`）与 SSE 刷新策略

1. **`rs://` 只承担定位，不替代既有引用与嵌入语法**：
   - 保留 `[@source:sid#aid]` 的证据引用语义与 `::table` / `::chart` / `::model-view` 的内嵌视图语义；
   - `rs://<project_slug>/<kind>/<id>[#<fragment>]` 专司双向导航定位，支持 `<kind>`：`belief`、`annotation`、`doc`、`table/<base|research>`、`chart`、`source`、`model`、`thread`；
   - `views.resolve` 在保留代码块、行内代码、转义排除规则的前提下，新增 `rs_links[]` 校验结果；**校验 `rs://.../model/...` 仅检查模型与假设/节点/情景存在性，绝不触发模型求值，也不把快照引用转成实时模型**；Stage A 校验 `project_slug` 为当前项目及表层 `base|research`；行号/行序仅作定位提示。
2. **SSE 仅作刷新提示**：
   - `events.py` 对读取哈希时因 Windows 瞬时句柄占用触发 `OSError` 的 `aid` 记入 `retry_aids`，下一监听周期定点重读；
   - 前端建立或重连 SSE 后主动拉取最新项目与回合状态；“待审阅”亮灯严格依据持久化的 `thread.status == "ready_for_review"`，不靠事件顺序推断。

---

## 五、统一服务切面（`HTTP /api/v1` ≡ `CLI studio` ≡ 无状态 `MCP /mcp`）

### 5.1 HTTP & CLI 新增接口

| 能力 | HTTP（前缀 `/api/v1/projects/{pid}`） | CLI 命令 | 说明 |
|---|---|---|---|
| 人类判断账本 | `GET/POST /beliefs`<br>`PUT/DELETE /beliefs/{bid}`<br>`POST /beliefs/{bid}/revise` | `studio ledger belief list/create/update/revise` | 自动派生 `superseded_by` 与 `is_revised`；`revise` 锁内验链尾并单文件创建后继 |
| 页边批注 | `GET/POST /annotations`<br>`PUT/DELETE /annotations/{aid}` | `studio ledger annotation list/add/update/resolve` | 锚定 `rs://` URI，支持 `active/addressed/resolved` |
| 实时焦点 | `GET/PUT /focus`<br>`POST /focus/clear` | `studio focus get/set/clear` | `GET` 聚合：实时选区 `pinned_refs` + 全部 `active` 批注 + 活跃判断摘要 + 已有来源防重索引 + 活跃回合 |
| 云端交接包 | `GET /handoff-pack` | `studio handoff pack <pid>` | 导出自包含 Markdown（供无法读本地盘的云端 Agent） |
| 探索回合与审阅 | `GET/POST /threads`<br>`GET /threads/{rid}`<br>`PUT /threads/{rid}/notes`<br>`PUT /threads/{rid}/proposal`<br>`POST /threads/{rid}/review`<br>`POST /threads/{rid}/archive`<br>`POST /threads/{rid}/undo` | `studio thread list/open/show/notes/propose/review/archive/undo` | 含 `proposal_etag` + `base_etags` 校验、幂等 `promote_id`、单批次 `undo` |

### 5.2 无状态 Streamable HTTP MCP（`/mcp`）

- **注册顺序与本机访问安全**：
  - `/mcp` 精确路由注册在 `StaticFiles` 根挂载之前；
  - 请求级校验 `Host` 须为回环主机（`localhost` / `127.0.0.1` / `[::1]`，可带端口）；若存在 `Origin` 头须精确匹配允许的本机回环源，非法值直接返回 `403`（无 `Origin` 的原生 CLI 客户端放行）；CORS 预检允许头补充 `MCP-Protocol-Version`；
- **最小互通协议（无状态）**：
  - 支持 `2025-03-26` 与 `2025-06-18`（版本协商）；
  - `initialize` 返回 `protocolVersion`、`serverInfo`、`capabilities: {"tools": {}}`；
  - `notifications/initialized` 返回 `202` 空响应；
  - 接受 `Accept` 声明 `application/json` 及/或 `text/event-stream`，常规请求回同 `id` 的 JSON-RPC JSON 响应；无独立服务端流，`GET /mcp` 返回 `405`；
  - 工具执行业务失败返回标准 MCP `result: {"content": [...], "isError": true}`，协议解析/未知方法返回标准 JSON-RPC `error`（不落入 REST `422` 包装）。
- **固定 9 个高信噪比工具（直接调用共享 Python 服务层，零直接改写人类主权工具）**：
  1. `studio_status`
  2. `studio_list_projects`
  3. `studio_get_focus`
  4. `studio_get_project`
  5. `studio_read_asset`
  6. `studio_thread_open`
  7. `studio_thread_save_notes`
  8. `studio_thread_submit_proposal`
  9. `studio_thread_status`

### 5.3 `.env` 统一加载

- 在 `packages/data-engine/src/research_data/env.py` 提供幂等加载函数 `load_studio_env()`：
  - 仅查找 `RESEARCH_STUDIO_ENV_FILE` 环境变量指定路径，或固定源码仓根目录 `.env`（绝不从任意研究项目的当前工作目录乱捡配置）；
  - 仅补齐 `os.environ` 中缺失的键，**显式参数 > 已有系统环境变量 > `.env` 文件**；
  - 在 `studio_core.api.create_app()`（构造 `Workspace` 前）、`studio_core.cli.main()` 及 `research_data.cli.main()` 入口最先调用一次。

---

## 六、前端 Stage A 范围（`apps/studio-web` · Antigravity 亲自实现）

100% 复用既有 BoardUI 原子组件与图表资产（保持 `DESIGN.md` 零工程黑话、零 `snake_case`）：
1. **「认知地图」默认主页**：顶部核心立场卡 + 待审阅回合亮灯横幅；主区按「我的判断 / 我的怀疑 / 待补空白 / 演变记录」呈现人类认知主线，支持新建、修正（`revise` 保留旧链）、加批注、加入焦点与证据锚点直达抽屉。
2. **「探索与审阅」视图**：按脉络关系呈现多轮探索回合、渲染带 `rs://` 胶囊的探索稿、提供原子审阅卡片台（支持 `采纳`（含亲手改写确认）/ `忽略` / `当场反驳` + 点名批次一键 `撤销本轮合入`）。
3. **全局页边批注 + 底部轻焦点条（Focus Bar）**：零 Skill 下拉框、零重表单；一键复制极短本机口令或云端自包含交接包；右侧统一抽屉承接「原文锚点 / 页边批注 / 快速审阅」。
