# 当前项目关联的新 Copilot 会话创建

## 结论

独立 Copilot SDK 客户端可以在不发送消息的情况下创建一个带明确工作目录的 SDK 会话；但这不等于该会话会出现在 VS Code Agents 窗口中，或能控制 VS Code 当前会话输入框。

对 VS Code 可见会话而言，当前版本的内部 `workbench.action.sessions.newChat` 命令可以在普通工作区分支继承活动会话的项目目录，并支持 `prefillPrompt: true` 预填文本而不发送。但它不是文档化的稳定扩展 API，不能通过参数可靠指定目标项目或 Copilot provider。

因此，当前不能把“当前项目关联的新会话并预填”作为稳定公开能力承诺；最多只能作为受限版本的内部命令验证候选。

## 环境证据

- 本机 VS Code 版本：1.146.0，commit `69047191fc427f2f92828279aae1d90d8eeda7ab`。
- 本机 Copilot CLI 版本：1.0.98；无法据此确认 VS Code 内部实际使用的 SDK/runtime 版本。
- 未执行聊天命令、未创建会话、未发送消息。

## Copilot SDK：带工作目录创建且不发送

SDK 的 `CopilotClient.createSession` 会发起 `session.create`，`workingDirectory` 传入运行时；发送提示词是独立的 `session.send` 操作。因此，独立 SDK 应用可以创建一个关联项目目录的会话而不调用 send。

来源：

- [SDK client](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/src/client.ts#L2353-L2363)
- [目录配置](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/src/types.ts#L3487-L3498)
- [发送实现](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/src/session.ts#L846-L883)

该结论只适用于独立 SDK 客户端。它没有证明独立创建的 SDK 会话会成为 VS Code 当前 Agents 窗口会话，也没有证明可以填充 VS Code 输入框。SDK 通常管理自己的 runtime；共享 VS Code host/session 需要受支持的集成协议。

来源：

- [SDK architecture](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/README.md#architecture)
- [AHP ownership constraints](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/README.md#L168-L179)

## VS Code：普通工作区新会话与预填

VS Code 内部 `workbench.action.sessions.newChat` 接受 `prompt` 和 `prefillPrompt`。当 `prefillPrompt: true` 时实现调用 `prefillInput`；不设置时才会调用 `sendQuery`。

来源：

- [参数定义](https://github.com/microsoft/vscode/blob/69047191fc427f2f92828279aae1d90d8eeda7ab/src/vs/workbench/contrib/chat/common/chatSessionsService.ts#L34-L43)
- [命令实现](https://github.com/microsoft/vscode/blob/69047191fc427f2f92828279aae1d90d8eeda7ab/src/vs/workbench/contrib/sessions/browser/chat/newSessionAction.ts#L98-L126)

普通工作区分支从 Agents 窗口主窗口的活动会话派生目标，包括 workspace 和可用的 provider/session type。命令参数没有显式 folder 参数；`agentHostProvider` 只在 `noWorkspace` 分支使用。因此调用者不能仅靠参数可靠指定某个项目和 Copilot provider。

来源：

- [目标继承](https://github.com/microsoft/vscode/blob/69047191fc427f2f92828279aae1d90d8eeda7ab/src/vs/workbench/contrib/sessions/browser/chat/newSessionAction.ts#L40-L65)
- [分支实现](https://github.com/microsoft/vscode/blob/69047191fc427f2f92828279aae1d90d8eeda7ab/src/vs/workbench/contrib/sessions/browser/chat/newSessionAction.ts#L128-L166)
- [无工作区回退](https://github.com/microsoft/vscode/blob/69047191fc427f2f92828279aae1d90d8eeda7ab/src/vs/workbench/contrib/sessions/browser/sessionsService.ts#L2032-L2047)

此前找到的 `noWorkspace: true, agentHostProvider: 'copilotcli'` 路径只能显式选择 workspace-less quick chat，不满足当前项目作为工作目录的要求。相关测试使用 mock，不能视为真实端到端验证。

来源：

- [VS Code 测试](https://github.com/microsoft/vscode/blob/69047191fc427f2f92828279aae1d90d8eeda7ab/src/vs/sessions/contrib/chat/test/browser/newSessionAction.test.ts#L38-L55)
- [测试断言](https://github.com/microsoft/vscode/blob/69047191fc427f2f92828279aae1d90d8eeda7ab/src/vs/sessions/contrib/chat/test/browser/newSessionAction.test.ts#L99-L106)

此外，VS Code 源码将仅预填的 composer draft 与已创建会话区分；预填文本不证明后台 SDK 会话已经初始化。

来源：[会话状态](https://github.com/microsoft/vscode/blob/69047191fc427f2f92828279aae1d90d8eeda7ab/src/vs/workbench/services/sessions/common/session.ts#L127-L132)

## 公开扩展 API 与 Canvas 边界

- `workspace.workspaceFolders` 可以识别编辑器工作区，但不能选择 Agents 窗口中当前活动的会话项目；多根工作区和远程场景还需要额外处理。
- `executeCommand` 是公开 API，但不代表所有内部命令及参数形状都是稳定扩展契约。官方命令参考只列出部分命令。
- Canvas 要求已有 Copilot-harness 会话，并且当前文档说明通常需要先有第一条消息；SDK `joinSession` 是加入既有前台会话，不是创建并预填新 VS Code 会话。

来源：

- [VS Code workspace API](https://github.com/microsoft/vscode/blob/69047191fc427f2f92828279aae1d90d8eeda7ab/src/vscode-dts/vscode.d.ts#L14050-L14057)
- [远程扩展](https://code.visualstudio.com/api/advanced-topics/remote-extensions)
- [命令指南](https://code.visualstudio.com/api/extension-guides/command)
- [内置命令参考](https://code.visualstudio.com/api/references/commands)
- [Canvas 前置条件](https://code.visualstudio.com/docs/agents/run/canvases#_prerequisites)
- [SDK joinSession](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/src/extension.ts#L115-L133)
- [实验性 Canvas API](https://github.com/github/copilot-sdk/blob/540dc4e1ccd4aa174e7602465099a2aa93fab176/nodejs/src/canvas.ts#L19-L30)

## 最小验证建议

如果用户批准内部命令验证，应使用一次性测试项目：

1. 手动打开并选中该项目的 Copilot 会话。
2. 调用内部 `workbench.action.sessions.newChat`，使用无害文本和 `prefillPrompt: true`。
3. 检查新草稿的项目目录、harness、输入文本和“未发送”状态。
4. 确认旧会话没有被发送、覆盖或错误修改。

即使验证成功，也只能说明当前安装版本的内部行为可用，不能升级为稳定公开扩展 API。只有确认“新会话成功且项目关联成功、但预填不支持”时，才适合按需求复制提示词到剪贴板；不能在新建失败或项目关联不确定时使用剪贴板假装完成。
