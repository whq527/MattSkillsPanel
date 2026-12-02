# 06: Antigravity宿主原生交互（三段剪贴板兜底、侧边栏文件预览与主题偏好持久化）

Type: task
Status: done
Label: enhancement
Blocked by: 04
Assignees: agent
Updated: 2026-12-02 23:27:17
## What to build

在 MCP App 面板中端到端落地三项 Antigravity 原生宿主交互能力，让面板在隔离沙箱内既有可靠的剪贴板与侧边栏文件预览体验，又能平滑融入 Antigravity 外观主题并持久保存用户偏好。

- **纯剪贴板交付与三段降级兜底**：
  - 卡片提示词按钮、独立快捷按钮与加载技能命令继续严格只执行「复制提示词」到剪贴板，绝不接入直接发送消息或挂载上下文胶囊；
  - 剪贴板写入按严格三段链路执行：① 先尝试浏览器剪贴板写入；② 被沙箱权限拦截或失败时，自动降级调用本地 `visibility: ["app"]` 系统剪贴板工具（跨平台写入，Windows 下确保中文与多行 Markdown 以 UTF-8 无乱码写入系统剪贴板）；③ 双双失败时向上抛出明确错误并向用户展示失败反馈，绝不虚报「已复制」。
- **侧边栏文件预览与全页回退**：
  - 在 Antigravity 侧边栏入口（`aux_pane`）点击打开本地 Markdown 文件时，优先通过宿主请求 `com.google.antigravity/toggle-aux-pane`（`fileView` + 文件 `file://` URI）直接在右侧辅助栏新文件标签页中打开预览，不必切出窗口；
  - 在全页入口（`global`，无侧边栏）或宿主返回方法不支持（`-32601`）及其他失败时，执行清晰回退行为或给出明确操作提示（如引导使用内置预览或复制路径），绝不静默无响应；
  - HTTP / Copilot Canvas 模式维持既有 `vscode://` 跳转行为零变化。
- **外观主题同步与界面偏好服务端持久化**：
  - 新增 `visibility: ["app"]` 界面偏好读写工具，将 Antigravity 面板内的字号与主题偏好即时持久化到插件数据目录（或环境变量覆盖目录），关闭侧边栏、重启 Antigravity 或升级插件后均不丢失；
  - 当主题设为「跟随宿主」时，初始化读取 `hostContext` 并监听 `hostContextChanged`，实时适配 Antigravity 浅色/深色主题与宿主下发的样式变量；手动指定浅色/深色主题时仍尊重用户覆盖。

## Acceptance criteria

- [x] 新增的本地系统剪贴板兜底工具与界面偏好读写工具均标记 `visibility: ["app"]`，模型可见工具仍严格为 5 个，且未引入任何 `sendMessage` 或 `updateModelContext` 调用
- [x] 前端宿主适配层契约测试覆盖剪贴板全部三条路径：① 浏览器剪贴板成功时不调用本地兜底；② 浏览器剪贴板被拒时自动降级调用本地系统剪贴板工具并成功反馈；③ 两路均失败时返回明确错误且界面绝不展示「已复制」
- [x] 本地系统剪贴板兜底工具具备纯 Node 自动化测试验证参数构造与 UTF-8 编码安全（包含中文、换行与特殊引号字符不乱码、不发生命令注入）
- [x] 前端宿主适配层契约测试覆盖打开本地 Markdown 文件全部路径：`aux_pane` 下正确构造 `com.google.antigravity/toggle-aux-pane`（`fileView`）请求；`global` 入口或宿主返回 `-32601` 时触发清晰的回退与提示而不静默失败
- [x] 界面偏好（字号、主题）修改后通过应用私有工具即时落盘至插件数据目录，重新初始化视图可完整恢复；「跟随宿主」模式下在初始 `hostContext` 与后续 `hostContextChanged` 切换浅/深色及样式变量时界面实时同步
- [x] 既有 HTTP / VS Code 模式的浏览器剪贴板、`vscode://` 打开文件与 `localStorage` 偏好行为零变化，全部既有单测与新增测试全绿

## Implementation Notes

- **系统剪贴板兜底**：新增 `.github/extensions/matt-local-panel/system-clipboard.mjs`（零依赖、`shell: false`、UTF-8 `stdin` 管道，Windows 下使用固定常量 PowerShell 脚本经 `StreamReader([Console]::OpenStandardInput(), [System.Text.Encoding]::UTF8)` 写入 `Set-Clipboard`，macOS 使用 `pbcopy`，Linux 支持 `wl-copy`/`xclip`/`xsel` 自动降级）；在 `panel-service.mjs` 与 `mcp-apps.mjs` 暴露 `visibility: ["app"]` 工具 `panel_write_clipboard`。
- **侧边栏文件预览与回退**：在 `mcp-apps.mjs` 暴露 `visibility: ["app"]` 工具 `panel_resolve_file`（复用 `resolveSafeFilePath` 校验真实路径与 `.scratch` 边界并生成标准 `file://` URI，同时修复 `requireRealObjectContext` 对虚拟父级先判定 409 而非 404）；`mcp-app-host-adapter.mjs` 发起 `com.google.antigravity/toggle-aux-pane`（`fileView`），并在 `{ isError: true }`（`global` 无侧边栏）、`-32601` 或缺少 `app.request` 时返回结构化 `fallback: 'preview'`；`client.js` 自动切入内置 Markdown 预览并显示清晰指引提示。
- **界面偏好服务端持久化与主题联动**：在 `mcp-apps.mjs` 暴露 `visibility: ["app"]` 工具 `panel_get_ui_preferences` 与 `panel_save_ui_preferences`；`mcp-app-host-adapter.mjs` 接入异步读写与重置，并修复宿主切换主题时旧样式变量残留清理；`styles.css` 将 SEP-1865 宿主样式变量（`--color-background-*`、`--color-text-*`、`--color-border-*`、`--color-ring-primary`、`--font-sans`）作为优先值映射，原色值与字体作为精确 fallback，HTTP 模式零变化。
- **验证结果**：`node scripts/build-mcp-app.mjs` 重建单文件 `dist/antigravity-plugin/app.html`（618.7 KiB）；`node --test .github/extensions/matt-local-panel/tests/*.test.mjs` 全量 360 项测试 **359 pass / 0 fail**（1 skipped，为既有跳过项）。

## Comments

### agent — 2026-12-02T15:27:17.737Z

已完成三段剪贴板降级兜底、Antigravity 侧边栏文件预览与全页/-32601 回退、界面偏好插件数据目录持久化及宿主主题样式变量实时联动，并重建单文件 app.html。全部 359 项可执行测试通过（0 失败），验收判据全部满足，关闭本票。

