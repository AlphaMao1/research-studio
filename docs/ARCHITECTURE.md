# Research Studio 冻结技术架构与协议契约

> 本文档融合了初始重构蓝图及 `gpt-6.2-astra (max)` 审阅中经校准采纳的核心工程改进，作为 Stage 1–3 前后端与 CLI 的唯一共同契约。

---

## 一、核心设计取舍记录（已冻结）

### 采纳的关键工程修正
1. **单对象独立文件 + 稳定 ID**：废除易引发 Git 冲突的单体大索引文件。来源、图表、情景、快照均按稳定 `id` 独立成文件；表格使用稳定 `col_id`（显示名存 `.meta.json`），支持列默认口径与行级口径列（兼容同一张证据表混排流量、`ARR` 运行率、余额与合同承诺的真实场景）。
2. **正文双模式引用（实时跟随 vs 不可变快照）**：
   - `::table{ref="tbl_peers"}` / `::chart{ref="ch_margin"}`：跟随项目内当前最新表/图定义；
   - `::model-view{ref="snap_2026q4_base#bridge"}`：指向 `models/<model_id>/snapshots/<snapshot_id>.json` 中作者显式固定的不可变计算快照（含当时输入版本、情景覆盖值与输出切片），确保历史研报结论跨机器可复现、不被后续调参静默篡改。
3. **声明式带类型公式 DSL（拒绝 SQL `LAG` 混入用户公式）**：使用 Python `ast.parse(mode="eval")` 白名单前端编译到自有确定性时序/标量求值器。`lag(x, 1)` 严格按模型声明的 `period_id` 日历取上一期（缺期返回 `null` 与 `period_gap` 诊断，防止港股缺季时 SQL `LAG` 静默跨半年取数）。**草稿保存与公式求值严格分离**。
4. **多市场防静默算错机制**：
   - **证券身份双层映射**：区分 `issuer_id`（发行人，挂财报）与 `instrument_id`（交易柜台，挂行情与交易币种，如港股腾讯 `HKD` 行情配 `CNY` 财报；北交所 `2025-10-09` 存量代码切换通过 `instrument_alias` 有效区间归并）。
   - **原始行情 + 复权因子分离存储**：存储原始 OHLCV 与拆合股/分红因子，按窗口重叠校验基准后动态或确定性生成复权序列，杜绝不同批次前复权价直接拼接跳变。
   - **财务时点（PIT）双模式**：每条财务事实保留 `release_id / accepted_at / public_at / first_seen_at`，查询支持 `latest`（最新重述后口径）与 `as_filed`（截止指定历史时点已公开披露口径）；A 股累计转单季（`Q2=H1-Q1` 等）与港股半年报（`H2=FY-H1`、`Q1/Q3=not_reported`）仅在同财年同合并口径可加流量上执行，比率与 EPS 严禁做累计减法。
5. **Windows 无锁读取与项目级旁路锁写入**：
   - **禁用常驻读写 `.duckdb` 文件锁**：Web 与 CLI 每次查询均使用进程内 `duckdb.connect(":memory:")` 直接扫描当前 `manifest` 指向的不可变 Parquet 分片，彻底根绝 Windows 下双进程文件锁死。
   - **项目写入锁**：对 `D:\Research_Workspace` 内同一项目的修改通过固定旁路锁文件 `.studio.lock`（Windows `msvcrt` / OS 文件锁）串行化，在锁内校验 `ETag`（文件字节 SHA-256），写同卷临时文件刷盘关闭句柄后执行 `os.replace`（带短暂退避重试应对 Windows 杀毒/索引器瞬时句柄占用）。

### 明确剔除的过度工程（严禁自行加戏）
1. **不自建跨文件 WAL 重做事务引擎（`txn_pending` 状态机）**：单人本地文本仓直接靠项目旁路锁 + 原子替换 + Git 版本控制保证安全，不造数据库级崩溃重放器。
2. **不保留旧版上千项后台订阅轮询状态机**：数据底座全面采用**按需拉取（`query` 读本地缓存，`fetch` 显式联网补齐）+ 轻量关注池批量同步（`sync`）**；为兼容 `D:\AI_Skills\financial-data-router`，保留其 CLI 调用方式与核心 `catalog / query / fetch / metric` 语义，淘汰常驻后台调度包袱。
3. **个人自用保留 `Tiingo` 免费档接入**：`personal_free` 策略支持接入用户自备的 `TIINGO_API_KEY`（30 年美股日线与拆合股）与 `FINNHUB_API_KEY`，无 Key 时自动无缝降级到免 Key 源（`SEC EDGAR` + `Stooq / 东财美股 / yfinance`）；公开演示策略 `free_demo` 可隔离个人 Key 缓存。
4. **JSON 数值保持标准数字类型**：API 输出数值使用标准 JSON `number`（配合列级 `unit / currency / scale` 元数据），内部关键金额加总使用高精度计算，不把所有数字序列化成字符串给前端制造解析负担。

---

## 二、研究项目目录协议（`D:\Research_Workspace\projects\<project_slug>\`）

所有子目录均按需创建，仅含 `project.json` + 一篇 `research/overview.md` 即可合法打开：

```text
<project_slug>/
├── project.json                          # schema_version, project_id, title, primary_entities[], tags[], created_at
├── base/
│   ├── sources/<source_id>.json          # 单文件单来源：url/library_sha256, published_at, anchors[] (pdf_page/quote/time_ms)
│   └── tables/<table_id>.csv             # 首行为稳定 col_id
│   └── tables/<table_id>.meta.json       # 列定义(col_id, label, dtype, measure_kind, currency, unit, scale) 及可选行级口径列映射
├── research/
│   ├── <doc_slug>.md                     # 原生 Markdown，支持 ::table / ::chart / ::model-view 嵌入指令
│   ├── tables/<table_id>.{csv,meta.json} # 独立研究表（行业 Mapping、竞品矩阵、访谈归纳表）
│   └── charts/<chart_id>.json            # 独立图表规格（数据源绑定、图表类型、轴编码、标注与高亮区间）
└── models/
    └── <model_id>/
        ├── model.json                    # 输入表绑定、时间轴(可选 period_ids[])、外生假设定义(assumptions[])、派生公式(nodes[])、可选勾稽检查
        ├── scenarios/<scenario_id>.json  # 成组商业情景（假设覆盖值、叙事说明、成立条件与证伪观察点）
        └── snapshots/<snapshot_id>.json  # 显式固定的不可变计算结果快照（供研究正文稳定引用）
```

---

## 三、多市场数据缓存结构（`D:\Research_Cache\`）

1. **`D:\Research_Cache\market\`（Parquet 分片 + JSON 清单）**
   - `instruments.json`：`issuer_id`、`instrument_id`、`market`（`CN/US/HK`）、`exchange`、`trading_currency`、`vendor_aliases[]`（含代码变更有效起止日 `valid_from/valid_to`）。
   - `filings/<issuer_id>.parquet`：`release_id`、公告号/`accession`、表单类型、`period_end`、`fiscal_year`、`fiscal_period`、`accepted_at`、`public_at`、原文 URL、本地 `library_sha256`（若已下载）。
   - `facts/<issuer_id>.parquet`：`issuer_id`、`metric_id`（标准主干字段或保留源字段）、`source_tag`、`period_start`、`period_end`、`fiscal_period`、`measure_kind`（`Q_flow` / `YTD_flow` / `H1_flow` / `FY_flow` / `point_balance`）、`currency`、`unit`、`value`、`release_id`、`provider`、`captured_at`。
   - `bars/<instrument_id>.parquet`：原始未复权日线（`session_date, open, high, low, close, volume, amount, currency, provider`）。
   - `actions/<instrument_id>.parquet`：分红与拆合股事件及复权因子序列（`ex_date, split_numerator, split_denominator, cash_dividend, currency, provider_factor`）。
   - `series/<series_id>.parquet`：宏观与行业序列（`obs_date, value, unit, frequency, vintage_date, public_at, provider`）。
   - `manifests/<subject_key>.json`：当前生效分片文件名、SHA-256、覆盖起止期、已知缺口说明与最后检查时间（更新时先写新分片，再原子替换 manifest）。
2. **`D:\Research_Cache\library\<sha256[:2]>\<sha256>.<ext>`**
   - 存放按需下载的年报/10-K/招股书 PDF、路演字幕及用户导入的本地资料，免于缓存清理。

---

## 四、冻结 CLI 与本地 FastAPI 接口切面（`/api/v1`）

CLI（`studio ...`）直接调用 Python 服务层，无需启动 Web 服务即可独立工作；Studio Web 通过本地 FastAPI 访问同一服务层。

### Stage 1：数据底座切面（`packages/data-engine`）
| 功能 | CLI 命令 | HTTP 端点（前缀 `/api/v1`） | 关键契约 |
|---|---|---|---|
| 数据源目录与状态 | `studio data catalog` | `GET /data/catalog` | 返回支持市场、数据集、Provider 链、免费 Key 配置状态（不暴露密钥值） |
| 证券检索与身份解析 | `studio data search <q>` | `GET /data/instruments?q=...` | 支持代码/名称/拼音/Ticker，含历史曾用代码映射 |
| 本地缓存查询 | `studio data query` | `POST /data/query` | 纯本地零网络读取；支持 `pit_mode`（`latest` \| `as_filed` + `as_of`）、`adjust`（`none` \| `forward`）、自动派生单季 `Q_flow` 与 `TTM` |
| 显式按需拉取 | `studio data fetch` | `POST /data/fetch` | 按标的与窗口增量联网拉取、主备自动降级，返回 `data_version, coverage, missing, provider_used` |
| 原文检索与按需入库 | `studio data filings` / `download-filing` | `POST /data/filings/list` / `POST /data/filings/cache` | 检索巨潮 / SEC / 披露易公告列表，按需下载原文至 `library/` 并返回 `library_sha256` |
| 个人派生指标 | `studio data metric list/save/compute` | `GET /data/metrics` / `PUT /data/metrics/{id}` / `POST /data/metrics/compute` | 兼容 `financial-data-router` 常用自定义财务比率验算 |

### Stage 2：研究项目与推演内核切面（`packages/studio-core`）
| 功能 | CLI 命令 | HTTP 端点（前缀 `/api/v1`） | 关键契约 |
|---|---|---|---|
| 项目管理 | `studio project list/init/show` | `GET /projects` / `POST /projects` / `GET /projects/{pid}` | 列出、创建研究项目，返回三层资产树摘要与诊断状态 |
| 资产读写（带乐观锁） | `studio asset get/put/delete` | `GET /projects/{pid}/assets/{aid}` / `PUT ...` / `DELETE ...` | `GET` 返回 `ETag`（文件字节哈希）；`PUT` 校验 `If-Match`，冲突返回 `412` 及最新磁盘内容 |
| 数据底表导入与读取 | `studio table import/rows` | `POST /projects/{pid}/tables/import` / `POST /projects/{pid}/tables/{tid}/query` | 从 `data-engine` 导出清洁底表入项目 `base/tables/`，或分页/筛选读取表数据 |
| 原件流式读取与锚点 | `studio source add/show` | `POST /projects/{pid}/sources` / `GET /projects/{pid}/sources/{sid}/file` | 支持 PDF `Range` 请求与摘录/页码锚点校验 |
| 推演计算与实时试探 | `studio model run/compare/pin` | `POST /projects/{pid}/models/{mid}/run` / `.../compare` / `.../snapshots` | `run` 支持传入临时参数 `overrides`（不改盘即刻返回计算序列、瀑布拆解与单元格诊断，带 `run_id` 防滑块乱序）；`snapshots` 显式固化快照 |
| 正文内嵌视图解析 | `studio view resolve` | `POST /projects/{pid}/views/resolve` | 批量解析 Markdown 中的 `::table` / `::chart` / `::model-view` 引用及断链诊断 |
| 实时文件变更流 | `studio project watch` | `GET /projects/{pid}/events` | SSE 事件流（`watchfiles` 去重防回环，推送 `seq, changed_assets[], etags`） |
