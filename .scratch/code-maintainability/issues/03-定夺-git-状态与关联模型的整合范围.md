# 03: 定夺 Git 状态与关联模型的整合范围

Type: grilling
Status: open
Blocked by: 01
Updated: 2026-12-31 18:12:29

## Question

Git 纯模型层（`git-view-state.mjs`、`git-link-view-state.mjs`、`git-readonly.mjs`、`commit-ticket-links.mjs`）应保留哪些入口与契约，内部整合到什么程度？

已知事实：`git-link-view-state.mjs` 2,138 行、49 个导出，同文件两方向状态机近乎同构（`sync` 427-466 vs 1406-1439；`begin` 485-527 vs 1458-1502；`apply/fail` 539-634 vs 1504-1597；切换作废 984-1035 vs 2104-2137）。差异有业务含义：提交方向同步失效关闭浏览（`453-455`），票据方向保留浏览（`1428-1432`）。`git-readonly.mjs` 2,711 行、57 个顶层函数，混有执行核、路径安全、目标解析、解析器与查询；路径相等规则分散在三处（`git-link-view-state.mjs:42-51`、`git-view-state.mjs:662-676`、`git-readonly.mjs:117-125`）；Diff 行号/统计在服务端与客户端 `git-view-state.mjs:422-475` 各解析一次；`commit-ticket-links.mjs:582-772` 与 `992-1184` 的收口/歧义合并逻辑重复。`docs/git-workflow-acceptance.md:55` 已把重复状态机列为后续整理项。

需要拍板：
1. 两套关联状态机是抽内部纯 kernel + 两方向 facade，还是参数化合并；哪些差异（关闭/保留浏览、详情类型、browse 持久化等）是不可改变的产品契约？
2. `git-readonly.mjs` 是否按 exec/target/parser/query 拆分并保留旧入口 re-export，还是只在文件内抽取？
3. Diff 统计/行号解析、路径比较、提交关联收口是否统一为共享纯函数；服务端计数与客户端行号的既有差异如何处理？
4. 是否保留现有导出作为 facade，避免无谓改动构建清单与客户端接线测试？

依赖前置：本票等待《定夺源码结构测试的迁移边界》结论后再讨论。交付：整合清单、保留契约、不可合并差异与回归验收要点。

关联[探索地图](../map.md) · 事实基线：[可维护性只读基线](../research/01-maintainability-baseline.md)（只读审计，不替本票拍板）。
