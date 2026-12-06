# 22: 将 Markdown 票据工具迁移到独立 MCP stdio server

Type: task
Status: done
Label: enhancement
Blocked by: None

**What to build:** 将四个本地 Markdown 结构化工具从 Canvas 会话注册中分离，作为独立 MCP stdio server 提供；保留原工具契约与工作区内路径安全边界。

- [x] Canvas 扩展只注册画布，不再注册 `matt_issue_create`、`matt_issue_get`、`matt_issue_list`、`matt_issue_patch`。
- [x] 独立 server 经 stdio 提供 MCP 初始化、工具列表和工具调用；默认协议版本为 `2024-11-05`。
- [x] 工具根优先取参数 `root`（本地绝对路径），省略时取 server 进程 `process.cwd()`，两者都经复用的根校验；文件操作仍限制在 `.scratch`。
- [x] `tools/call` 的非对象 `arguments` 按空对象交给 handler；消息处理器不直接操作标准流或终止进程。
- [x] 保留既有 Markdown 工具行为及断言覆盖，并通过约定测试集。

**Implementation boundary:** 不改面板 HTTP server、Markdown 解析与文档模块、UI、提示词、扩展清单或任何 MCP 客户端配置文件。

## 交付记录 2026-11-23

**验收结论:** 用户验收通过（2026-11-23）。

**变更文件:** 新增 `mcp-server.mjs`、`tools.mjs`、`workspace.mjs`、`document.mjs`、`tests/markdown-tools.test.mjs`；修改 `extension.mjs`（移除工具注册）、`server.mjs`（导出 `scanWorkspace`，写入逻辑上移）、`markdown.mjs`（导出解析函数）。

**验证:** `node --test ".github/extensions/matt-local-panel/tests/*.test.mjs"` → `58 tests / 57 pass / 1 skip / 0 fail`。项目内 `.mcp.json` 由使用者按需生成，不入库。

**未验证:** 未在 MCP 客户端真机会话中启动该 server，工具发现与调用由用户后续验证。
