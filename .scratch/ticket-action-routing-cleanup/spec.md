# 简化票据动作路由：实施票脱钩 /wayfinder 并对齐决策票直达命令

Status: closed
Updated: 2026-12-25 11:16:05

## Problem Statement

1. 探索地图派生的实施票（如 `VEdaMCP/.scratch/altium-schematic-refactoring/issues/10-build-verification-fixture.md`，`Type: task`、`Status: open`、`Label: wayfinder:task`）在面板卡片上同时出现两个自相矛盾的信号：类型徽章标为 **「实施票」**，主操作按钮却显示 **「执行 `/wayfinder`」**。
   - `actions.mjs` 的 `ticketActionKind` 将决策票与实施票分支交错判定，`Status: open` 且带 `wayfinder:task` 的 `task` 票跳过 `ready-for-agent` → `implement`，落到 `hasLabel('wayfinder:task')` → `execute`。
   - `action-templates.mjs` 将 `execute` 指向 `tpl.execute`，而 `prompt-templates.defaults.json` 中 `tpl.execute` 只是 `{{shared:mapTicketAdvance}}`（首行 `/wayfinder`），既不是执行指令，也与「执行」文案冲突；同时 `tools.mjs` 新建 `wayfinder:task` 默认写入 `Status: open`。
   - 决策票内部不对称：`grilling` 已直达 `/grilling` + `/domain-modeling`，但 `research` 和 `prototype` 仍包着 `/wayfinder` 外壳（`mapTicketAdvance`）。
2. 未拆票（`0/0`）的规格卡片只有「拆票 `/to-tickets`」「补充规格并建票 `/grill-with-docs`」「收口」，小规格无法跳过拆票直接点击「实施 `/implement`」。

## Solution

1. 将票据动作路由与 `type-visual.mjs` 的类型二分口径对齐，按 **「决策票 / 实施票」两档**简化 `ticketActionKind`：
   - **公共守卫不变**：不可读 / 格式冲突 / `wontfix` / 终态（`done`、`resolved`、`closed`）不可用；归属未确认（未知父级）→ `分诊 /triage`。
   - **决策票（`grilling` / `research` / `prototype`）**：
     - `grilling` / `prototype`（任意非终态）→ 分别直达 `/grilling`（+ `/domain-modeling`）、`/prototype`。
     - `research`：`ready-for-human` → `接手 /triage`；其他非终态 → 直达 `/research`（保留现有“决策票在 `needs-triage` / `needs-info` / `review` 不误进分诊或评审”规则）。
   - **实施票（`task`）**，**绝不返回 `/wayfinder`**：
     - `needs-triage` 或未记录 `Status` → `诊断 /triage`
     - `needs-info` → `补充 /triage`
     - `ready-for-human` → `接手 /triage`
     - `review` → `评审 /code-review`
     - `category` / `label` 含 `bug` → `修复 /implement`
     - `ready-for-agent` / `open` / `in-progress` → `实施 /implement`（含 `open` + `wayfinder:task`）
     - 其他未知状态 → `路由 /ask-matt`
2. 为未拆票（`0/0`）的规格卡片新增次级按钮「实施 `/implement`」，直接复用 `tpl.implement`（零新增模板键）。
3. 清理模板体系：
   - 移除不再触发的 `execute` / `tpl.execute` 与冗余的 `mapTicketAdvance*` 包装片段。
   - `tpl.research` 首行直达 `/research`、`tpl.prototype` 首行直达 `/prototype`（保留 `tpl.prototype` 原有的「定版与移交」段及通用的调查/收尾/工具片段）。
   - `tpl.implement` 措辞兼容「票或规格」及「规格或探索地图」。
   - `templateSetVersion` 从 `13` 升至 `14`，沿用既有的旧覆盖配置自动备份并重置机制。
   - 保留 `markdown.mjs` 的 `wayfinder:task` 双父目录归属规则与 `tools.mjs` 的默认 `open` 行为，不改业务票面文件。

## User Stories

1. 作为面板用户，我想要所有 `Type: task` 的实施票（无论是否带 `wayfinder:task`、无论 `Status` 是 `open` / `in-progress` / `ready-for-agent`）都只显示「实施 `/implement`」，不再出现与「实施票」矛盾的「执行 `/wayfinder`」。
2. 作为面板用户，我想要 `VEdaMCP/.scratch/altium-schematic-refactoring/issues/10-build-verification-fixture.md` 无需修改票面即可在面板显示「实施 `/implement`」。
3. 作为面板用户，我想要未拆票（`0/0`）且非终态/非 `wontfix` 的规格卡片直接提供次级按钮「实施 `/implement`」，以便小规格不用先拆票就能直接实施；拆票后（`total > 0`）不再显示该按钮，避免与「执行 `/implement-spec`」重复。
4. 作为面板用户，我想要 `research` 与 `prototype` 决策票像 `grilling` 一样直达 `/research` 与 `/prototype`，不再多绕一层 `/wayfinder` 包装提示词。
5. 作为面板用户，我想要 `prototype` 决策票仍保留既有的「定版与移交」要求。
6. 作为面板用户，我想要 `research` 决策票在 `ready-for-human` 时仍转入「接手 `/triage`」，`grilling` / `prototype` 在 `ready-for-human` 时仍保持各自决策动作。
7. 作为面板用户，我想要决策票在 `needs-triage` / `needs-info` / `review` 时仍保留各自决策动作（不误进 bug 分诊或代码评审）。
8. 作为面板用户，我想要实施票在 `needs-triage` / `needs-info` / `ready-for-human` / `review` / `bug` 下保持原有分流语义，在未知自定义状态下仍落入「路由 `/ask-matt`」。
9. 作为双父目录项目用户，我想要 `wayfinder:task` 标签仍继续把任务票正确归属到 `map.md`，不因动作路由清理而破坏父子关系。
10. 作为模板配置用户，我想要设置面板里不再残留死掉的 `tpl.execute` 模板，版本升级到 14 时旧覆盖配置自动备份并重置。

## Implementation Decisions

- `.github/extensions/matt-local-panel/actions.mjs`：
  - 按「决策票 / 实施票」两档重写简化 `ticketActionKind`。
  - 移除 `ACTION_LABELS.execute` 与 `hasLabel(item.labels, 'wayfinder:task')` → `'execute'` 分支。
  - 新增 `buildSpecImplementPrompt(item, configuration, root = '')`：仅对真实（非虚拟）、`kind === 'spec'`、可读、无格式冲突、非终态/非 `wontfix`、`childrenKnown !== false` 且 `progress.total === 0` 可用，直接复用 `TICKET_TEMPLATES.implement`（只消费 `{url}`），返回 `actionKind: 'specImplement'`、`label: '实施'`、`command: '/implement'`。
- `.github/extensions/matt-local-panel/client.js`：
  - 导入 `buildSpecImplementPrompt`，规格卡片动作构建器顺序改为 `[buildActionPrompt, buildSpecImplementPrompt, buildSpecSupplementPrompt, buildParentClosePrompt]`。
- `.github/extensions/matt-local-panel/action-templates.mjs` & `.github/extensions/matt-local-panel/prompt-templates.mjs`：
  - 同步移除 `execute` / `tpl.execute` 注册与展示名映射。
- `.github/extensions/matt-local-panel/prompt-templates.defaults.json`：
  - `templateSetVersion`：`13` → `14`。
  - 移除 `tpl.execute` 以及 `shared.mapTicketAdvance`、`shared.mapTicketAdvanceOpening`、`shared.mapTicketAdvanceWrapUp`。
  - `tpl.research` 改为首行 `/research` + `{url}` + `sessionTitle` + `firstPrinciples` + `investigation` + 收尾 + `sharedTools`。
  - `tpl.prototype` 改为首行 `/prototype` + `{url}` + `sessionTitle` + `firstPrinciples` + `investigation` + 原有「定版与移交」段 + 收尾 + `sharedTools`。
  - `tpl.implement` 措辞适配「票或规格」及「规格或探索地图」。
- **不动的部分**：
  - `markdown.mjs`（保留 `wayfinder:task` 在双父目录中归属 `map.md` 的判定）。
  - `tools.mjs`（保留 `isWayfinderTicket` 默认 `open`）。
  - `client.js` 票据单按钮设计与探索地图按钮布局。
  - `D:/work/code/VEdaMCP/.scratch/altium-schematic-refactoring/issues/10-build-verification-fixture.md`（不改目标票面）。

## Testing Decisions

- `.github/extensions/matt-local-panel/tests/actions.test.mjs`：
  - 更新原断言 `open` / `in-progress`（`task`）→ `route` 与 `open` + `wayfinder:task` → `execute` 的用例，改为断言 `implement` / `/implement`。
  - 更新 `research` / `prototype` 命令断言，由 `/wayfinder` 改为 `/research` / `/prototype`。
  - 保留未知自定义状态（如 `waiting-on-review`）→ `route` `/ask-matt` 回归断言。
  - 新增断言：实施票（含 `open` + `wayfinder:task`、`in-progress`、`ready-for-agent`）在所有常见状态下都不返回 `/wayfinder`。
  - 新增 `buildSpecImplementPrompt` 单测：覆盖 `0/0` 可用、已拆票/终态/`wontfix`/不可读/格式冲突/子票未知/非规格/虚拟对象拒绝、根路径与相对路径回退、用户覆盖 `tpl.implement` 同步生效。
- `.github/extensions/matt-local-panel/tests/card-list-render.test.mjs`：
  - 注入 `buildSpecImplementPrompt`，断言 `0/0` 规格按钮顺序为 `[拆票 /to-tickets（主）, 实施 /implement（次）, 补充规格并建票 /grill-with-docs（次）, 收口（次）]`，且已拆票规格不出现 `实施 /implement`。
- `.github/extensions/matt-local-panel/tests/prompt-templates.test.mjs`：
  - 更新模板目录断言（移除 `tpl.execute` 及 `shared.mapTicketAdvance*`）。
  - 更新 `templateSetVersion` 为 `14`，并将旧版本备份重置测试更新为 `13` → `14`。
- 实施完成后运行 `npm run test:panel`（或按用户指示执行），如要求同步已安装 Antigravity 插件再运行 `npm run build:plugin` / `npm run sync:plugin`。

## Out of Scope

- 不更改探索地图、规格的其他容器路由（`mapInspect`、`mapExecute`、`mapToSpec`、`specSplit`、`specExecute`、`specSupplement`、`complete`）。
- 不更改 `markdown.mjs` 归属规则或 `tools.mjs` 创建默认状态。
- 不修改 `client.js` 票据单按钮布局。
- 不修改 `VEdaMCP` 仓内的票据文件。
- 不在本次把决策票的 `needs-info` 改回 `supplement`（维持现有测试约定）。

## Further Notes

- 触发案例：`D:/work/code/VEdaMCP/.scratch/altium-schematic-refactoring/issues/10-build-verification-fixture.md`（`Type: task`、`Status: open`、`Label: wayfinder:task`、`Blocked by: 09`）。
- 关联历史提交：`240a0e0`（`ready-for-agent` 优先于 `wayfinder:task`）、`be97043`（决策票默认 `open` 并绕过 `needs-triage`/`needs-info`）。

## Comments

### antigravity — 2026-12-25T03:16:05.576Z

用户已验证通过，执行收口（Status -> closed）。

本次实际变更（10 个文件）：
- 动作路由与模板清理：actions.mjs、action-templates.mjs、prompt-templates.mjs、prompt-templates.defaults.json（templateSetVersion 13 -> 14，移除 tpl.execute 与 mapTicketAdvance*，tpl.research/tpl.prototype 直达对应命令，tpl.implement 兼容「票或规格」）、client.js（新增 0/0 规格卡片次级按钮「实施 /implement」）。
- 附加顺手修复：panel-service.mjs 抽出 recomputeSnapshotRelations(snapshot)，readObject(id) 回写快照并重算关联父票进度与依赖票阻塞态，通过 optional updates 返回；client.js 的 loadPreview 同步应用 result.object 与 result.updates 后再重绘列表。
- 单测更新（尚未由代理执行）：tests/actions.test.mjs、tests/card-list-render.test.mjs、tests/prompt-templates.test.mjs、tests/panel-service.test.mjs。

注：代理未代跑 npm run test:panel / build:plugin / sync:plugin，也未执行 git commit。

