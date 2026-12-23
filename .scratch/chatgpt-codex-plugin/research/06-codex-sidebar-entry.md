# Codex 桌面插件：thread 侧栏入口核实

## 结论

- MCP 工具可同时声明 `thread` 与 `global` 两类 entrypoint，但它们代表两个不同入口：`thread` 是对话旁的 conversation side panel；`global` 是全局侧栏入口，打开全屏 MCP App。声明同一工具两者并不表示 thread 入口会自动出现在全局侧栏。 [OpenAI Plugin Extensions](https://developers.openai.com/plugins/build/extensions)
- 官方文档给出的注册形态是在工具 `_meta` 中提供 UI resource 和 `openai/ui.entrypoints`，例如：

  ```ts
  {
    ui: { resourceUri: "ui://parts/app" },
    "openai/ui": { entrypoints: [{ type: "thread" }, { type: "global" }] }
  }
  ```

  `resourceUri` 应替换为已注册资源 URI。官方 TypeScript 扩展 SDK README 也展示了 `ui.visibility: ["app"]` 与 `entrypoints: [{type:"global"}]` 的全局入口配置。 [Extensions guide](https://developers.openai.com/plugins/build/extensions) · [Official SDK README](https://github.com/openai/mcp-extensions/blob/main/typescript/README.md)
- 官方文档把 thread 描述为“conversation’s side panel”，并未在可查文档中说明 Windows Codex 桌面端的具体按钮/菜单名称、点按路径，或 thread tab 何时/如何显示。因此，不能从 entrypoint 声明推出固定的侧栏菜单位置。 [OpenAI Plugin Extensions](https://developers.openai.com/plugins/build/extensions)
- 若用户实际找到的是工具调用生成的行内 UI，文档未提供“把该行内 UI 移动到侧栏”的操作步骤。`thread` entrypoint 是一个独立的对话侧面板入口声明；如要从产品 UI 打开，应核对当前桌面版本的插件/对话面板入口，而不是把行内结果当成可拖移标签。此界面行为在官方文档中未证实。

## 可见前提与边界

1. 插件工具必须提供 MCP App UI resource，并在该工具的 `_meta` 注册对应 entrypoint；仅有 MCP 工具或普通文本结果不足以据此生成面板入口。官方文档分别展示了 `ui.resourceUri` 与 `openai/ui.entrypoints`。 [OpenAI Plugin Extensions](https://developers.openai.com/plugins/build/extensions)
2. 插件本身还必须在当前产品 surface 可用，且满足安装、权限和 app 连接要求；OpenAI Help Center 指出插件能力会随 surface、workspace/plan 和权限变化，缺失的 view/feature 也可能是插件未包含或该 surface 不支持。 [Plugins in ChatGPT](https://help.openai.com/en/articles/20001256-plugins-in-chatgpt)
3. OpenAI 的扩展文档是 ChatGPT 产品文档，虽其页面涵盖桌面体验，未逐项给出 Windows Codex 的 thread 面板 UI 说明。关于 Windows Codex 中具体的显示触发条件（例如是否需先调用工具、是否需选择 plugin、具体 tab 菜单位置）目前标为**未证实**。

## 对排查的含义

- 若只声明 `thread`：预期是对话 side panel 能力；不能据此预期全局侧栏有常驻标签。
- 若同时声明 `thread`、`global`：设计上分别请求对话面板和全局入口；两者位置、呈现方式不同。
- 当 thread 标签未出现时，先检查工具 `_meta` 是否确实包含 thread entrypoint 与有效 `ui.resourceUri`，再确认插件当前已安装/可用且 Windows Codex surface 支持该扩展。精确的客户端菜单路径仍需在目标版本中观察，官方公开资料没有给出。
