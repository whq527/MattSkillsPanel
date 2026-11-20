# 画布与扩展接入调查

## 结论与证据边界

本记录归档本次研究 Agent 返回的公开接口调查，供[对应研究票](../issues/01-vscode-integration.md)及后续选型讨论引用。会话日期为用户提供的 2026-11-12；引用资料版本不同，不能据此推定目标机器版本或接口可用性。

研究报告支持继续讨论 Canvas、Webview 和结构化工具方案，但**尚未找到能识别目标 Copilot SDK 会话、读取其现有输入草稿并安全追加待发送提示词的公开接口证据**。这不是“平台绝对做不到”的证明，也不构成降低用户需求的决定。

研究 Agent 未能在其执行环境写入文件，因此本文件由主会话依据返回报告保存。主会话未独立重查外部来源或运行宿主验证；以下能力结论均为研究报告提供的证据摘要，而不是已完成的真机验收。

## 候选能力与一手来源

| 能力 | 研究报告提供的证据 | 限制与未验证项 |
| --- | --- | --- |
| SDK Canvas 卡片、下钻与预览 | Canvas 可承载 HTML 界面，提供动作及回调机制。[Canvas 文档](https://code.visualstudio.com/docs/agents/run/canvases)、[SDK 类型定义](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/src/canvas.ts#L19-L30) | Markdown 渲染、文件读取与变更刷新需要实际实现；研究未做本机运行验证。SDK 接口标记为实验性。 |
| Canvas 结构化动作与工具 | `createCanvas` 支持带 JSON Schema 的 Agent 动作；报告另指出 `joinSession({ tools: [...] })` 可注册工具。[动作与回调定义](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/src/canvas.ts#L33-L58) | 参数约束不是文件读写实现；工具处理器仍需实现校验、保存与结果核对。`joinSession` 的具体适用版本尚未在本记录中锁定。 |
| 会话关联 | Canvas 回调包含 `sessionId`。[回调生成定义](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/src/generated/rpc.ts#L13100-L13132) | 能辨认动作来源，不等于拥有该会话输入框草稿的读写权。 |
| 输入框上方按钮 | 未找到已发布的该位置公共插槽；所查源码中的 `chat/input/status` 在输入框下方，其他相关入口有 proposed 限制。[菜单注册源码](https://github.com/microsoft/vscode/blob/15f8b54d0d15b89ca885e2aa87800848a53050f6/src/vs/workbench/services/actions/common/menusExtensionPoint.ts#L145-L150) | 不能据此保证在目标 SDK 会话显示独立按钮；[proposed API](https://code.visualstudio.com/api/advanced-topics/using-proposed-api)有启用和分发限制。 |
| 独立 VS Code 扩展界面 | [Webview](https://code.visualstudio.com/api/extension-guides/webview)支持自定义界面与宿主消息通信 | 这是界面承载能力，不证明能修改 SDK 会话草稿。 |
| VS Code 扩展提供 Agent 工具 | [LM tools](https://code.visualstudio.com/api/extension-guides/ai/tools)及[Copilot harness 的扩展工具说明](https://code.visualstudio.com/docs/agents/run/tools#_add-extension-tools-for-the-copilot-harness)提供相关接入依据 | 必须区分扩展工具在连接客户端可用与在目标 SDK 会话实际注册成功；本次未验证配置或会话中的可见性。 |
| MCP 工具 | [MCP 集成说明](https://code.visualstudio.com/api/extension-guides/ai/mcp)提供结构化工具接入途径 | MCP 不自动赋予输入框草稿访问权；具体工具在目标会话的可用性仍需验证。 |

### 本机 Canvas 说明线索

研究 Agent 引用了以下本机说明：

`C:\Users\eastwell\AppData\Roaming\Code\agentPlugins\vscode-synced-customization-agent-host-copilotcli-1671705238\2101839883\skills\create-canvas\SKILL.md`

报告引用其第 44–59、61–75 行：页面是普通 Web 内容，没有特权宿主桥，可通过同源 HTTP 或 SSE 通信。这仅是本机说明的调查结果，不是本机已执行成功的证据。

## 不能替代草稿追加的机制

研究报告区分了三件事：打开聊天、提交消息，以及修改待发送输入。不能因某个命令能打开或发送聊天，就认定它能保留并追加当前 SDK 草稿。

尤其是 `chat.open`：

- 所查源码的 partial query 分支调用 `setInput`；非 partial 分支会提交。该事实不能证明“读取旧草稿后追加”。
- 目标由相关 widget 选择逻辑决定，不是本需求所需的、已证明与特定 SDK 会话绑定的目标定位。
- 依据：[命令源码中的输入处理](https://github.com/microsoft/vscode/blob/15f8b54d0d15b89ca885e2aa87800848a53050f6/src/vs/workbench/contrib/chat/browser/actions/chatActions.ts#L301-L305)、[后续执行分支](https://github.com/microsoft/vscode/blob/15f8b54d0d15b89ca885e2aa87800848a53050f6/src/vs/workbench/contrib/chat/browser/actions/chatActions.ts#L441-L456)。

把快捷按钮移到面板顶部只能解决位置问题，不能补足尚未证明的草稿访问能力。剪贴板、模拟点击或其他私有界面操作均不能在未经用户重新确认的情况下当作已满足需求的替代方案。

## 版本与运行前提

- [Canvas 文档](https://code.visualstudio.com/docs/agents/run/canvases)列出的前提包括启用 `chat.canvases.enabled`、使用 Copilot harness 并初始化会话；Canvas 与打开它的聊天关联。
- 研究报告查到[VS Code 1.142 发布说明](https://code.visualstudio.com/updates/v1_142)列出 Canvas Preview，但没有证明它是绝对最低版本。
- 没有核验本机实际 VS Code 版本、相关设置、SDK 版本或已安装扩展的运行能力。
- SDK 实验性接口与 proposed VS Code API 的稳定性、安装和分发条件必须在选型时显式考虑，不能当作稳定公共契约。

## 留给后续决策的问题

1. 在尚无草稿安全追加证据的情况下，是先要求补充可验证的官方接入依据，还是由用户重新讨论首版交互边界？不能由研究 Agent 或主会话擅自降低要求。
2. 只有接入前提明确后，才能选择 Canvas、扩展或最小组合；目前没有任何候选被认定满足全部首版能力。
3. 目标宿主版本、是否接受实验性接口、支持的工作区环境及分发方式仍需用户决定。

这些问题分别由已有的[提示词按钮决策票](../issues/04-prompt-actions.md)和[宿主选型决策票](../issues/06-host-selection.md)承接，不在研究记录中代替用户作答。
