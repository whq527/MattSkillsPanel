# 05: Antigravity面板全量功能对齐（搜索、模板、技能目录与工作区管理）

Type: task
Status: done
Label: enhancement
Blocked by: 04
Assignees: agent
Updated: 2026-12-02 23:07:50
## What to build

在票据 04 已打通的 MCP App 端到端链路上，补齐剩余全部面板业务能力的应用私有接口与前端适配对接，使 Antigravity 面板与现有浏览器/Canvas 面板达到**全量功能对齐**，能够彻底替代独立浏览器窗口。

- **全量应用私有工具（全部标记 `visibility: ["app"]`，对模型完全隐藏）**：
  - **正文搜索**：复用票据 01 的正文缓存与共享检索纯函数，完整支持正文命中计数、本视图/全库命中提示、不可读计数、预览高亮联动与自定义滚动条命中刻度；
  - **最新交接文档**：支持查询并返回当前工作区最新交接文档，供对应快捷提示词动作复用；
  - **提示词模板管理**：支持读取内置默认与用户覆盖模板、实时预览渲染结果、保存自定义覆盖并立即落盘至插件数据目录（或环境变量覆盖目录），绝不污染任务工作区或只读安装目录；
  - **技能目录与双语详情**：支持读取内置只读技能目录索引及单条技能中英双语全文详情（不修改现有全局技能目录）；
  - **最近工作区与打开项目目录**：支持读取与移除最近工作区记录（落盘至插件数据目录），以及调起系统文件管理器打开当前工作区目录。
- **前端 MCP App 适配器补齐**：将上述全部操作接入 MCP App 传输通道，确保在单源码驱动下，卡片列表、状态/Type/Label 筛选、文本筛选、正文搜索、父子分组与分别排序、子票浮动返回父票、Markdown 预览、提示词模板编辑预览、双语技能目录、工作区切换与最近工作区管理全部端到端工作。
- **保持工具可见性红线**：模型可见工具清单仍严格停留在 5 个（4 个票据工具 + `open_panel`），不向模型暴露任何内部面板工具；默认非 UI 模式仍严格停留在 4 个票据工具。

## Acceptance criteria

- [x] MCP 插件 UI 模式下，`tools/list` 对模型可见工具仍严格为 5 个，新增的正文搜索、交接文档、模板、技能目录、最近工作区与打开工作区目录接口全部标记 `visibility: ["app"]`
- [x] 通过 MCP JSON-RPC 协议测试验证：正文搜索（含不可读统计与切根清空）、最新交接文档、提示词模板读取/预览/保存、技能目录索引与双语详情、最近工作区读取与移除，其返回语义与既有 HTTP 接口完全一致
- [x] 在指定插件数据目录（及环境变量覆盖目录）运行上述写入操作（保存模板覆盖、更新/移除最近工作区）时，仅写入目标数据目录，绝不写入任务工作区或只读安装目录
- [x] 前端 MCP App 适配层契约测试覆盖上述全量交互路径，验证单文件 HTML 构建产物包含最新完整交互且体积仍远低于 10 MiB
- [x] 既有全部 23 组自动化测试与新增协议/适配测试全部通过，VS Code 与独立浏览器行为零回归

## Comments

### agent — 2026-12-02T15:07:50.680Z

已完成实施、单文件构建校验、全量回归测试与 Standards + Spec 双轴独立代码审查，全部验收判据已满足并关闭票据：
- 在 `mcp-apps.mjs` 新增 11 个全部标记 `visibility: ["app"]` 的应用私有工具（`panel_search`、`panel_get_handoff`、`panel_open_workspace`、`panel_list_recent_workspaces`、`panel_remove_recent_workspace`、`panel_get_prompt_template_config`、`panel_get_prompt_templates`、`panel_preview_prompt_template`、`panel_save_prompt_template`、`panel_list_skills`、`panel_get_skill_detail`），全部直接复用 `panel-service.mjs` 服务层；UI 模式模型可见工具严格保持 5 个，默认非 UI 模式严格保持 4 个。
- 在 `mcp-app-host-adapter.mjs` 移除未实现占位与临时缓存回退，将全部 `transport.*` 接口接入对应应用私有工具（实例相关操作 `search` / `getHandoff` / `openWorkspace` 支持过期自动单飞恢复，全局操作禁用实例恢复），并收紧 `captureSnapshotSideEffects` 仅由包含 `parents` 的快照响应更新 `lastKnownRoot`。
- 在 `tests/mcp-apps-server.test.mjs` 与 `tests/mcp-app-adapter.test.mjs` 补充与 HTTP `/api/*` 逐字段对齐的 JSON-RPC 协议测试（含不可读统计与切根清空）、`dataDirectory` 与 `MATT_PANEL_DATA_DIR` 持久化隔离测试、前端适配器全量契约及过期恢复测试，并验证单文件构建产物 `dist/antigravity-plugin/app.html` 包含全部新工具且体积为 614.8 KiB（远低于 10 MiB）。
- 全量 27 组测试套件复跑全绿：352 passed / 0 failed / 1 skipped（既有 Windows ACL 跳过）；Standards + Spec 双轴代码审查 0 问题通过；`client.js`、`server.mjs`、`http-host-adapter.mjs` 保持零改动，VS Code 与独立浏览器零回归。

