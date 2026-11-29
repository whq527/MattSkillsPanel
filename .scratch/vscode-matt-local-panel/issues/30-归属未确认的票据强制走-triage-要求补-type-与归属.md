# 30: 归属未确认的票据强制走 /triage 要求补 Type 与归属

Type: task
Status: ready-for-agent
Label: enhancement, ready-for-agent
Blocked by: —
## 现象

票落在「未知父级」（`ownershipConfirmed === false`）时，卡片按钮仍按状态取值走：状态是 `ready-for-agent` 就给 `/implement`。但这类票的 Type 与归属都没确定，直接实施等于让代理在归属不明的前提下动手。

`/triage` 目前只在 `Status: needs-triage`（`actions.mjs` 的 `ticketActionKind`）时出现。

## 要求

- 归属未确认（`ownershipConfirmed === false` 或 `parentKind === null`）的票据，动作一律改成 `/triage`，优先于按状态分流。
- `/triage` 的提示词要求补齐两件事：这张票的 `Type`（`task` / `research` / `prototype` / `grilling`），以及它该归到 `spec` 还是 `map`。
- 归属已确认的票保持现有阶梯不变（`needs-triage` → diagnose、`ready-for-human` → takeover、`needs-info` → supplement、bug → fix、其余按 Type）。

## 线索

- 判定入口：`actions.mjs` 的 `ticketActionKind(item)`；`item` 已带 `ownershipConfirmed` / `parentKind` / `typeIssue`。
- 虚拟父级已有专门的不可用原因（`containerActionKind` 里 `item.virtual` 那一段），本票只改票据侧。
- 模板：`prompt-templates.defaults.json` 的 triage 条目。

## 不在本票范围

- 推断规则本身（票 25 已定）；两阶段扫描收敛（票 26）；模板格式兼容（票 27）。
