# 13: 核实独立 VS Code 扩展与 Copilot SDK 会话的交互能力

Type: research
Label: wayfinder:research
Status: resolved

## Question

独立 VS Code 扩展能否通过受支持的接口识别用户指定的当前 Copilot SDK 会话，并安全读取和追加待发送草稿，同时保留已有文字、不发送消息，也不影响其他或旧会话？

仅调查独立扩展路径，不重复 Canvas 能力调查，也不以打开聊天、发送消息、新建会话预填、剪贴板或私有界面操作替代当前草稿交互。核实公开 API、SDK/宿主契约、扩展与 SDK 会话之间的身份映射、草稿读取/更新语义、版本及分发限制；明确区分公开稳定接口、实验性/内部接口、源码线索和本机可验证行为。缺少完整证据时记录具体断点，不推断为支持或绝对不支持。

只读查阅官方文档、公开源码和必要的接口定义；不得读取会话正文、草稿、日志、凭证或其他用户数据，不执行聊天命令，不安装依赖，不制作原型或修改产品代码，不创建或推送研究分支。把证据与来源记录在本目录的 research/13-extension-session-interaction.md，并在本票 Answer 总结结论及证据边界。

## Answer

现有本地研究证据未能证明独立 VS Code 扩展可通过受支持接口定位用户指定的当前 Copilot SDK 会话，并安全保留既有 composer 草稿、空行追加且不发送；也未证明平台绝对不支持。具体缺口包括扩展到 Agent Host 的受支持连接、chat URI 到目标 composer 的映射、协议草稿与可见输入的同步一致性及并发防覆盖保证。相邻的打开/提交、排队消息、steering、elicitation、Canvas/Webview 能力均不等价；DSH 插件参考实现不是 VS Code 扩展，也未证明追加契约。

证据来自仓库已有的 AHP/SDK/VS Code 源码调查记录和参考实现线索，外部链接及源码未在本票处理中独立重新核验，未连接会话或运行集成测试。故本研究仅判定“当前证据不足”，首版安全追加硬门槛及宿主选型仍未解决。详细证据、限制和后续验证条件见 [研究记录](../research/13-extension-session-interaction.md)。本票未创建或推送研究分支。
