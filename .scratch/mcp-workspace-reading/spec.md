# Matt MCP 全工作区只读检索与批量读取能力

Status: open
Updated: 2026-12-26 17:43:06

## 背景与目标

来源 [规格收口与建议管理 #05 · S01](../spec-closure-and-suggestions/issues/05-建议盘点-快捷入口与全工作区只读盘点.md#s01-matt-mcp-全工作区只读检索与批量读取能力)，2026-12-26 维护者确认 Q1–Q7、Q12–Q14。全工作区盘点、查重和追溯需要跨开放与已结束事项读取原文，并能说明覆盖缺口。关联 [安全写入探索地图](../mcp-safe-writing/map.md)，两者独立推进。

## 第一期范围

1. [首票 #01 统一 MCP 工具命名与跨宿主指引](issues/01-unify-issue-tool-names.md)。统一用 issue_*，按宿主暴露的命名空间调用。
2. 扩展 issue_list，默认返回兼容。可选精简、分页与续页游标，提供可直接读取的 feature、kind、number（适用时）、路径、标题、状态、digest。报告分类型总数、扫描失败路径和原因，区分有下一页与扫描不完整。无筛选时覆盖整个工作区，含独立票。
3. 只新增只读 issue_get_many。沿用 issue_get 的 root、路径和身份校验，逐项返回来源、digest、完整 Markdown 或失败原因。正文、评论、实施、收口及历史自由文本均须保留，避免重复返回 body。数量与返回预算共同控制批次，超长项可续读，禁止静默截断。失败项可独立重试。
4. 比较枚举和读取指纹，结束时支持复列核对新增、修改、删除，按变化补读。续读跨版本不得拼接。分别报告枚举完整性、读取完整性及期间变化，无法稳定核实时列出缺口。
5. 同步各宿主注册、权限、操作指引和盘点模板。旧版可回退逐项读取并说明能力缺口。MCP 负责事实与定位，模型负责语义去重和决策。第一期不持久化缓存、索引或报告，不扩展写入工具。

## 实测基线及验收

2026-12-26 本次盘点建票前，17 规格、6 地图、136 票。1 次列表加 159 次读取，列表文本 46,030 字符。单项读取 data 序列化累计 1,311,591 字符，含 markdown 606,044、重复 body 586,827。159 项全部读回，扫描遗漏及期间变化无法证明，Token 未知。该数据不代表完整界面流程已验收。

- [ ] 同一批样本对照新旧链路，记录调用次数、返回字符量、重试、耗时与降级。性能目标为调用减少至少 80%，返回量减少至少 40%。按相同口径统计，单列列表与读取数据，耗时不设硬阈值。
- [ ] 强制要求可读原文覆盖 100%，续读拼接与单项原文一致，无静默遗漏或重复。扫描失败、单项失败、超长文本、读取中增删改均有明确报告，失败不误报全量成功。
- [ ] 旧版调用、各宿主工具发现、模板回退、默认只读且无持久化可核查。

## 第二期（暂缓）

第一期复测后，若全量处理仍受上下文或重复分析成本制约，再评估 issue_search 关键词定位、章节与评论节选、按 digest 跨会话增量分析和续办。先明确保存位置、授权和缓存失效。即使票面未变也复核代码、重提条件和跨票重复，不能靠关键词排除旧票。

## 实施基线

2026-12-26 · [首票 #01](issues/01-unify-issue-tool-names.md) · HEAD `f4825ea6779b0331d3b1e329e8358dda9b5711a0`

无已暂存改动。以下为认领前未暂存（第二列 M）与未跟踪（??）文件。

```text
 M .scratch/card-text-filter-search/issues/04-检索端点与快照过期时的控件纪律.md
 M .scratch/card-text-filter-search/issues/08-键盘闭环与当前预览被筛掉时的退出.md
 M .scratch/git-status-view/map.md
 M .scratch/git-status-view/spec.md
 M .scratch/matt-skill-catalog/issues/01-建立本地-matt-技能目录并复制技能指令.md
 M .scratch/matt-skill-catalog/issues/02-浏览技能的双语完整说明.md
 M .scratch/matt-skill-catalog/spec.md
 M .scratch/project-docs-view/issues/01-一级-任务-文档-视图切换与默认约定文档的只读发现和预览.md
 M .scratch/project-docs-view/issues/04-特性级调研文档与规格-探索地图的双向轻关联与跨视图跳转.md
 M .scratch/project-docs-view/spec.md
 M .scratch/spec-closure-and-suggestions/issues/05-建议盘点-快捷入口与全工作区只读盘点.md
 M .scratch/vscode-matt-local-panel/issues/07-panel-interaction.md
 M .scratch/vscode-matt-local-panel/issues/27-兼容-to-spec-的加粗状态字段与-to-tickets-的缺-type-模板.md
 M .scratch/vscode-matt-local-panel/issues/37-收敛字段行与列表块判定到-markdown-mjs-一处共用.md
 M .scratch/vscode-matt-local-panel/map.md
 M .scratch/vscode-matt-local-panel/spec.md
?? .scratch/card-text-filter-search/issues/11-排查正文搜索命中数与卡片命中徽标不一致.md
?? .scratch/card-text-filter-search/issues/12-折叠分组显示隐藏子票的搜索命中汇总.md
?? .scratch/card-text-filter-search/issues/13-票据详情读取失败后失效对应正文搜索缓存并同步命中状态.md
?? .scratch/dark-theme-redesign/issues/01-dark-theme-comparison.md
?? .scratch/dark-theme-redesign/map.md
?? .scratch/git-workflow-integration/map.md
?? .scratch/mcp-safe-writing/map.md
?? .scratch/mcp-workspace-reading/issues/01-unify-issue-tool-names.md
?? .scratch/mcp-workspace-reading/spec.md
?? .scratch/panel-type-icons/issues/04-category-colors-and-label-dedup.md
```
