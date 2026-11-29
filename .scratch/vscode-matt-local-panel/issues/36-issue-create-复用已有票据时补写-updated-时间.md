# 36: issue_create 复用已有票据时补写 Updated 时间

Type: task
Status: done
Label: bug
Blocked by: —
Assignees: Copilot
Updated: 2026-11-29 17:38:32
## 要构建什么

`issue_create` 命中已有票据并返回 `reused: true` 时，票面时间也应当是真实的最后修改时间。现在复用分支只把旧文件原样交回，被复用的旧票会长期停在**没有 `Updated`** 的状态，列表排序只能一直回退文件时间，与票 35「只要改动经过工具，票面时间就是真实修改时间」的口径不一致。

## 现状

- `tools.mjs` 的 `createIssue` 只有新建路径调用 `createMarkdown` 写入时间戳；复用一个已存在的 `spec.md` / `map.md` / 票据时直接返回原内容。
- 复用分支的回执仍是 `saved`，调用方看不出这张票的时间没被维护。
- 票 35 复核时作为遗留项记录，未在本票之前处理。

## 要求

1. 复用分支在返回前把 `Updated` 刷新为工具注入时钟的当前时间，沿用票 35 的写入路径（`replaceHeaderField` + `formatUpdatedValue`），不另写一套。
2. 复用但内容已经一致（除时间外无差异）时，也要刷新时间——复用本身就代表「这次工具确实碰过这张票」。
3. 回执里带上 `updatedAt`，并像新建路径一样做读回核对；时间写不进去要按读回不符处理，不能仍回 `saved`。
4. 不改动除 `Updated` 以外的任何字节，BOM 与换行风格保持原样。

## 验收判据

- [x] 对已存在且没有 `Updated` 的票据调用 `issue_create`，返回 `reused: true`，文件里出现当前工具时钟的 `Updated` 行。
- [x] 对已有过期 `Updated` 的票据复用后，该值刷新为当前工具时钟时间，且文件里只有一行 `Updated`。
- [x] 复用回执的 `updatedAt` 与文件内容一致；读回不符时回执不是 `saved`。
- [x] 复用写入不改变 BOM 状态与换行风格（沿用现有字节保真用例的断言方式）。
- [x] `node --test "tests/*.test.mjs"` 全绿，`skipped` 不增加。

## 不在本票范围

- 时间字段的解析与父级汇总（票 34）、写入与模板同步（票 35，已完成）。
- 给仓库里已有的历史票据批量补时间。
- 复用分支要不要顺带校验票据格式合法性（现状已由解析层负责，本票不改）。

## 线索

- 复用处：`tools.mjs` 的 `createIssue` 里 `reused: true` 的返回分支，以及 `createMarkdown` 的调用条件。
- 写入与核对：`replaceHeaderField`（`document.mjs`）、`formatUpdatedValue` / `parseUpdatedValue`（`markdown.mjs`）、`patchIssue` 里既有的读回核对段。
- 测试：`tests/markdown-tools.test.mjs`，可仿照 `issue_create stamps Updated on every object kind and issue_patch refreshes it` 用注入固定时钟。

## Comments

### Copilot — 2026-11-29T09:38:32.777Z

## 实施结果

已完成并验证，状态转为 `done`。

- `tools.mjs`：`createIssue` 提取 `writeTargetFile` 与 `reuseExisting`，在 `spec` / `map` 与 `ticket` 两条 `reused: true` 分支返回前，调用 `replaceHeaderField(lines, UPDATED_FIELD_PATTERN, updated, existing.eol)` 将 `Updated` 刷新为工具注入时钟的当前时间，并以 `writeDocument({ text: markdown, bom: existing.bom })` 原子写回；随后做字节/BOM 与 `parseUpdatedValue(updated) === reparsed.fieldUpdatedAt` 读回核对，核对不符返回 `partial`，核对通过则在 `saved` 回执中返回最新 `digest` 与 `updatedAt`。
- `tests/markdown-tools.test.mjs`：新增 3 条测试覆盖三类对象无 `Updated` 首次复用补写与过期 `Updated` 再次复用原地刷新、重复 `Updated` 导致读回不符时返回 `partial` 而非 `saved`、以及 CRLF / LF / BOM / 无末尾换行四类文档复用时的字节保真。
- 验证：`node --test "tests/*.test.mjs"` → **285 tests / 284 pass / 0 fail / 1 skipped**（`skipped` 不增加）。

