# 14: 查找尚未调查的当前 SDK 草稿安全追加接入路径

Type: research
Status: resolved
Claimed: 2026-11-19T13:30:44+08:00
Resolved: 2026-11-19T13:45:00+08:00
Label: wayfinder:research

## Question

除已调查的 VS Code Canvas `joinSession` 契约与独立 VS Code 扩展路径外，是否存在尚未调查的、受支持的接入路径，可以识别用户明确指定的当前 Copilot SDK 会话，并安全读取和追加该会话的待发送草稿：完整保留已有文字，在末尾空一行后追加提示词，不发送消息，也不修改其他或旧会话？

仅调查能够补全上述行为链的路径和一手证据，例如 Copilot SDK/Agent Host 的公开 API、VS Code 官方扩展 API、协议规范或公开源码中已发布且可由扩展使用的契约。重点验证目标会话身份如何可靠绑定到实际 composer、草稿读取与更新语义、用户输入同步及并发防覆盖保证、版本与实验性限制。明确区分正式支持接口、实验性/内部实现和仅有线索；没有证据时记录具体断点，不推断绝对不支持。

不重复泛查 Canvas `joinSession` 或独立扩展既有研究；不把打开聊天、排队/steering、elicitation、发送消息、新会话预填、剪贴板或 UI 自动化作为满足要求的替代方案。不得连接正在运行的用户会话、读取会话内容/草稿/日志/凭证、执行聊天命令、安装依赖、修改产品代码或创建/推送分支。只读调查，并将来源逐项记录在本目录的 `research/14-current-sdk-draft-append-paths.md`。

既有证据供界定新问题：
- [Canvas 会话输入契约核实](12-canvas-session-input-contract.md)未找到 composer 草稿入口。
- [当前 SDK 草稿追加补证](11-current-sdk-draft-append.md)记录 AHP 同步线索，但未证明完整的安全追加链。
- [独立 VS Code 扩展交互能力](13-extension-session-interaction.md)未证实目标定位及安全追加契约。

## Answer

研究发现 VS Code MCP Apps 是既有 Canvas/独立扩展研究之外的相关实验性路径。官方指南说明其可填入聊天输入而不自动发送；但固定版本 VS Code 实现会拒绝已有非空白输入，空白输入则通过 `setInput` 被替换，而非按要求保留并追加。定位依据为 app session resource 匹配 widget，但所查实现没有证明匹配用户当前选中会话，也没有证明切换后的过期目标会 fail closed。MCP Apps 规范定义宿主消息机制，不代表其他宿主具有 VS Code 的行为。ACP 列举会话与发送 prompt 的接口也未证明可访问或安全修改该 composer。

据此，本路径不满足“识别用户指定的当前会话、保留现有草稿并空行追加、不发送且不触及其他/旧会话”的硬性要求。此结论仅限已查证接口与固定源码，不证明不存在其他可行路径。当前选择绑定、并发编辑保留、切换/关闭时失败关闭、ACP 对该宿主的适用性及本机运行行为均未验证。未连接运行会话、未执行命令或集成测试。证据和一手来源见[研究记录](../research/14-current-sdk-draft-append-paths.md)。