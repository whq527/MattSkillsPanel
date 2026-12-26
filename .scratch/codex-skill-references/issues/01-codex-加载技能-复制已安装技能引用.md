# 01: Codex「加载技能」复制已安装技能引用

Type: task
Status: done
Label: enhancement
Blocked by: —
Assignees: Codex
Updated: 2026-12-26 20:50:09

## 实施目标

在 Codex 会话侧栏和全局入口点击技能目录的「加载技能」时，将可直接粘贴的单技能引用复制到剪贴板。仅改 Matt Panel，保留固定技能目录和现有宿主接入方式。

## 验收标准

- [x] 仅在 codex-plugin 宿主最终复制时转换。命中时复制形如 `[$implement-spec](C:/Users/example/.codex/skills/implement-spec/SKILL.md)` 的引用，指向实际绝对路径，含空格路径也可用。
- [x] 按技能名先检查 `$HOME/.agents/skills/<name>/SKILL.md`，再检查 `$CODEX_HOME/skills/<name>/SKILL.md`，未设置 CODEX_HOME 时第二处使用 `$HOME/.codex/skills/<name>/SKILL.md`。覆盖两处同时命中、仅第二处命中、自定义 CODEX_HOME 和目录映射。
- [x] 文件均不可用时仍可复制 `$name`。不递归扫描、不查其他目录、不硬编码用户目录，不依赖 AI Toolbox 或技能源码仓库，不修改配套技能、安装配置或 MCP 票据检索。
- [x] 提示文案准确说明仅复制，面板不执行、不预填、不发送。自动复制失败时手动复制内容与预期一致。
- [x] 独立浏览器、VS Code / Copilot、Antigravity 保持原有复制行为，即使随后粘贴到 Codex。

## 实施记录

已在 codex/codex-skill-references 工作区实现 Codex 专用单技能定位和复制，复用手动复制框，其他宿主保留原命令。已补目录优先级、自定义 CODEX_HOME、映射、空格、缺失及宿主隔离测试。未修改配套技能、安装配置或票据检索。

用户运行 skills.test.mjs 和 mcp-app-adapter.test.mjs，36 项全部通过，0 跳过。git diff --check 通过。勾选表示实现及代码核对完成，两个入口、手动复制和含空格链接的客户端实际效果未实测，留至 03 核对。未提交。