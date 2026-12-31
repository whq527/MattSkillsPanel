# 05: 定夺 panel-service 拆分与 HTTP/MCP 传输边界

Type: grilling
Status: open
Blocked by: 04
Updated: 2026-12-31 18:12:29

## Question

在保持四端外部工具名、HTTP 路由、JSON schema、错误结构与现有并发/限流语义不变的前提下，`panel-service.mjs` 的域拆分与传输层去重应如何落地？

已知事实：`panel-service.mjs` 约 1,948 行、约 48 个方法，`createPanelService` 从 `634` 行覆盖到 `1948` 行，混合扫描快照/实例 LRU 与队列、对象读取/搜索、待办、项目文档、Git 转发、提示词/技能、顺序投影；Git 限流与实例串行队列（`779-833`）和业务方法交织。`server.mjs:195-443` 约 38 条路由，`mcp-apps.mjs:265-1250` 约 40 个 `panel_*` 工具，两个 host adapter 再各写一遍参数拼装（`http-host-adapter.mjs:183-286`、`mcp-app-host-adapter.mjs:652-788`，Git 参数展开在 `200-258` 与 `688-747` 近乎逐行重复）。校验/回执方言至少四套（`tools.mjs:22,34-36`、`todo-tools.mjs:82-122`、`panel-service.mjs:1213-1234`、传输层 `mcp-server.mjs:34-44`、`mcp-apps.mjs:216-238`、`server.mjs:18-30,446-458`）。

需要拍板：
1. `panel-service` 是保持单门面、内部按域拆文件/对象，还是拆出独立的视图会话服务（实例、队列、限流、快照、顺序投影）？先拆哪些纯函数域，哪些状态机最后动？
2. HTTP 路由、MCP 工具与两个宿主 adapter 是否改为单一操作清单生成，还是保留手写并增加端点×工具契约测试？外部契约如何锁定？
3. 四套参数校验/回执构造共享到什么程度，哪些序列化结构、错误文案与传输行为必须各自保留？

依赖前置：本票使用《定夺票据读取与文件写入的共享内核》的内核边界结论，待其解决后再讨论。交付：拆分边界、保留的外部契约、方案比较与迁移/验收顺序。

关联[探索地图](../map.md) · 事实基线：[可维护性只读基线](../research/01-maintainability-baseline.md)（只读审计，不替本票拍板）。
