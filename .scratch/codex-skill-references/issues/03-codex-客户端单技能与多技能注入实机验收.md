# 03: Codex 客户端单技能与多技能注入实机验收

Type: task
Status: done
Label: enhancement
Blocked by: 02
Assignees: Codex
Updated: 2026-12-26 21:03:37

## 实施目标

由用户在 Codex 客户端粘贴并发送面板实际复制的内容，核实客户端是否将技能正文交给会话。面板仍只负责复制。

## 验收标准

- [x] 从「加载技能」复制已安装的单技能引用，实际粘贴并发送，确认会话收到对应技能正文且无需递归搜索磁盘。
- [x] 从规格执行入口复制包含 implement-spec 和共享片段中 tdd 的多技能提示词，实际粘贴并发送，逐一确认会话收到两份技能正文且无需递归搜索磁盘。
- [x] 分场景记录入口、实际复制内容、会话证据及结论。仅输入框显示 Markdown、仅收到部分正文或缺少实际发送证据均不能判为通过。记录未通过或未验证项。

## 实机验收记录

用户提供的两个实机会话均已发送并完成回复。以下引用按发送记录还原 Markdown 转义，完整提示词见会话链接。

- [单技能「加载技能」](codex://threads/01a2b271-437d-75e3-b79c-e12c414ac9c5) 发送 `[$tdd](C:/Users/whq52/.codex/skills/tdd/SKILL.md)`。会话确认收到 tdd 并引用 “TDD is the red → green loop.”，与安装文件第 8 行一致。通过。
- [多技能「执行规格」](codex://threads/01a2b271-ba07-7262-a61f-3075b8cc9d59) 首行 `[$implement-spec](C:/Users/whq52/.codex/skills/implement-spec/SKILL.md)`，共享片段含上述 tdd 链接，后续分别为 `$implement-spec` 和 `$tdd`。回复分别引用 “The goal is the entire spec implemented on a single **integration branch**, with every ticket resolved the way the issue tracker closes work.” 和同一条 tdd 原句，与安装文件第 11、8 行一致。通过。

两次测试会话均无工具调用或递归搜索。会话记录无法单独确认来自侧栏还是全局入口。含空格路径的客户端注入、手动复制框未实测。用户此前反馈两轮测试分别为 36 项、137 项通过。未提交。