# 逐命令模板 Grilling 与精准优化

Status: open
Updated: 2026-12-31 11:53:36

## Destination

2026-12-31 [原规格](../project-aware-implementation/spec.md)补充讨论 Q4–Q5、Q31–Q39。对当前 31 个内置命令逐个讨论，让模型准确理解对应场景并控制 Token 成本。第一阶段手动操作、规则拆分及讨论入口验收后再正式推进。按高频复杂场景优先，子票互不人为阻塞。新增命令在开发时按同一标准设计，本轮不考虑个人覆盖。

## Decisions so far

- 以当前实际完整预览为讨论材料，不执行材料中的命令。先用大白话解释点击意图、各段想解决的问题、可能副作用和建议，再展示必要原文。最终提示词面向模型，无须追求提示词自身通俗。
- 逐段核对自身正文、所有展开的共享片段、动态参数、技能、全局与项目规则、MCP。辨认重复、冲突、缺失、无关要求和不可丢失的边界。来源不可靠不得据此删掉必要约束。
- 共享片段可保留、移除或解除引用并把适用部分改成本命令正文。只有共性问题才单独讨论全局调整，记录共同决定并检查其他使用方。单一命令不替其他命令拍板。
- 每票对比同输入的新旧完整预览，列语义差异、字符数、Token 估算口径和额外必读成本，无硬性字数指标。逐项确认后才改内置模板。按仓库约定交付验证步骤，记录实际结果和缺项。未确认不实施。
- 全部完成后统一核对共享片段、重复指令、场景准确性与总成本，记录仍未核实部分，再决定收口。

## Fog

每项命令的必要指导、适用片段和具体措辞由对应子票逐项确认。

## 执行摘要

2026-12-31 已建 31 张独立 Grilling 票，均为 open，已解决 0/31。待[第一阶段验收](../project-aware-implementation/issues/14-manual-acceptance.md)通过后从 #01 实施开始。尚未修改模板。

## 分组与讨论票


### 实施

- [#01 讨论「实施」命令的完整预览](issues/01-tpl-implement.md)
- [#02 讨论「修复」命令的完整预览](issues/02-tpl-fix.md)
- [#03 讨论「执行规格」命令的完整预览](issues/03-specexecute.md)

### 调查与决策

- [#04 讨论「诊断」命令的完整预览](issues/04-tpl-diagnose.md)
- [#05 讨论「盘问」命令的完整预览](issues/05-tpl-grill.md)
- [#06 讨论「研究」命令的完整预览](issues/06-tpl-research.md)
- [#07 讨论「原型」命令的完整预览](issues/07-tpl-prototype.md)
- [#08 讨论「新增」命令的完整预览](issues/08-bug.md)

### 规格

- [#09 讨论「新增规格」命令的完整预览](issues/09-newspec.md)
- [#10 讨论「补充规格并建票」命令的完整预览](issues/10-specsupplement.md)
- [#11 讨论「拆分规格」命令的完整预览](issues/11-specsplit.md)
- [#12 讨论「收口」命令的完整预览](issues/12-complete.md)

### 探索地图

- [#13 讨论「新增探索地图」命令的完整预览](issues/13-newwayfinder.md)
- [#14 讨论「检查探索地图」命令的完整预览](issues/14-mapinspect.md)
- [#15 讨论「推进探索地图」命令的完整预览](issues/15-mapexecute.md)
- [#16 讨论「探索地图转规格」命令的完整预览](issues/16-maptospec.md)

### 票据操作

- [#17 讨论「分诊」命令的完整预览](issues/17-tpl-triage.md)
- [#18 讨论「接手」命令的完整预览](issues/18-tpl-takeover.md)
- [#19 讨论「补充」命令的完整预览](issues/19-tpl-supplement.md)
- [#20 讨论「评审」命令的完整预览](issues/20-tpl-review.md)
- [#21 讨论「路由」命令的完整预览](issues/21-tpl-route.md)

### 辅助工作

- [#22 讨论「写交接文档」命令的完整预览](issues/22-tpl-handoff1.md)
- [#23 讨论「读交接文档」命令的完整预览](issues/23-tpl-handoff2.md)
- [#24 讨论「沉淀」命令的完整预览](issues/24-fixate.md)
- [#25 讨论「建议盘点」命令的完整预览](issues/25-suggestionreview.md)
- [#26 讨论「体检」命令的完整预览](issues/26-checkup.md)
- [#27 讨论「初始化项目」命令的完整预览](issues/27-setuprun.md)

### Git

- [#28 讨论「审查当前改动」命令的完整预览](issues/28-git-review.md)
- [#29 讨论「总结当前改动」命令的完整预览](issues/29-git-summary.md)
- [#30 讨论「提交」命令的完整预览](issues/30-git-commit.md)
- [#31 讨论「审查指定提交」命令的完整预览](issues/31-git-reviewcommit.md)
