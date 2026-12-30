# 06: 新增只读 issue_context 项目上下文查询

Type: task
Status: done
Label: enhancement
Blocked by: 05
Assignees: Codex
Updated: 2026-12-30 15:56:30

## 目标

一次了解当前任务给谁提供什么，避免默认读取整个项目正文。

## 实施范围

按明确工作区和事项身份查找父级、直接前置、反向依赖以及明确引用的决策位置。复用现有索引、摘要和扫描异常语义。按预算返回来源、状态、已存记录及补读线索，不调用模型、不递归加载全文。

## 验收标准

演示一张前置供多张票接入、独立票、跨目录引用、环、缺失及歧义。区分无依赖、未覆盖与截断，不能虚构后续需求。长人读附录不进入结果。提供工具不可用时的现有列表和批读路径。

关联 [主规格](../spec.md)。实施前按项目规则确认方案。

## 执行摘要

2026-12-30 用户确认方案后已认领，沿用主规格 #01 基线。已实现只读 issue_context，复用工作区扫描、依赖解析和分层记录。传 root、feature、kind，票据另传 number。items 合并自身、父级、直接前置、接入方及决策角色。decisions 定位正式区相对 Markdown 链接，ADR 仅提供位置，未验证文件存在。cycle 表示已发现经过当前事项的环。核对 scanComplete、errors、truncated，按 readView 补读。缺工具时跨目录翻完 issue_list 精简列表，双向核对依赖并用 issue_get_many 补读。#07 仍须读当前验收及评论。

已同步工具契约、两端说明和工具清单测试。新增用例覆盖多接入方、独立票、跨目录、环、缺失、歧义、决策位置、预算及长附录隔离。规范和规格静态审查均无阻塞项，另补残缺附录伪依赖防护及用例。经用户授权，测试代理运行 markdown-tools、mcp-apps-server、git-links-endpoint、codex-plugin-build 和 antigravity-plugin-build 五个测试文件，退出码 0，155/155 通过，失败、取消、跳过、待办均为 0，耗时 42946.8427 ms。issue_context 四项新增用例全部通过。#06 验收完成，未部署，真实宿主验证留给 #09。
