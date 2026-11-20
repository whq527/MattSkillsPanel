# 12: 核实 Canvas 加入会话后的输入操作契约

Type: research
Status: resolved
Assignee: Copilot（只读研究子 Agent）
Label: wayfinder:research

## Question

用户已选择用户级 Canvas 为主入口。通过 `@github/copilot-sdk/extension` 的 `joinSession` 加入宿主会话后，返回的会话对象或其 UI/RPC 接口是否提供明确的待发送输入读取、追加或更新操作？Canvas 的打开/动作回调能否为该操作提供准确目标，且不发送消息、不覆盖用户已有文字？

本票只核实这条具体 SDK 扩展契约，不重查独立 VS Code 扩展、AHP 直连、原生 Chat 命令或新会话预填。若只有来源会话标识而无输入接口，就记录缺失并停止，不扩展成又一次平台泛查。

既有[当前 SDK 草稿追加补证](../research/11-current-sdk-draft-append.md)主要记录独立扩展与 AHP 同步线索，未给出 Canvas `joinSession` 返回对象到宿主输入操作的逐项契约，故不能回答本票。复用[画布与扩展接入调查](../research/01-vscode-integration.md)中的 Canvas 回调线索，不粘贴原笔记全文。

研究资产存放于[Canvas 会话输入契约核实](../research/12-canvas-session-input-contract.md)。仅查官方文档、公开固定版本源码及本机必要的 SDK 类型/实现定义；区分接口存在、宿主处理与运行验收。不得读取会话正文、草稿、日志、凭证或其他用户数据，不连接运行中的会话、不执行命令、不装依赖、不写产品或验证脚本，不创建/推送分支。发现具体入口时只提出另行授权的最小验证观察点。

## Answer

2026-11-16：只读研究已返回，主会话保存[研究资产](../research/12-canvas-session-input-contract.md)。所查固定 SDK 的 `joinSession()` 返回继承 `CopilotSession` 的 `JoinedSession`；Canvas 回调提供来源 `sessionId`，但所查会话对象、UI 和生成的 RPC 没有给出 VS Code composer 草稿读取或追加入口。

`session.ui.input` 是向用户询问文本；`handlePendingUserInput` 回答已有用户输入请求；`queue.updateText`、`appendSteering` 操作排队或 steering 消息；`send()` 会提交消息。这些接口均不能冒充保留当前草稿并等待用户手动发送。

回调路由身份不等于可操作输入框，也没有由此证实切换后拒绝旧目标的完整契约。本研究以“所查接口与缺失已记录”解决，不表示平台绝对不支持或首版硬门槛通过。研究 Agent 的工具不允许写文件，资产由主会话按报告归档；外部来源未由主会话独立复核，未执行运行验证。

## Comments

### 2026-11-16：停止边界

没有找到可调用的输入入口，不提出盲测或开发原型。本研究不继续扩展泛查；宿主选型票保留能力阻塞。只有出现具体新接口证据，或用户明确调整交付边界，才重新推进对应缺口。
