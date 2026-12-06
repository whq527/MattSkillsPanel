# 1. 结构化工具的写入根来自显式 `root` 参数，缺省用进程工作目录

日期：2026-02-14

## 状态

已接受

## 背景

结构化 Markdown 工具需要知道往哪个目录写。迁移到独立 MCP server 之后，可选来源有三个：

1. 工具参数里的 `root`。
2. MCP server 进程的工作目录（由客户端启动 server 时的 `cwd` 决定）。
3. 面板打开时用户确认过的项目根。

第三个随画布扩展一起被放弃（理由见「被放弃的方案」）。第二个在项目内 `.mcp.json` 部署时可靠（host 会把 `cwd` 填成工作区根），但用户区部署时子进程继承 `copilot-runtime.exe` 的 `cwd`，不可预测。第一个是唯一在两种部署下都成立的来源。

同时，Copilot SDK 的 `ToolHandler` 收到的 `ToolInvocation` 只有 `sessionId`、`toolCallId`、`toolName` 与 `arguments`，**不含任何路径信息**。工具要拿路径，本身就必须从参数或进程状态取。

## 决策

四个 Markdown 工具由独立 MCP stdio server 提供，不再注册到 Canvas 会话。

写入根优先取工具参数 `root`（本地绝对路径，由用户在写入前确认）；省略时取 MCP server 进程的 `process.cwd()`（项目内 `.mcp.json` 部署时 host 会把它填成工作区根）。

两者都经同一 `validateWorkspaceRoot`：拒 URI / UNC / `~` / 相对路径 / 符号链接，返回 `fs.realpath`；读写仍限制在该根的 `.scratch` 子树内。根不可用时返回 `rejected` + `reason: workspace_unavailable`，不猜其他位置。

## 影响

- 工具与画布生命周期彻底解耦：面板没打开过也能读写信票，工具不再依赖会话到画布的映射。
- `root` 的确认责任转移给调用方。Agent 必须在写入前询问用户，这是有意保留的摩擦：确认根的时机仍然显式地放在人手里，只是从「打开面板」变成「回答一次提问」。
- 用户区部署（`~/.copilot/extensions/`）成为可能：该形态下子进程 `cwd` 不可预测，`root` 是唯一的根来源。
- 项目内 `.mcp.json` 部署时，`cwd` 由 host 填成工作区根，因此可以省略 `root`；这条捷径只在用户明确表示「就是当前项目」时才允许使用。
- 根校验逻辑必须与面板共用同一实现（`workspace.mjs`），不能各自维护一份，否则会出现面板显示 A 而工具写入 B。

## 备选方案

- **写入根只来自 MCP server 的 `cwd`**：用户区部署时 `cwd` 继承 `copilot-runtime.exe`，不可预测，工具将永远返回 `workspace_unavailable`。作为唯一来源不成立；仅作为 `root` 省略时的缺省值保留。
- **使用扩展进程工作目录**：在 VS Code 扩展宿主里不可靠，且无法与用户在面板里的选择保持一致。拒绝。
- **只用 `metadata.snapshot()`**：接口标为实验性，且其 `workspacePath` 是 infinite-session 状态目录而非项目根，需要额外判断才能用对。独立 MCP server 也没有这个会话上下文。拒绝。

## 被放弃的方案

本节记录迁移前的 Canvas 侧设计为何被放弃。

- **继续把工具注册在 Canvas 扩展中**：写入根靠 `createSessionRootResolver`（sessionId → canvas instanceId → `panel.getRoot()`，再兜底 `metadata.snapshot()`）推断。放弃原因：一是写入依赖画布必须先打开，产生时序耦合；二是实测扩展 `ready` 与首条会话消息仅差 32 ms，工具未到达模型；三是用户区部署时画布侧完全没有会话上下文。
- **接受工具参数中的 `root` 是「把路径安全交给模型」**：这个判断不成立。`root` 不是模型自由决定的任意路径，而是用户在写入前确认过的绝对路径，且仍受 `validateWorkspaceRoot` 强制约束（拒 URI / UNC / `~` / 相对路径 / 符号链接，返回 `fs.realpath`）。因此接受 `root` 不等于放弃路径安全。
- **沿用 Canvas 的 `metadata.snapshot()` 兜底**：该接口与 Canvas 会话绑定且为实验性；独立 MCP server 没有相同会话上下文，不能作为其路径来源。
- **从进程目录或全局默认目录推断项目**：未经用户确认的进程目录或全局默认位置不能作为不受校验的隐式路径；项目内 MCP 配置显式设置的 `cwd` 则按决策一节的相同根校验处理。
