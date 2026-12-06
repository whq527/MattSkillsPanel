# 32: patch 同时改 type 与 blockedBy 时按生效 Type 校验依赖

Type: task
Status: done
Label: enhancement
Blocked by: —
Assignees: Copilot
## 现象

`patch` 同一次调用里同时传 `type` 与 `blockedBy` 时，两处校验用的是不同的 Type：

- `checkedBlockedBy(args.blockedBy, kind, effectiveType)` 用的是**新** Type（已按 `type` 参数取值）；
- 之后 `dependencyGraphError(..., blockedByKind(kind, parsed.ticketType), ...)` 用的是 `parseRecord` 出来的**旧** Type。

当前允许表里路径依赖对 `spec` / `ticket` / `map-ticket` 都一样放行，整数票号也不受 Type 影响，所以现在两处结论恰好总是一致、没有可观察的错误。但这是潜在的口径分裂：一旦允许表按 Type 分叉，就会出现「字段校验通过、图校验按旧类型判」的错配。

## 要求

- `patch` 里算依赖 owner 的 Type 与 `checkedBlockedBy` 用同一个「生效 Type」：同时传 `type` 时取新值，否则取解析结果。
- 只改 `type`、不动 `blockedBy` 时不重查旧依赖（路径依赖对 `task` 与决策票通用，整数票号与 Type 无关），保持现状。
- 补一条用例钉住这个口径：同时传 `type` 与 `blockedBy` 时，依赖校验按新 Type 走（至少覆盖 `task` → 决策票方向的路径依赖与整数票号两种情况）。

## 不在本票范围

- 依赖允许表本身（spec / 决策票 / 实施票可互相引用哪些目标）；
- 扫描与解析口径（票 25 / 26）；
- `issue_create` 的依赖校验（它本来就用请求里的 `ticketType`，没有新旧之分）。

## 线索

- `tools.mjs` 的 `patchIssue`：`checkedBlockedBy` 调用处与 `dependencyGraphError` 调用处；
- `tools.mjs` 的 `blockedByKind(kind, ticketType)`。

## Comments

### Copilot — 2026-11-29T03:44:16.483Z

## 完成记录（2026-11-29）

### 实现

- `tools.mjs` 的 `patchIssue`：`dependencyGraphError` 的 owner 从 `blockedByKind(kind, parsed.ticketType)` 改为 `blockedByKind(kind, effectiveType)`，与前面 `checkedBlockedBy` 使用同一个「生效 Type」。只改 `type` 不动 `blockedBy` 时行为不变。
- 新增用例 `patching type and blockedBy together checks dependencies against the new Type`：同时传 `type` 与路径依赖（`task → grilling`、`grilling → task` 两个方向），确认写回成功且 `fields.blockedBy` 与预期一致。

### 需要知会：这条用例钉不住两个口径的差异

已实测验证：把这一行临时改回 `parsed.ticketType`，**用例仍全绿**。原因是 `checkedBlockedBy` 的放行条件（`spec` / `ticket` / `map-ticket` 都允许路径）与 `dependencyGraphError` 的目标校验都不看 Type 分支，当前允许表下两处**恒等价**。

也就是说：

- 本次改动是**口径统一**（消除潜在分裂），不是修复一个可观察的缺陷；
- 用例只能固定「同时改 type 与依赖的写回行为」，**不能**阻止未来有人把 owner 取值改回去；真正能阻止的只有以后允许表按 Type 分叉时再补用例。

### 验证

- `node --test "tests/*.test.mjs"`：254 例 / 253 通过 / 0 失败 / 1 skipped（Windows ACL）。

### 遗留

- 依赖允许表若将来按 Type 分叉（例如决策票不许引用实施票），需要同时补 owner 口径的守护用例。

