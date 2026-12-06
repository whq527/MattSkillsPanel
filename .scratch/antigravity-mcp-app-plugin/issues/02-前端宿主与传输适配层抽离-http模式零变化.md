# 02: 前端宿主与传输适配层抽离（HTTP模式零变化）

Type: task
Status: done
Label: enhancement
Blocked by: —
Assignees: agent
Updated: 2026-12-02 21:55:05
## What to build

为前端单源码同时运行在 Copilot Canvas、独立浏览器与 Antigravity App 三种面板宿主做前置抽离，本票仅收口宿主接缝并落地默认 HTTP 适配器，**不改变既有浏览器与 VS Code 面板的任何视觉、交互与网络契约**。

- 将前端当前直接依赖浏览器与本地 HTTP 的五类宿主能力收口为一个清晰的薄宿主与传输适配接口，由页面启动入口注入具体实现：
  1. **请求传输与视图实例**：封装全部面板数据请求、工作区切换、检索、模板与技能接口调用，以及视图实例标识与实例过期后的恢复通知；
  2. **剪贴板写入**：统一承接卡片提示词按钮、独立快捷按钮与加载技能命令的纯剪贴板交付，严格区分复制成功与失败；
  3. **打开本地 Markdown 文件**：封装点击本地文件打开动作，支持按宿主能力路由不同打开方式或展示明确提示；
  4. **界面偏好与宿主主题**：封装字号与主题偏好的读取/保存，以及「跟随宿主」主题模式的宿主主题与样式变量订阅接缝；
  5. **URL 同步与生命周期**：封装地址栏工作区参数同步与页面离开时的实例释放钩子。
- 提供默认 HTTP 宿主适配器实现，完整保持当前 Copilot Canvas 与独立浏览器行为：沿用本地 HTTP 接口、浏览器剪贴板、后端跳转 VS Code 打开文件、浏览器本地存储偏好、地址栏参数同步与页面卸载释放实例。
- 建立纯 Node 的前端宿主适配层契约测试基线（无需浏览器或无头驱动），为后续接入 MCP App 宿主适配器铺平测试接缝。

## Acceptance criteria

- [x] 前端核心交互控制器不再散落直接调用浏览器网络请求、本地存储、剪贴板、地址栏修改或页面卸载释放逻辑，五类宿主能力全部经由统一的宿主适配接口流转
- [x] 默认 HTTP 宿主适配器完整保留 Copilot Canvas 与独立浏览器模式既有行为：请求路径与载荷不变、多标签页实例隔离与失效恢复不变、跳转 VS Code 打开文件不变、浏览器本地存储字号/主题偏好不变
- [x] 宿主适配接口设计支持异步偏好读取/保存与外部宿主主题变更回调，且不会阻塞或破坏 HTTP 模式的同步初始化体验
- [x] 新增纯 Node 自动化测试（注入模拟适配实现）覆盖：核心请求流转、剪贴板成功与失败处理、打开文件委托、偏好存取与实例过期恢复契约
- [x] 既有全部 23 组自动化测试保持全绿，Copilot Canvas 与独立浏览器端体验零回归

## Comments

### agent — 2026-12-02T13:55:05.125Z

已完成实施、全量测试与双轴独立代码审查：
- 新增 `panel-host.mjs`（五类宿主能力契约校验与归一、偏好常量与校验、支持同步/异步存取及外部宿主主题/安全 CSS 变量订阅的 `createPreferenceCoordinator`）、`http-host-adapter.mjs`（默认 HTTP 宿主适配器，保留全部 `/api/*` 路径载荷、`X-Panel-Instance`、409 `INSTANCE_EXPIRED` 去重重挂恢复、单点剪贴板守卫、`localStorage` 偏好、URL 同步与 `pagehide` `sendBeacon` 释放）和 `http-entry.mjs`（HTTP 页面启动入口）。
- 重构 `client.js` 导出 `startPanel(adapter)`，五类宿主能力全部经由注入适配接口流转，零直接浏览器网络/存储/剪贴板/URL/卸载调用；同步更新 `index.html`、`server.mjs` 与 `module-preflight.mjs`。
- 新增纯 Node 契约测试 `tests/host-adapter.test.mjs`（7 组用例覆盖请求流转、剪贴板成功与失败、打开文件委托、同步/异步偏好与竞态防护、宿主主题与 CSS 变量安全过滤、实例过期去重恢复、受限存储与静态边界门禁），并同步 `markdown-server.test.mjs`、`recent-workspaces.test.mjs`、`search-endpoint.test.mjs` 中的既有模块清单与源码正则指向。
- 全量运行全部 25 组测试：336 pass / 0 fail / 1 skipped（既有 Windows ACL 跳过）；Standards 与 Spec 双轴独立审查发现的 6 处细节均已修复并复测全绿。

