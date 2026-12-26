# 37: 收敛字段行与列表块判定到 markdown.mjs 一处共用

Type: task
Status: done
Label: enhancement
Blocked by: —
Assignees: Copilot
Updated: 2026-12-26 17:23:44
## 要构建什么

「什么算字段行」「空值字段后面跟着的列表算不算字段的附录」这两条规则，现在在三个文件的四个地方各写一份近似实现。三处只要有一处漂移，就会出现「工具这样写、解析层那样读」的静默不一致：票 35 实施时就正好踩到 `Blocked by:` 列表被字段行拆开、写完读不回来的问题，靠临时补丁修好，规则本身仍是散的。

把这套规则收敛到一处，让写入与解析共用同一份判定。

## 现状

- `document.mjs` 的 `replaceHeaderField`：自带字段行正则与「字段后面跟列表块」的跳过判断，用于定位可见字段区末尾。
- `markdown.mjs` 的 `valueOfFieldLine`（字段行与值）、`visibleBlockedFieldValues`（`Blocked by:` 的列表收集，含 `listGapField` 字段跳过表）。
- `tools.mjs` 的 `insertVisibleFields`（`fieldAnchor` 字段锚点表、`listBlockAt`、`fieldListStart`）与 `replaceBlockedField`（`Blocked by:` 列表替换）。
- 三处各有一份 `Status|状态|Updated|更新时间|Labels?|Assignees?|...` 的键表，与 `markdown.mjs` 导出的 `STATUS_FIELD_PATTERN` / `TYPE_FIELD_PATTERN` / `UPDATED_FIELD_PATTERN` 并未全部复用。

## 要求

1. 在 `markdown.mjs` 里给出一份共用的字段行判定：给定一行，返回「不是字段行」或「字段值（可能为空）」。键表从既有的 `*_FIELD_PATTERN` 常量派生，不再各写一份。
2. 给出「某字段后面跟着的列表段」的共用判定（含 `Blocked by:`、空值字段、占位符 `—` 的既有口径），供写入侧定位插入点、解析侧收集依赖项同时使用。
3. `document.mjs`、`tools.mjs` 改为调用共用实现，删掉各自的近似正则；三个文件对同一行的判定结果必须相同。
4. 纯重构：改写前后的票据字节、工具回执、解析结论都不变。

## 验收判据

- [x] `document.mjs` / `tools.mjs` 中不再存在自己写的字段行正则与列表块判定，只调用 `markdown.mjs` 的共用实现。
- [x] 现有 `node --test "tests/*.test.mjs"` 一处断言不改就能全绿（若确有断言需要改，说明重构改变了行为，需回退重做）。
- [x] 新增用例覆盖共用判定本身：加粗/半角/全角冒号、空值字段、`Blocked by: 02` 行内写法、字段与列表之间夹着别的字段、围栏代码块内的伪字段行。
- [x] `skipped` 不增加。

## 不在本票范围

- 时间字段的写入与解析语义（票 34 / 票 35 已定稿，本票只搬规则不改语义）。
- 重命名或调整 `Updated` 等字段键。
- 面板侧的展示逻辑。

## 线索

- 规则现状：`markdown.mjs` 的 `valueOfFieldLine` / `visibleBlockedFieldValues`；`document.mjs` 的 `replaceHeaderField`；`tools.mjs` 的 `insertVisibleFields` / `listBlockAt` / `replaceBlockedField`。
- 键表常量：`markdown.mjs` 顶部的 `STATUS_FIELD_PATTERN`、`TYPE_FIELD_PATTERN`、`UPDATED_FIELD_PATTERN`，以及 `tools.mjs` 从 `markdown.mjs` 导入的同一组常量。
- 回归防线：`tests/markdown-tools.test.mjs` 的字节保真用例与 `Blocked by` 相关用例已覆盖主要行为，重构期间应保持不改断言跑通。

## Comments

### Copilot — 2026-11-29T11:37:42.344Z

## 实施结果

已完成并验证，状态转为 `done`。

- `markdown.mjs`：新增 `HEADER_FIELD_PATTERN` / `BLOCKED_BY_FIELD_PATTERN`（键表由既有 `*_FIELD_PATTERN` 派生）、`parseFieldLine`、`valueOfFieldLine`、`fieldListBlock`（返回 `value` / `inline` / `startIndex` / `endIndex` / `items` / `gapIndices`）；`visibleValues` 与 `visibleBlockedFieldValues` 改为调用它们，删掉 `listGapField` 等近似正则。
- `document.mjs`：`replaceVisibleField`、`replaceHeaderField`、`splitHeaderAndBody` 改用共用判定；`replaceHeaderField` 与 `replaceVisibleField` 一样保留结尾 `**`。
- `tools.mjs`：`visibleFieldExists`、`insertVisibleFields`、`replaceBlockedField`、`Updated` 兜底检测改用共用判定；`replaceBlockedField` 把夹在 `Blocked by:` 与列表之间的字段/注释行（`gapIndices`）原样保留到新列表之后，不再只保留 `Updated`。
- 双轴评审修正：① 间隙字段只在列表首项之前、且只对 `Blocked by` 跨越，列表之后的 `Updated` 不再把正文列表并入依赖；② `replaceBlockedField` 不丢夹层字段；③ `replaceHeaderField` 不丢结尾 `**`。
- 新增用例：共用判定（加粗/半角/全角冒号、空值、行内写法、夹层字段、围栏代码块）+ 夹层字段下 `blockedBy` 改写不丢 `**状态：**` 行。既有断言一处未改。

验证：`node --test "tests/*.test.mjs"` → 286 tests / 285 pass / 0 fail / 1 skipped（skipped 与基线一致）。

遗留（评审的判断类意见，未处理）：`document.mjs` / `tools.mjs` 里三处头部扫描循环形状相近；`fieldListBlock` 每次调用都重新剥离围栏代码块，调用方已有 `visible` 时有重复计算。均不影响行为，如需处理另开票。

## 第 64 行评审遗留处理记录

1. 三处头部扫描循环相近｜已合并｜2026-12-26｜[MCP 安全写入探索地图](../../mcp-safe-writing/map.md)。维护者确认 Q22–Q24，字段替换、插入和正文拆分共用定位规则，纳入 P0 局部修改基础，独立验证兼容性及未改区域保真。
2. fieldListBlock 重复剥离围栏｜已合并｜2026-12-26｜[MCP 安全写入探索地图](../../mcp-safe-writing/map.md)。维护者确认 Q22–Q24，与头部扫描共同探索同版本解析结果复用，对照批量扫描次数与耗时。

以上记录建议去向，尚未实施重构，原票完成结论不变。
