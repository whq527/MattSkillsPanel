# 新建 SDK 会话并预填补充调查

## 结论与证据边界

研究 Agent 在固定版本的 VS Code 源码中找到一条接近目标的内部命令路径：在 Agents window 显式选择本机 Copilot provider，打开并激活一个无工作区的新会话草稿，走预填分支而不发送。

这尚不能证明首版需求完整可行：入口不是已证明稳定的公开扩展接口，已确认的 provider 选择只适用于无工作区分支，也没有真机验证它是否保留当前项目上下文或完全不影响旧会话。当前会话的保留原文追加能力仍未得到新的证据。

研究执行者没有文件写权限，以下内容由主会话依据其返回报告归档；外部源码链未由主会话独立复核，也未运行任何聊天命令。主会话另从本机 `C:\Program Files\Microsoft VS Code\Code.exe` 的文件元数据只读取得 ProductVersion 和 FileVersion，二者均为 **1.146.0**；这不证明命令已注册或运行行为与引用源码一致。

## Agents window 内部候选路径

研究报告给出的内部命令 ID 是 `workbench.action.sessions.newChat`，参数形状为：

```ts
{
  noWorkspace: true,
  agentHostProvider: 'copilotcli',
  prompt: '…',
  prefillPrompt: true
}
```

这是供讨论的源码接口形状，**不是已批准执行的方案或稳定 API 承诺**。

报告追踪到以下调用关系：

1. `noWorkspace` 分支将 `copilotcli` 映射为本机 Agent Host 的 `sessionTypeId`；指定 provider 不可用或创建失败时抛错，不会宣称成功。[参数定义](https://github.com/microsoft/vscode/blob/15f8b54d0d15b89ca885e2aa87800848a53050f6/src/vs/workbench/contrib/chat/common/chatSessionsService.ts#L34-L43)、[命令处理分支](https://github.com/microsoft/vscode/blob/15f8b54d0d15b89ca885e2aa87800848a53050f6/src/vs/workbench/contrib/sessions/browser/chat/newSessionAction.ts#L98-L166)。
2. `openQuickChat` 创建并激活无工作区草稿。[会话服务实现](https://github.com/microsoft/vscode/blob/15f8b54d0d15b89ca885e2aa87800848a53050f6/src/vs/workbench/contrib/sessions/browser/sessionsService.ts#L2131-L2145)。
3. 有 `prompt` 且 `prefillPrompt: true` 时调用 `sessionView.prefillInput(prompt)`；否则进入 `sendQuery(prompt)`。[预填与发送分支](https://github.com/microsoft/vscode/blob/15f8b54d0d15b89ca885e2aa87800848a53050f6/src/vs/workbench/contrib/sessions/browser/chat/newSessionAction.ts#L98-L166)。
4. 官方文档区分 Copilot harness 与 Local harness，并说明前者使用 Copilot SDK。[Harness 说明](https://code.visualstudio.com/docs/agents/run/agent-harnesses)。
5. 源码测试核对了 `copilotcli` 的 provider 目标映射，但使用 mock，不能视为真实 SDK 会话和输入框的端到端验证。[测试中的目标映射](https://github.com/microsoft/vscode/blob/15f8b54d0d15b89ca885e2aa87800848a53050f6/src/vs/sessions/contrib/chat/test/browser/newSessionAction.test.ts#L38-L55)、[后续断言](https://github.com/microsoft/vscode/blob/15f8b54d0d15b89ca885e2aa87800848a53050f6/src/vs/sessions/contrib/chat/test/browser/newSessionAction.test.ts#L99-L106)。

### 不能从该路径推导出的结论

- 研究报告指出，显式 `agentHostProvider` 只在所查命令的 `noWorkspace` 分支使用；普通工作区分支继承活动会话目标，不能推断相同参数可以强制选择工作区内的 Copilot provider。
- 源码区分新会话 composer 草稿与至少发送过一次的已创建会话。[会话状态定义](https://github.com/microsoft/vscode/blob/15f8b54d0d15b89ca885e2aa87800848a53050f6/src/vs/workbench/services/sessions/common/session.ts#L127-L132)。因此预填前端草稿，不证明 SDK 服务端会话已经初始化。
- 用户目前要求的是“新建会话并填入，不发送”。后台初始化时点不是用户额外指定的条件，不能由研究自行增加为失败门槛；仍需围绕实际可见操作是否满足需求判断。
- 公开命令参考只列出部分命令，其中未列出本次候选及其参数；这既不能把内部命令当成稳定扩展契约，也不能证明不存在其他公开接口。[命令参考](https://code.visualstudio.com/api/references/commands)、[扩展命令指南](https://code.visualstudio.com/api/extension-guides/command)。

## 另外两条路径不能直接替代

### Chat view 的新建命令

`workbench.action.chat.newChat` 的所查内部上下文包含 `{ inputValue: '…', isPartialQuery: true }`。它先解析当前 widget，再切换新会话；partial 分支调用 `setInput`，否则可能立即发送。[命令实现](https://github.com/microsoft/vscode/blob/15f8b54d0d15b89ca885e2aa87800848a53050f6/src/vs/workbench/contrib/chat/browser/actions/chatNewActions.ts#L327-L383)。

报告未找到该上下文中可以可靠选择 Copilot provider 的参数；目标受记忆选择、当前类型和默认值影响。[类型选择逻辑](https://github.com/microsoft/vscode/blob/15f8b54d0d15b89ca885e2aa87800848a53050f6/src/vs/workbench/contrib/chat/common/constants.ts#L603-L634)。该新建实现还会停止当前 editing session 并清理 widget 附件，不能直接据此承诺“不操作旧会话”。

### 打开聊天命令

`workbench.action.chat.open` 的 `{ query, isPartialQuery: true }` 分支调用 `setInput`，非 partial 分支进入发送逻辑。它选择或显示 widget，不提供本次已证明的“新建并选中指定 SDK 会话”完整链；`mode` 也不等于选择 harness。[输入处理](https://github.com/microsoft/vscode/blob/15f8b54d0d15b89ca885e2aa87800848a53050f6/src/vs/workbench/contrib/chat/browser/actions/chatActions.ts#L301-L305)、[执行分支](https://github.com/microsoft/vscode/blob/15f8b54d0d15b89ca885e2aa87800848a53050f6/src/vs/workbench/contrib/chat/browser/actions/chatActions.ts#L441-L456)。

`setInput` 是填入，不是已证明的保留原草稿追加；本票没有解决当前会话追加路径。

## 尚待决策或验证

- 新会话应如何保留或绑定当前项目上下文，不能静默改成无工作区会话。
- 是否允许把内部命令作为限定版本的验证候选，以及正式方案能否接受其兼容性成本，须由用户决定。
- 本机 1.146.0 是否具有对应命令、目标 provider 和相同行为，仍未验证。
- 最低支持版本未知；引用源码固定于[提交 15f8b54d0d15b89ca885e2aa87800848a53050f6](https://github.com/microsoft/vscode/commit/15f8b54d0d15b89ca885e2aa87800848a53050f6)，不能由源码提交直接推定可发布版本范围。
- 本轮没有创建会话、发送消息、执行聊天命令或运行测试，也没有批准原型开发。

这些事项由[提示词接入决策票](../issues/04-prompt-actions.md)继续讨论。本研究只归档新线索与边界，不代表已选型或需求已验收。
