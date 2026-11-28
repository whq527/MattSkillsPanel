# 25: 修复 parseMattMarkdown 的 parentKind 未参与 Type 推断

Type: task
Status: needs-triage
Label: bug, needs-triage
Blocked by: —
**What to fix:** `parseMattMarkdown` 在缺 `Type` 的票据上，`parentKind` 参数有时不参与 `ticketType` 推断：同样入参、同样正文，一次推出 `task`，另一次推出 `null`，导致「归属父对象」结论不稳定。

## 现象

- `tests/markdown-server.test.mjs` 的 `tickets from the current to-tickets template infer task Type and preserve Category` 因此挂起（`test.skip`）。
- 真实文件：`**Status:** ready-for-agent` 的票据，在 spec.md 与 map.md 并存的目录里落进「未知父级」，identification 降级；同内容在只存在 spec.md 的目录里却能正确归到 spec。
- 直接调用 `parseMattMarkdown({ ..., parentKind: 'spec' })` 多数情况推出 `task`，但经过 `tools.mjs` 的 `parseRecord` 或 `server.mjs` 的扫描链路时有概率得到 `null`。

## 当前兜底（非根治）

`server.mjs` 的扫描段加了一次「靶向重解析」：缺 `Type` 且目录只剩一种容器时，带 `parentKind` 再解析一次，只有真的推出 Type 才采用。`tools.mjs` 的 `parseRecord` 靠「先解析出 Type → 决定父对象 → 再解析」两遍绕开。两处都是绕过，缺陷本体仍在。

## 要求

- 让 `parentKind` 成为 `ticketType` 推断的稳定输入：给定同一 `markdown` 与同一 `parentKind`，推断结果必须可复现。
- 保持既有行为：`claimed` / `wontfix` / triage 五态在无 `parentKind` 时不做归属猜测；显式 `Type` 永远优先于推断。
- 恢复并跑通上面那条挂起用例，去掉 `server.mjs` 里的靶向重解析兜底。
- 不改动 `docs/agents/triage-labels.md` 与终态口径（`done`/`resolved`/`wontfix`/`closed` 已在别处统一）。

## 线索

- 推断段落：`markdown.mjs` 的 `inferredType` 计算。
- 复现入口：`parseRecord`（`tools.mjs`）、扫描段两遍解析（`server.mjs`）、`parseMattMarkdown` 直接调用三条路径行为不一致。
