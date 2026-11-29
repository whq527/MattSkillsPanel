# 37: 收敛字段行与列表块判定到 markdown.mjs 一处共用

Type: task
Status: ready-for-agent
Label: enhancement, ready-for-agent
Blocked by: —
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

- [ ] `document.mjs` / `tools.mjs` 中不再存在自己写的字段行正则与列表块判定，只调用 `markdown.mjs` 的共用实现。
- [ ] 现有 `node --test "tests/*.test.mjs"` 一处断言不改就能全绿（若确有断言需要改，说明重构改变了行为，需回退重做）。
- [ ] 新增用例覆盖共用判定本身：加粗/半角/全角冒号、空值字段、`Blocked by: 02` 行内写法、字段与列表之间夹着别的字段、围栏代码块内的伪字段行。
- [ ] `skipped` 不增加。

## 不在本票范围

- 时间字段的写入与解析语义（票 34 / 票 35 已定稿，本票只搬规则不改语义）。
- 重命名或调整 `Updated` 等字段键。
- 面板侧的展示逻辑。

## 线索

- 规则现状：`markdown.mjs` 的 `valueOfFieldLine` / `visibleBlockedFieldValues`；`document.mjs` 的 `replaceHeaderField`；`tools.mjs` 的 `insertVisibleFields` / `listBlockAt` / `replaceBlockedField`。
- 键表常量：`markdown.mjs` 顶部的 `STATUS_FIELD_PATTERN`、`TYPE_FIELD_PATTERN`、`UPDATED_FIELD_PATTERN`，以及 `tools.mjs` 从 `markdown.mjs` 导入的同一组常量。
- 回归防线：`tests/markdown-tools.test.mjs` 的字节保真用例与 `Blocked by` 相关用例已覆盖主要行为，重构期间应保持不改断言跑通。
