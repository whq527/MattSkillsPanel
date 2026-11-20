# Canvas 会话输入契约核实

## 结论与证据边界

2026-11-16 的只读核实仍未找到满足“准确的当前会话、保留已有待发送文字、空一行追加、不发送、不修改其他或旧会话”的完整入口。

本记录供[核实 Canvas 加入会话后的输入操作契约](../issues/12-canvas-session-input-contract.md)与[宿主选型](../issues/06-host-selection.md)使用。它不同于先前的独立扩展/AHP 调查，只查 Canvas 扩展通过 `joinSession()` 加入宿主会话之后的具体 SDK 契约。

研究子 Agent 的角色不允许写文件，本文件由主会话依据其返回报告保存；外部来源未由主会话独立复核。以下是固定源码与本机定义的调查结果，不是本机运行验收，也不证明平台绝对不存在相应能力。本轮未连接会话、读取草稿、执行聊天命令、编写验证代码或运行产品。

## 已核实的调用链

### 加入的是 SDK 会话，不是输入框

固定 SDK 源码中，`joinSession()` 使用宿主提供的 `SESSION_ID`，经父进程连接调用 `resumeSessionForExtension`。返回的 `JoinedSession` 继承 `CopilotSession`，另增加实验性 HTTP `fetch`。

来源：

- [JoinedSession 定义](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/src/extension.ts#L70-L77)。
- [joinSession 实现](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/src/extension.ts#L115-L173)。
- [恢复扩展会话实现](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/src/client.ts#L2701-L2717)。

`session.sessionId` 标识该会话，`session.rpc` 按该标识构造会话范围的 RPC；所查契约没有据此暴露可读取或更新的 VS Code composer。

来源：[会话标识与 RPC 构造](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/src/session.ts#L755-L773)。

### 容易误认的接口均不是待发送草稿追加

| 接口 | 所查真实用途 | 不满足要求的原因 |
| --- | --- | --- |
| `session.ui.input` | 通过 elicitation 向用户询问文本 | 不是读取或写入主聊天输入框，且受宿主 elicitation 能力限制 |
| `session.rpc.ui.handlePendingUserInput` | 回答已有的 `user_input.requested` 请求 | `success` 表示该请求是否解决，不是草稿更新或当前目标验证结果 |
| `session.send()` | 提交消息 | 不符合仍由用户手动发送的边界 |
| `session.rpc.queue.updateText` | 更新排队消息 | 排队消息不等于尚未发送的 composer 草稿 |
| `session.rpc.queue.appendSteering` | 操作 steering 消息 | 有追加语义不等于能安全追加用户当前输入 |

来源：

- [SessionUiApi 类型](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/src/types.ts#L1377-L1407)。
- [UI 方法实现](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/src/session.ts#L2558-L2572)、[文本询问实现](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/src/session.ts#L2608-L2631)。
- [handlePendingUserInput 方法](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/src/generated/rpc.ts#L54557-L54565)、[对应参数与结果](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/src/generated/rpc.ts#L44227-L44238)。
- [send 实现](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/src/session.ts#L846-L879)。
- [queue.updateText](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/src/generated/rpc.ts#L55113-L55120)、[queue.appendSteering](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/src/generated/rpc.ts#L55148-L55174)。

## Canvas 回调的目标规则

`open` 和 action 回调带有 `sessionId`、`extensionId`、`canvasId`、`instanceId` 等字段；SDK 先按会话标识找处理器，再按 canvas/action 标识分派。这里证明的是回调来源与路由身份，不是获得该会话输入框的读写能力，也未证明用户切换后该来源仍是用户指定的“当前会话”。

来源：

- [open 回调字段](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/src/generated/rpc.ts#L13100-L13132)。
- [action 回调字段](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/src/generated/rpc.ts#L13141-L13169)。
- [按会话分派](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/src/generated/rpc.ts#L56236-L56249)。
- [会话内 Canvas 分派](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/src/session.ts#L2116-L2152)。

所查回调 `host` 上下文提供 Canvas 渲染能力，`session` 上下文提供可选工作目录，未列 composer 句柄。Canvas action 返回值是动作结果，不构成宿主已更新草稿的确认。

来源：

- [host 上下文](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/src/generated/rpc.ts#L12891-L12909)。
- [session 上下文](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/src/generated/rpc.ts#L13080-L13091)。
- [Canvas action 返回契约](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/src/canvas.ts#L48-L58)。

本机官方 `create-canvas` 说明将页面定义为无特权宿主桥的普通 Web 内容；当前官方文档称 Canvas 与打开它的聊天关联。关联并不等于输入访问权。

来源：

- 本机说明：`C:\Users\eastwell\AppData\Roaming\Code\agentPlugins\vscode-synced-customization-agent-host-copilotcli-1671705238\2101839883\skills\create-canvas\SKILL.md`，研究报告定位至第 16–20、44–58 行。
- [官方 Canvas 交互说明](https://code.visualstudio.com/docs/agents/run/canvases#_interact-with-a-canvas)。

## 版本与检查范围

- 公开 SDK 固定于 `540dc4e1ccd4aa174e7602465099a2aa93fab176`。检查范围包括 `extension.ts`、`CopilotSession`、`SessionUiApi`、生成的会话 RPC，以及与 draft、input、composer、prompt、message、queue、append、text 相关的方法。
- [Canvas 类型明确为实验性](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/src/canvas.ts#L19-L30)。
- 研究子 Agent 报告本机 Code.exe 文件版本仍为 1.146.0，安装包 SDK 方法表含 Canvas 与 elicitation 方法，但没有匹配到草稿读取/更新方法名。该调查不能证明扩展运行时实际解析的 SDK 与公开固定提交完全一致。
- SDK 最新提交已不同于固定提交；本研究未将最新版当作本机 1.146.0 已支持的证据，也未锁定最低 SDK 或宿主版本。

## 停止条件与后续

本轮未找到输入入口，因此没有可继续追踪到宿主的“安全追加、覆盖、发送或过期拒绝”完整实现链；不能以盲测 UI 或尝试 `send()` 替代。

若将来出现具体接口，需另行确认隔离验证计划，再观察：

1. 非空草稿完整保留，空一行追加；空草稿直接填入。
2. 没有消息发送，仍由用户手动发送。
3. 目标切换、关闭或无法确认时停止，其他会话不变。
4. 返回值反映真实结果，不能以 action 执行成功冒充草稿已更新。

本研究以“所查具体契约与缺失已记录”解决，不表示宿主选型成功。Canvas 偏好、用户级安装、辅助外部页面及现有安全边界均保持不变。
