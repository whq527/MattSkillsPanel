# 按文件夹聚合父级大框并修复探索地图 task 归属与默认状态

Status: open
Updated: 2026-12-12 17:54:31
本规格用于修复探索地图下 `Type: task` 子票无法归属、`map`/`spec` 默认状态误标以及无意义告警问题，并将主列表重构为按特性文件夹聚合的父级大框。

## 问题背景

1. **探索地图下的 `Type: task` 无法归属**：当前 `markdown.mjs` 与 `panel-service.mjs` 将 `Type: task` 硬绑定到 `spec.md`，而上游 `wayfinder` 规范明确允许探索地图（`map.md`）拆出 `Type: task` 子票（带 `wayfinder:task` 标签）。当目录只有 `map.md`、没有 `spec.md` 时，其下的 `task` 票会被判为「目录缺少 `spec.md`」并落入合成的「未知父级」，连带动作按钮也降级成 `/triage`。
2. **双父共存目录被拆裂**：当一个特性目录同时存在 `map.md` 与 `spec.md`（如从探索地图交棒规格后）时，面板列表把它们拆成两个独立的父分组，上下文割裂。
3. **`map.md` / `spec.md` 新建默认状态误标 `needs-triage`**：`issue_create` 对所有 `kind` 统一默认 `status = "needs-triage"`，导致新建的 `map.md` / `spec.md` 挂着与上游规范（`wayfinder` 不使用 triage 状态）不符的 `needs-triage` 徽章。
4. **遗留的「简短描述」告警与 `createMarkdown` 排版缺空行**：页面仅展示一级标题，并不渲染 `record.description`，但 `markdown.mjs` 仍会在文档正文全为「标题 + 列表」结构时写入 `未找到可显示的简短描述。` 并把识别状态降级为 `部分识别`；此外 `tools.mjs` 的 `createMarkdown` 在 `Updated:` 与正文之间少了一个空行。

## 目标与约定

### 1. 子票归属、默认状态与解析清理（后端与工具层）
- **单一父文件目录**：目录中只有 `map.md` 或只有 `spec.md` 且可读时，目录内所有子票（含 `Type: task`）一律归属该唯一父文件，不再因 `Type: task` 缺 `spec.md` 掉入「未知父级」。
- **双父共存目录**（同时存在 `map.md` 与 `spec.md`）：
  - `research` / `prototype` / `grilling` 归 `map`；
  - `Type: task` 且带 `wayfinder:task` 标签归 `map`；
  - 其余 `Type: task` 归 `spec`；
  - 缺显式 `Type` 且存在双父时，才保持归属未确认（落入「未知父级」）。
- **无父目录**：仅当目录既无可读 `map.md` 也无可读 `spec.md` 时，才为该目录合成「未知父级」。
- **工具层一致**：`tools.mjs` 的 `parseRecord` 复用同一归属规则；`prompt-templates.defaults.json` 中 `tpl.triage` 移除「`task` 必须归 `spec.md`」的过时表述。
- **创建默认状态**：`issue_create` 在 `kind === "map"` 或 `kind === "spec"` 且未传 `status` 时，默认写入 `open`；`kind === "ticket"` 保持默认 `needs-triage`。
- **移除过时的简短描述告警**：`markdown.mjs` 不再因正文缺少普通文字段落而产生 `未找到可显示的简短描述。` 告警或将识别状态降级为 `部分识别`（`description` 字段仍保留提取逻辑以保持兼容）。
- **修复 `createMarkdown` 头部与正文空行**：`tools.mjs` 的 `createMarkdown` 在有 `body` 时，确保 `Updated:` 与正文首行之间保留一个空行。
- **按钮策略**：`map.md` 即使历史文件仍保留 `Status: needs-triage`，主按钮仍保持 `/wayfinder`（不切换 `/triage`）。

### 2. 按文件夹分组的父级大框（前端与交互层）
- **顶层分组**：列表按特性文件夹（`featureName`）聚合为大框，不再把同一目录的 `map.md` 与 `spec.md` 拆成两个独立父块；虚拟未知父级分组按原样独立呈现。
- **大框排序**：按文件夹大框内所有对象（父卡 + 子票）的最大 `updatedAt` 排序，沿用现有父级排序方向控制。
- **大框头部**：顶栏展示文件夹名与折叠开关；头部区域上下堆叠展示该目录内的 1–2 张父卡（同时存在时顺序固定，例如 `spec` 在上、`map` 在下），每张父卡各自保留独立的进度条（按各自归属子票统计）、状态徽章、点击进详情与主操作按钮。
- **展开区子票排布**：展开后明确区分**实施票（`Type: task`）**与**决策票（`research` / `prototype` / `grilling` 等）**——**实施票优先、决策票其次**，档内再按当前子票排序规则（按编号或按更新 · 正序/倒序）排序。
- **搜索与筛选**：只显示命中的父卡/子票；若仅子票命中，则保留该子票实际所属的父卡作为上下文（不强制展示同目录未命中的另一张父卡）。
- **回到父级**：从子票触发「回到父级」时，回到该子票实际所属的父卡（`parentId`）。

## 实施拆分

- **票 01**：修复 `map` 下 `Type: task` 归属口径、更新 `tpl.triage` 提示词文案、将 `issue_create` 创建 `map`/`spec` 的默认状态改为 `open`，并清理遗留的「简短描述」告警与 `createMarkdown` 头部空行问题。
- **票 02**（Blocked by 01）：重构面板列表为按文件夹分组的大框（支持双父卡上下堆叠、展开区实施票优先于决策票、搜索筛选上下文保留与回到父级联动）。

## 非目标

- 不改变 `map.md` 主按钮的 `/wayfinder` 模板选型逻辑。
- 不修改磁盘上 `.scratch/` 的目录结构或既有历史票据文件内容。