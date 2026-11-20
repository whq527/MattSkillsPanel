# 当前 SDK 草稿追加补证

## 研究范围与证据等级

本记录供[补证当前 SDK 会话草稿能否安全追加](../issues/11-current-sdk-draft-append.md)与[宿主选型](../issues/06-host-selection.md)使用，日期为 2026-11-13。用户本轮确认当前会话保留原文并追加仍是首版硬门槛，首版仅面向 Windows 本地单文件夹，面板浏览不能依赖已有聊天。

既有接入研究未提供“目标 SDK 会话定位—当前 composer 草稿—保留原文追加—不发送”的完整链，因此限定范围重新研究一次。本文件由主会话依据只读研究子 Agent 的返回报告保存；子 Agent 报告其环境无法写入文件。外部来源未由主会话独立复核，以下源码线索不代表已完成本机运行验证。

主会话只读取得本机 VS Code 可执行文件 ProductVersion 与 FileVersion，二者仍为 1.146.0。未读取会话正文、草稿、日志或凭证，未执行聊天命令、连接已有会话或发送消息；未创建研究分支、提交或推送。

## 结论

尚未证实独立面板通过受支持接口可靠识别用户指定的当前 SDK 会话及其 composer，并保留现有待发送文字追加提示词的完整路径。没有证实不等于证明平台绝对不支持。

### AHP 草稿能力是新线索，不是完整扩展接入契约

研究报告指出，公开 Agent Host Protocol 包含 `ChatState.draft` 与 `chat/draftChanged`，写入内容为完整 `Message`；客户端可以延迟同步。所查证据没有给出原子追加或比较交换契约，因此不能把读取协议状态后替换整个草稿直接视为满足“保留当前输入”的保证。

来源：

- [Chat channel 草稿协议](https://github.com/microsoft/agent-host-protocol/blob/cec701c1ee955fbf8ec96a9cd446e02aed8889fc/docs/specification/chat-channel.md#L63-L67)。
- [draftChanged 动作](https://github.com/microsoft/agent-host-protocol/blob/cec701c1ee955fbf8ec96a9cd446e02aed8889fc/types/channels-chat/actions.ts#L844-L866)。

研究报告另指出，VS Code 1.146.0 对应源码存在输入模型与远端草稿双向同步：远端草稿可以应用到输入模型，但本地有未同步编辑时会跳过远端更新，由本地后续发布。该行为说明必须考察用户当前可见输入与协议状态是否一致；不能只验证某个 RPC 可以写入。

来源：

- [草稿同步实现](https://github.com/microsoft/vscode/blob/69047191fc427f2f92828279aae1d90d8eeda7ab/src/vs/workbench/contrib/chat/browser/agentSessions/agentHost/agentHostSessionHandler.ts#L7423-L7443)。
- [本地编辑与远端更新处理](https://github.com/microsoft/vscode/blob/69047191fc427f2f92828279aae1d90d8eeda7ab/src/vs/workbench/contrib/chat/browser/agentSessions/agentHost/agentHostSessionHandler.ts#L7491-L7539)。

尚未证实的关键入口包括：独立扩展受支持地连接已有 VS Code Agent Host、获得用户确认的活动 chat URI，以及该 URI 与用户希望接收提示词的 SDK composer 的可靠映射。协议公开不等于 VS Code 已向第三方扩展公开上述连接与定位能力。

### 已有命令与 SDK 方法不能替代

研究报告指出，原生 Chat 的 `chat.open` partial 分支设置输入，并不证明保留旧输入追加；`preserveInput` 分支虽保留输入，却会提交消息。widget 目标受最后焦点或回退视图影响，也不是本需求已证实的 SDK 会话定位契约。

来源：

- [命令输入处理](https://github.com/microsoft/vscode/blob/69047191fc427f2f92828279aae1d90d8eeda7ab/src/vs/workbench/contrib/chat/browser/actions/chatActions.ts#L300-L305)。
- [预填与提交分支](https://github.com/microsoft/vscode/blob/69047191fc427f2f92828279aae1d90d8eeda7ab/src/vs/workbench/contrib/chat/browser/actions/chatActions.ts#L438-L455)。

SDK 的 `getForegroundSessionId` 在所引文档中针对 TUI，不能直接等同 VS Code Agents 窗口的当前输入目标。

来源：[SDK 前台会话接口说明](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/README.md#L513-L519)。

通过公开 `executeCommand` 调用内部命令不会使该命令的参数与行为成为稳定扩展契约；proposed API 也不是稳定发布保证。

来源：[Proposed API 限制](https://code.visualstudio.com/api/advanced-topics/using-proposed-api)。

### 宿主与工具约束

- 所查 Canvas 官方会话内打开路径要求 Copilot harness 会话，且先发送首条消息；这条路径本身不能证明“尚未开始 SDK 对话也可独立浏览面板”。本次研究没有核实外部 Node.js 脚本启动路径，不能据此排除所有 Canvas 方案。来源：[Canvas 前提](https://code.visualstudio.com/docs/agents/run/canvases#_prerequisites)。
- 独立扩展可以创建 Webview，不依赖聊天打开；但 Webview 本身不赋予草稿访问权限。来源：[Webview 指南](https://code.visualstudio.com/api/extension-guides/webview)。
- 扩展工具与 MCP 文档提供 Copilot harness 接入依据，实际可见性仍受连接、配置及权限约束；工具可用不等于可以操作输入草稿。来源：[Copilot harness 扩展工具](https://code.visualstudio.com/docs/agents/run/tools#_add-extension-tools-for-the-copilot-harness)、[MCP 集成](https://code.visualstudio.com/api/extension-guides/ai/mcp)。

## 未验证与停止边界

1. 未证实第三方独立扩展受支持地连接已有 VS Code Agent Host、定位当前 SDK composer 的完整入口。
2. 未证实协议草稿与用户当前输入一致，以及更新时不会丢失本地尚未同步文字。
3. 未验证会话切换、关闭和目标不确定时能可靠停止，未验证不会发送或修改其他会话。
4. 1.146.0 只是本机文件版本与源码调查锚点，不是最低支持版本，也未被验收为支持版本。

以后若出现具体可测的完整入口，应先制定隔离验证计划并取得授权，验证准确目标、原文保留、追加格式、未发送和错误目标停止行为。当前缺口不能仅靠重复调用预填命令来验证，也不批准以 UI 自动化、复制、新会话预填或独立 SDK 客户端代替既有 VS Code 当前草稿。

本研究以“补证结果与未知部分已记录”收口，不表示硬门槛通过、宿主选型成功或产品开发获批。
