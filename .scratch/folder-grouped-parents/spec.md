# 按文件夹聚合父级大框并修复探索地图 task 归属与默认状态

Status: closed
Updated: 2026-12-12 21:26:36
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

## Comments

### Antigravity — 2026-12-12T13:26:36.186Z

**收尾复核（/triage）**：所有检查均在干净的本地长期分支 `main` @ `57cd05e`（`57cd05e22f5ca8fbac43d23e4503d2081603860b`）上实跑通过，可按以下记录独立复核。

### 1. 逐票核查（查了什么）
- **#01**：`markdown.mjs`（新增 `isParentKindAllowedForType`、`hasLabelInMarkdown`，更新 `resolveTicketParentKind` 支持单父目录与双父共存下 `wayfinder:task` 归属 `map`，放宽 `parseMattMarkdown` 对 `task` 合法父级校验并移除 `未找到可显示的简短描述。` 告警）、`panel-service.mjs`（`scanWorkspace` 复用 `resolveTicketParentKind`）、`tools.mjs`（`parseRecord` 复用 `resolveTicketParentKind`、`createIssue` 将 `spec`/`map` 默认状态改为 `open`、`createMarkdown` 在 `Updated:` 与正文间补空行、回执在 `reparsed.findings.length > 0` 时透出 `findings`）、`actions.mjs`（`map` 主按钮保持 `/wayfinder`，`map` 下 `task` 票不再降级 `/triage`）、`prompt-templates.defaults.json`（更新 `tpl.triage` 归属规则文案）。测试：`tests/panel-service.test.mjs`（`map-only feature assigns Type: task tickets (with or without wayfinder:task) to map.md without virtual parent`、`dual-parent feature routes wayfinder:task and decision tickets to map.md and plain task to spec.md`）、`tests/markdown-tools.test.mjs`（`issue_create defaults spec/map to open, keeps ticket at needs-triage, adds blank line before body, and surfaces findings`）、`tests/actions.test.mjs`（`map-only feature Type: task tickets do not fall back to triage and keep execute/implement actions`）。
- **#02**：`group-order.mjs`（新增 `orderFolderParents` 使 `spec` 在上、`map` 在下，`latestUpdatedAt` 取大框内所有对象最新时间，`isImplementationTicket` 与 `partitionChildrenByTier` 实现实施票优先、决策票其次且档内沿用子票排序）、`card-filter.mjs`（新增 `folderGroupKey`，重构 `deriveCardFilterView` 按 `feature:<featureName>` 聚合实存父对象、虚拟父级独立成组，仅保留命中父卡及命中子票实际所属 `parentId` 作为上下文，同步更新 `viewVisibleIds` 与 `renderedCardIds`）、`back-to-parent.mjs`（新增 `resolveGroupParentTarget` 并扩展 `resolveBackToParentTarget` 返回 `groupKey`/`parentId`/`shouldSelect`）、`client.js` & `styles.css`（按文件夹大框渲染、双父卡上下堆叠、展开区两档小节头且单档省略、按 `group.key` 管理折叠态、回到父级精准定位并选中所属父卡）。测试：`tests/group-order.test.mjs` 3 项新用例、`tests/card-filter.test.mjs` 4 项新/更新用例、`tests/card-filter-search.test.mjs`（`rendered card ids drop children hidden by a collapsed folder group but keep all parent cards`）、`tests/back-to-parent.test.mjs`（`resolves actual parentId in dual-parent folder groups when a child ticket is selected`）、`tests/markdown-server.test.mjs`（适配 `deriveCardFilterView` 新分组结构）。

### 2. 逐条规格目标与约定核对
> 口径说明：规格正文未单列验收标准，按规格「目标与约定」各条与 #01、#02 实施票验收标准之和核对。
1. 单一父文件 / 双父共存 / 无父目录子票归属 + 工具层一致 + `tpl.triage` 更新 → 上述 #01 实现与 `panel-service.test.mjs` / `actions.test.mjs` 全覆盖。
2. `issue_create` 默认状态（`map`/`spec` → `open`，`ticket` → `needs-triage`）、移除简短描述告警、`createMarkdown` 头部空行、透出 `findings` → `tools.mjs`、`markdown.mjs` 与 `markdown-tools.test.mjs` 覆盖。
3. `map.md` 主按钮保持 `/wayfinder` 策略 → `actions.mjs:146-148` 与 `actions.test.mjs` 覆盖。
4. 顶层按 `featureName` 聚合大框、虚拟未知父级独立、按大框内最大 `updatedAt` 排序、双父卡 `spec` 在上 / `map` 在下且各自保留独立进度条/详情/主按钮 → `group-order.mjs`、`card-filter.mjs`、`client.js`、`styles.css` 与 `group-order.test.mjs` / `card-filter.test.mjs` 覆盖。
5. 展开区实施票优先于决策票且档内按子票规则排序 → `partitionChildrenByTier`、`client.js` 与 `group-order.test.mjs` / `card-filter.test.mjs` 覆盖。
6. 搜索与筛选仅展示命中项及命中子票实际所属 `parentId` 上下文父卡、回到父级精准定位所属父卡与键盘导航适配 → `card-filter.mjs`、`back-to-parent.mjs`、`client.js` 与 `card-filter.test.mjs` / `card-filter-search.test.mjs` / `back-to-parent.test.mjs` 覆盖。
7. 前端 DOM 渲染与视觉布局（`client.js` / `styles.css`）无浏览器级自动化断言，由单测与构建产物验证覆盖。

### 3. 交付证明与可复现检查（均在 `main` @ `57cd05e` 干净树实跑）
- 交付分支与提交：`main` @ `57cd05e`（`57cd05e22f5ca8fbac43d23e4503d2081603860b`，标题：`调整 Matt 本地面板按文件夹聚合父级大框并修复地图任务归属`）。
- `git status --short`（构建前/后）→ 均为空（工作区干净）。
- `node --test --test-concurrency=1 .github/extensions/matt-local-panel/tests/*.test.mjs` → exit 0（`412 tests / 411 pass / 0 fail / 1 skipped`，Windows 下按设计跳过 `markdown-server.test.mjs:699` POSIX 权限位用例）。
- `npm run build:app` → exit 0（`dist/antigravity-plugin/app.html`，`647.8 KiB`）。
- `npm run build:plugin` → exit 0（`dist/antigravity-plugin`，`81 files`）。

### 4. 遗留与状态
- 未推送：用户确认本地提交到 `main`、暂不推送至 `origin/main`（当前 `main` 领先 `origin/main`）。
- 规格与两张实施票内无待定事项；无额外工作树、无未合并分支、无临时文件或无关未提交改动。

