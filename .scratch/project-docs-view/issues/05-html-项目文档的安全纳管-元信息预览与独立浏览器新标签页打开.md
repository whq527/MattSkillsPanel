# 05: `.html` 项目文档的安全纳管、元信息预览与独立浏览器新标签页打开

Type: task
Status: done
Label: enhancement
Blocked by: 01, 02
Assignees: Antigravity
Updated: 2026-12-06 23:39:44
**要构建什么：** `.html` 项目文档可见且安全可用：面板内只看元信息，独立浏览器可新标签页打开。

**被谁阻塞：** 01、02

- [x] `.html` 文档（如 `docs/architecture/*.html`、`teach/lessons/*.html`）在对应分组列出，不静默忽略
- [x] 选中时预览区展示标题/相对路径/大小/修改时间与快捷动作，绝不在面板主 DOM 内联渲染或执行脚本
- [x] 独立浏览器提供「在新标签页打开」：本地 HTTP 服务在工作区白名单边界内提供该 HTML 及同目录受控静态资源，不削弱主面板 CSP 与既有路由白名单
- [x] Antigravity / VS Code 宿主在支持时提供「打开原文件」，不支持时仍可查看元信息、复制路径与引用提示词
- [x] 三端宿主构建与测试通过，且构建产物校验不被破坏

## 实施记录

- `project-docs.mjs`：`.html` 纳入发现（`kind: 'html'`）；`readProjectDoc` 对 html 只回元信息（`metaOnly`、`<title>` 提取，不下发正文）。
- 新增 `html-doc-server.mjs`：独立端口（与主面板不同源）、随机令牌绑定 HTML 所在目录；只提供该目录子树内白名单扩展名的普通文件，拒绝符号链接 / 隐藏段 / `..` / 越界真实路径 / 超大文件；响应带 `CSP: sandbox allow-scripts allow-popups`（无 allow-same-origin）与 `nosniff`；令牌 1 小时 TTL、最多 64 个。
- `server.mjs`：新增同源 POST `/api/docs/open-html`（只认当前发现结果中的 `.html`）；主面板 CSP 与既有路由白名单未改动。
- 客户端：html 预览仅元信息 + 快捷动作；独立浏览器额外提供「在新标签页打开」（`http-host-adapter.mjs` 的 `files.openDocInBrowser`，点击手势内先开空白页再跳转，opener 置空）；Antigravity / VS Code 沿用既有「打开原文件」。
- 验证：`npm run test:panel` 395 项 0 失败（新增 `tests/html-docs.test.mjs`；符号链接用例在 Windows 无权限时跳过）、`build:app`、`build:plugin` 通过。
- 约束与取舍：页面脚本允许但被沙箱隔离在不透明源；资源仅开放同目录子树，不开放 `../`。

## Comments

### Antigravity — 2026-12-06T15:39:44.757Z

已实施并验证：全量面板测试通过，app / plugin 构建及产物校验通过。

