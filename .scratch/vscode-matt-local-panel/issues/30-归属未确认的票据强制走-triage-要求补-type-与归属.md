# 30: 归属未确认的票据强制走 /triage 要求补 Type 与归属

Type: task
Status: done
Label: enhancement
Blocked by: —
Assignees: Copilot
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

## Comments

### Copilot — 2026-11-29T03:32:40.968Z

## 完成记录（2026-11-29）

### 实现

- `actions.mjs` 新增 `ownershipUnconfirmed(item)`（`kind === 'ticket'` 且 `ownershipConfirmed === false` 或 `parentKind === null`），在 `buildActionPrompt` 里排在按状态分流、Type 缺失判断**之前**：这类票一律给出 `triage`（`/triage`，标签「分诊」）。归属已确认的票仍走原阶梯。
- 同时把 `refusesAction` 里「部分识别 + 归属未确认 → 不可用」的规则收窄成只拦 `格式冲突`：格式冲突时连提示词都不能指向该票，而归属未确认正好可以由分诊补齐。
- 新增模板 `tpl.triage`（`prompt-templates.defaults.json`，`templateSetVersion` 4→5，旧配置会备份重置）。提示词要求：读全票 → 从 `task` / `research` / `prototype` / `grilling` 四选一并给出依据 → 按固定组合落到 `spec.md` / `map.md` → 用工具写回 → 确认不再落在「未知父级」。解析器的 findings 作为线索附入（`{findings}` 新占位符，`ticket` 唯一条目的运行时参数里登记）。
- 未改虚拟父级（`containerActionKind`）的不可用原因，也未动推断规则。

### 验收标准逐条核对

- [x] 归属未确认 → 一律 `/triage`，优先于状态：`ready-for-agent` / `open` / `needs-info` / `未记录` 与 `ticketType: null` 都得到 `triage`（用例 `a ticket whose ownership is unconfirmed is triaged instead of following its status`）。
- [x] 提示词要求补齐 `Type`（四种值全列出）与 `spec.md` / `map.md` 归属，并带入解析器线索（用例 `the unconfirmed-ownership triage prompt asks for the Type and the spec or map home`）。
- [x] 归属已确认的阶梯不变（用例 `a confirmed-ownership ticket keeps its status ladder`）；格式冲突仍拒绝生成（用例 `a format-conflict ticket still refuses an action rather than offering triage`）。
- [x] `node --test "tests/*.test.mjs"`：249 例 / 248 通过 / 0 失败 / 1 skipped（Windows ACL）。

### 与票面线索的偏差（需知会）

- 票里说判定入口是 `ticketActionKind(item)`，但它返回的是「状态阶梯动作」，而归属判断必须**先于** Type 缺失检查（那里会直接返回「无法确认类型」的不可用），所以判定放在 `buildActionPrompt` 里，没有塞进 `ticketActionKind`。
- 票里说模板是 `prompt-templates.defaults.json` 的「triage 条目」，实际原本只有 `tpl.diagnose` 也用 `/triage`；新建了独立的 `tpl.triage`，不拆 `diagnose`（它带着诊断结论的写作要求，与「补 Type/归属」是两件事）。
- **关键发现（未修，请拍板）**：提示词原本要求「用 `matt-issue_patch` 把 `Type` 写进票里」，但该工具**没有写 `Type` 的字段**（可写字段只有 `title` / `status` / `assignee` / `labels` / `blockedBy` / `body` / `comment`）。改写成「把 Type 行写进回复、是否扩工具契约留给维护者」，避免提示词要求手写票文件。

