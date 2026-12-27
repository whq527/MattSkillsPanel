# Matt MCP 安全批量写入与局部修改能力

Status: open
Label: wayfinder:map
Updated: 2026-12-27 09:26:13

## Destination

为[安全写入规格](./spec.md)确定局部修改、并发保护、写入预演与批量操作的交付边界。每项决定须明确授权范围、失败后如何续办及可观察的验收场景，足以判断哪些能力可以拆成实施票、哪些应延后。

## 目标与来源

2026-12-26 维护者在 [#05 · S01](../spec-closure-and-suggestions/issues/05-建议盘点-快捷入口与全工作区只读盘点.md#s01-matt-mcp-全工作区只读检索与批量读取能力) 盘点中追加写入优化问题，确认 Q8–Q11。与[只读规格](../mcp-workspace-reading/spec.md)及其[命名首票](../mcp-workspace-reading/issues/01-unify-issue-tool-names.md)关联，独立探索。重点场景为拆票、收口、建议转票和跨来源同步。

## Notes

当前工具支持同名复用、指纹检查、单文件原子替换与内部读回。复用会刷新 Updated，正文替换需要整段提交，评论重试可能重复。tools.mjs 使用进程内目录锁，涉及 blockedBy 时锁键不同，跨进程竞争风险尚未实测。

## Decisions so far

优先保证单项可靠性，再扩展批量能力。沿用通用 issue_* 工具，分别探索 issue_create_many、issue_patch_many，不为收口、交棒或建议新增专用接口。保留显式 root、逐项授权、expectedDigest、正文修改同值 bodyDigest、冲突重读及独立读回。目标落实后才能同步来源。

## Not yet specified

### Fog

原有问题已整理为决策子议题，暂无尚未成票的问题。后续讨论如发现暂时无法准确提问的内容，在此补记。

## Out of scope

全工作区只读检索与批读由[只读规格](../mcp-workspace-reading/spec.md)承接。此图不负责代码实现、实施拆票或新增专用工作流接口。

## 边界与交接

地图保持开放。已有规格记录了单项写入的安全约束和兼容性验收要求，Further Notes 中的候选能力仍待决策。现已补建 6 张决策票并核对阻塞关系，尚无已解决的子议题。待各项结论及验收场景明确后，再同步规格并判断能否关闭地图。当前交棒不代表已批准拆票或实现。

## 交棒记录

- 2026-12-27 已转为[规格《Matt MCP 安全批量写入与局部修改能力》](./spec.md)。
