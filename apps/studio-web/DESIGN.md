# Research Studio — 前端设计系统与组件治理契约 (`DESIGN.md`)

本文档定义 `apps/studio-web` 的视觉令牌、原子组件架构、图表复合协议与交互微细节准则，供人类研究者与前端协作 Agent 共同遵循，防止跨会话开发出现样式漂移或拼凑感。

## 1. 组件化治理原则（Source-Owned + React Aria + Tailwind v4）

- **源码自有（Source-Owned Architecture，对齐 BoardUI / shadcn 范式）**：基础交互组件统一收口在 `src/components/ui/`，底层无障碍与键盘行为由 `react-aria-components` 驱动，视觉完全绑定本项目的 OKLCH 语义令牌，不引入封闭黑盒 UI 运行时，也不混用多套冲突组件库。
- **复合式金融图表层（Compound Chart Primitives，对齐 Dynatrace Strato API 范式）**：所有可视化组件收口在 `src/components/charts/`，底层仅依赖轻量的 `d3-scale` / `d3-shape` / `d3-array` 与原生 SVG（行情画布使用 `Lightweight Charts`）。以复合子组件声明标题、中心指标、标签和图例（如 `<DonutChart><DonutChart.Center /><DonutChart.Labels /><DonutChart.Legend /></DonutChart>`），不依赖任何外部云监控 SDK 或 ECharts/Recharts 通用模板。

## 2. 色彩与排版准则

- **OKLCH 纸感/石墨双主题令牌**：92% 界面面积保持暖石中性色（Hue 72），主强调色唯一使用深牛津青（`--accent`），工作假设/预测期专用暖赭石（`--assumption`）。深浅色切换统一通过 `<meta name="color-scheme">` + CSS `light-dark()` 驱动。
- **中英文与金融数字排版（参考 VibeDesign `#007`）**：
  - 全局开启 `text-autospace: normal` 与 `text-spacing-trim: trim-start`，自动优化中英数混排字距并修剪行首全角括号空白。
  - 标题统一 `text-wrap: balance; word-break: keep-all`，正文段落 `text-wrap: pretty`，杜绝孤字成行。
  - 所有表格数值、KPI、坐标轴刻度、滑块读数强制启用 `font-variant-numeric: tabular-nums lining-nums`，参数拨动时严禁数字跳动。

## 3. 几何、材质与动效微细节（参考 VibeDesign `#001` `#004` `#011` `#016` `#017` `#020`）

- **等距同心圆角（`r = R - p`）与连续曲率**：嵌套容器遵循外圆角减内边距规则（如分段选择外框 `9px` 减 `3px` 内边距 = 内部滑块 `6px`；卡片 `14px` 内部控件 `7px–8px`），并在支持 `corner-shape: superellipse(1.25)` 的内核渐进启用连续曲率圆角。
- **五层级触感按钮（`Button`）**：固定正上方光源，区分 `primary / secondary / tertiary / ghost / text` 五级；同一局部区域最多一个 `primary`；按下下沉 `1px` 并同步收敛阴影层（保持相同阴影层数以确保平滑插值）。
- **选择控件边界**：
  - `2–5` 个简短互斥项使用 `SegmentedControl`（如三大平级工作面、行情周期、少于 4 组的情景切换）。
  - `6` 个以上或动态增长条目使用下拉选择 / 搜索列表。
  - 精确数值微调使用带步进器的 `NumberInputField` 搭配原生范围滑块 `studio-slider`。
- **浮层与反馈分工**：
  - 图表区域采用 **指针跟随气泡（Cursor Tip）**，不遮挡柱线主体。
  - 对照阅读原文采用右侧常驻 **抽屉（`SourceInspectorDrawer`）**，保持正文可见。
  - 创建项目与固化快照采用 `<dialog closedby="any">` **模态弹窗（`StudioDialog`）**。
  - 导出配图、保存文稿、固化快照等操作确认统一采用右下角 **3 秒自动消失的 `StatusToast`**（模糊转清晰入场，不放多余确认弹窗）。
- **加载防闪烁门槛**：`< 300ms` 的本地计算不展示 Loading；刷新旋转图标至少转满一整圈（`640ms`）。

## 4. 界面文案审查红线（杜绝工程黑话与自嗨文案）

- **像成熟商业产品一样说话**：导航、按钮、表头与空状态文案只写真实用户关心的业务对象与动作（如 `研究`、`模型`、`资料`、`市场数据`、`保存快照`、`更新数据`、`参考原文`）。
- **严禁将底层实现暴露到 UI**：界面上禁止出现 `Parquet`、`DuckDB`、`零网络查询分离`、`无内置 LLM`、`ETag`、`run_id`、`v:sha256`、`量纲契约`、`确定性推导`、`免Key备胎` 等工程术语，禁止在导航或按钮直接裸露 `snake_case` 文件名，也禁止在 KPI 指标卡里直接堆放公式源码。
