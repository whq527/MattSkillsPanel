# 07: 隔离构建并运行 Matt Panel

Type: task
Status: ready-for-agent
Label: enhancement, ready-for-agent
Blocked by: —
Updated: 2026-12-23 22:19:08

## 实施目标

在 Windows 上构建并校验可搬移的 Codex 插件，CLI 用户仅凭 Node 就能在确认的项目操作票据。

## 验收标准

- [ ] 采用 Agent Plugins 1.0.0 单套根清单，身份 matt-panel、显示名 Matt Panel、服务键 matt，含图标，OpenAI 字段归入 extensions.com.openai。
- [ ] 独立构建与校验命令从唯一业务源码组装服务、自包含面板和只读双语目录。仅 issue-operations 可调用，不分发工作流、用户数据、探针或临时路径。
- [ ] 以正斜杠和 ${PLUGIN_ROOT} 定位服务，独立传脚本与 --data-dir ${PLUGIN_DATA}。隔离含空格路径，以缓存为 cwd 运行真实 stdio，显式 root 下四工具可往返，目录可读。
- [ ] 回归 Antigravity 原有构建、安装及启动行为，保留浏览器和 Copilot 的既有契约。
