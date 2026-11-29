# 31: 给 matt-issue_patch 增加 type 字段，让分诊能补齐票据 Type

Type: task
Status: in-progress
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
