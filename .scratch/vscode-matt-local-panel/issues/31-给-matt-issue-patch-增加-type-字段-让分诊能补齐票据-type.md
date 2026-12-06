# 31: 给 matt-issue_patch 增加 type 字段，让分诊能补齐票据 Type

Type: task
Status: done
Label: enhancement
Blocked by: —
Assignees: Copilot
## 现象

票 30 给归属未确认的票据加了 `/triage` 动作，提示词要求「定下 Type 与归属后用工具写回」。但 `matt-issue_patch` 的可写字段只有 `title` / `status` / `assignee` / `labels` / `blockedBy` / `body` / `comment`——**没有 `type`**。分诊结论落不了盘，只能停在「写进回复」，归属未确认的票永远补不成。

## 要求

- `matt-issue_patch` 接受 `type`，取值限于 `task` / `research` / `prototype` / `grilling`。
- 写回方式和其它可见字段一致：票据已有 `Type:` / `**Type:**` / `Type：` 行（含 `类型` 中文键）就地改写，没有就按现有字段插入规则补一行，并保留原行的加粗与冒号写法。
- Type 改变后归属随之变化：写回后按两阶段口径重新解析并核对 `parentKind` / `ownershipConfirmed`，与扫描结论一致。
- 写 `type` 时若票据存在 Type 冲突（多行不同值）仍拒绝写入，不猜。
- `matt-issue_create` 已能写入 Type，本票不改 create 的参数。

## 不在本票范围

- 推断规则（票 25）；扫描两阶段（票 26）；状态中文字段（票 27）；分诊动作本身（票 30）。

## 线索

- `tools.mjs` 的 `WRITE_FIELDS`、`patchFieldLocations`、`insertVisibleFields`、字段校验与读回核对段；`markdown.mjs` 的 `visibleValues('(?:Type|类型)')`。
- 票 30 的 `tpl.triage` 提示词里写的「工具没有写 Type 的参数」需要一并改回正常写法。

## Comments

### Copilot — 2026-11-29T03:39:30.496Z

## 完成记录（2026-11-29）

提交：`63ed67f feat: matt-issue_patch 支持写入票据 Type`

### 实现

- `tools.mjs`：`WRITE_FIELDS` / `assertKeys` / patch schema 加入 `type`（enum 来自 `markdown.mjs` 的 `TICKET_TYPE_VALUES`）；`checkedTicketType` 只对票据生效、四选一。
- 写回：`patchFieldLocations.type` 用 `TYPE_FIELD_PATTERN`（`Type` / `类型`）找可见行，命中就 `replaceVisibleField` 就地改写（保留加粗与全角冒号）；没有可见行时按 `insertVisibleFields` 的字段锚点补 `Type: <值>`，排在其它字段之前。`DSH-ISSUE-KIND` 一并改写。
- 校验：Type 冲突（`parsed.typeIssue === 'conflict'`）直接拒绝；同时给 `type` 和 `status` / `blockedBy` 时，后者按新 Type 校验允许值。
- 读回：`type` 不符记入 `mismatches`；返回新增 `ownership: { parentKind, ownershipConfirmed, findings }`，让调用方判断归属是否也补齐（缺父文件时这属于真实后果，不算读写不符）。
- `prompt-templates.defaults.json` 的 `tpl.triage` 写回段改回正常工具调用（带 `type`）并提示核对 `ownership`。

### 验收标准逐条核对

- [x] `type` 仅限四值、仅限票据（用例 `patch rejects an invalid or non-ticket Type without touching the file`）。
- [x] 已有行就地改写并保留原样式：`**类型：**` → `**类型：** grilling`，全文只有一行（用例 `patch rewrites an existing Type row, keeping its bold and full-width colon style`）。
- [x] 归属随之更新：双容器里无 Type 的票写 `type: research` → `parentKind: map`、`ownershipConfirmed: true`（用例 `patch can write the ticket Type and the ownership follows the new Type`）。
- [x] Type 冲突拒绝写入，文件不变（用例 `patch refuses to write a Type over conflicting Type rows`）。
- [x] `node --test "tests/*.test.mjs"`：253 例 / 252 通过 / 0 失败 / 1 skipped。
- [x] 真实端到端：`scanWorkspace` 里 `ready-for-agent` 无 Type 票 → patch `type: task` → 返回 `parentKind: spec` / `ownershipConfirmed: true` → 重扫 `task / visible / spec / 已识别`。

### 遗留（不在本票）

- `type` 与 `blockedBy` 的联合校验只做到「按新 Type 校验允许值」，改类型后旧路径依赖是否仍合法没有统一提示；
- 非法参数沿工具既有 `{ status: 'rejected', message }` 回执，不抛异常。

