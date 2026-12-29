# 02: 确定待办清单 MCP 工具契约、权限边界与多宿主说明同步

Type: grilling
Status: open
Label: wayfinder:grilling
Blocked by: 01
Updated: 2026-12-29 16:30:12

## Question

基于「敲定待办清单数据模型、Markdown 存储格式与双端并发策略」定下的文件结构与并发语义，需要敲定 `matt` MCP 服务上的独立待办工具契约与多宿主分发边界：

- **工具拆分与命名**：新增哪几个独立工具（例如列表/扫描、新增、更新/编辑与挂载票据引用、是否暴露删除工具），命名与参数风格如何与现有 `issue_*` 工具保持一致，且每项强制显式传入 `root` 与必要的乐观并发指纹？
- **只读扫描输出设计**：会话调用只读扫描以了解「用户预计还要做什么」时，默认返回精简列表还是完整正文，是否需要状态筛选、分页或字符上限保护，以便低开销融入日常会话？
- **写权限与安全边界**：Agent 在什么条件下允许新增、编辑、挂载票据引用，以及删除权如何受限（不提供删除工具，还是提供但通过规则/参数强约束仅在用户明确授权时调用）？
- **面板内部接口与多宿主同步**：面板 HTTP 侧与 MCP App 侧如何复用同一底层读写服务（区分面板内部读写端点与公开给会话的 MCP 工具）；Antigravity 插件规则（`antigravity-plugin/rules/AGENTS.md`）、Codex 插件说明（`codex-plugin/skills/issue-operations/SKILL.md`）及 `mcp-server.mjs` 指令需要同步哪些内容？
