# 07: 隔离构建并运行 Matt Panel

Type: task
Status: done
Label: enhancement
Blocked by: —
Updated: 2026-12-24 00:01:19

## 实施目标

在 Windows 上构建并校验可搬移的 Codex 插件，CLI 用户仅凭 Node 就能在确认的项目操作票据。

## 验收标准

- [x] 采用 Agent Plugins 1.0.0 单套根清单，身份 matt-panel、显示名 Matt Panel、服务键 matt，含图标，OpenAI 字段归入 extensions.com.openai。
- [x] 独立构建与校验命令从唯一业务源码组装服务、自包含面板和只读双语目录。仅 issue-operations 可调用，不分发工作流、用户数据、探针或临时路径。
- [x] 以正斜杠和 ${PLUGIN_ROOT} 定位服务，独立传脚本与 --data-dir ${PLUGIN_DATA}。隔离含空格路径，以缓存为 cwd 运行真实 stdio，显式 root 下四工具可往返，目录可读。
- [x] 回归 Antigravity 原有构建、安装及启动行为，保留浏览器和 Copilot 的既有契约。

## 实施记录

已合入 `1bdee0e`。Codex 插件构建、独立校验、含空格隔离路径下的真实 stdio 四工具往返和只读目录测试通过。Antigravity、MCP Apps 服务和独立浏览器回归共 101 项通过、1 项跳过。桌面首次安装和加载由 09、10 跟踪。

## 审查修复

`02e5cc8` 补齐随包默认提示词文件，并实测从隔离构建产物读取面板会话、偏好和双语技能目录。重新打包时，旧有效产物可在发布失败后恢复。
