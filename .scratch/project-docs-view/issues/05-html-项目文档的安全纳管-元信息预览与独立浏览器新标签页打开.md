# 05: `.html` 项目文档的安全纳管、元信息预览与独立浏览器新标签页打开

Type: task
Status: ready-for-agent
Label: enhancement, ready-for-agent
Blocked by: 01, 02
Updated: 2026-12-04 23:16:01
**要构建什么：** `.html` 项目文档可见且安全可用：面板内只看元信息，独立浏览器可新标签页打开。

**被谁阻塞：** 01、02

- [ ] `.html` 文档（如 `docs/architecture/*.html`、`teach/lessons/*.html`）在对应分组列出，不静默忽略
- [ ] 选中时预览区展示标题/相对路径/大小/修改时间与快捷动作，绝不在面板主 DOM 内联渲染或执行脚本
- [ ] 独立浏览器提供「在新标签页打开」：本地 HTTP 服务在工作区白名单边界内提供该 HTML 及同目录受控静态资源，不削弱主面板 CSP 与既有路由白名单
- [ ] Antigravity / VS Code 宿主在支持时提供「打开原文件」，不支持时仍可查看元信息、复制路径与引用提示词
- [ ] 三端宿主构建与测试通过，且构建产物校验不被破坏
