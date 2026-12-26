# 07: 确认列表、规格下钻、预览与快捷按钮的粗略交互

Type: prototype
Status: wontfix
Resolved: 2026-11-29T00:04:50+08:00
Blocked by: 03, 04, 06
Label: wayfinder:grilling
Updated: 2026-12-26 17:37:09

## Question

在[状态与进度规则](03-status-progress.md)、[按钮行为](04-prompt-actions.md)及[宿主方案](06-host-selection.md)确定后，什么最小界面能让用户顺畅完成“浏览规格、查看所属任务、预览描述、添加提示词”？

先向用户展示并取得本轮原型计划确认，再使用 prototype 技能制作最小、可丢弃的讨论材料；不把本票当作产品开发授权。用户必须亲自反馈，不能由 Agent 代替用户评价或验收。

原型应覆盖返回上级、预览与下钻的点击区分、独立快捷按钮的位置，以及空项目、文件格式错误、内容变更和会话不可用的代表性状态。卡片内编辑与拖拽改状态不在首版范围。

资产放在本规划目录中并从本票链接，不修改参考子模块。解决时记录用户确认的交互与仍需后续澄清的问题，不把一次展示当成所有细节已经决定。

## Answer

本票不单独补写答案，以 `wontfix` 收口：交互结论已在首版交付前生效并固化到 [首版规格](../spec.md)、由[离线交互原型](../prototype/panel-interaction-prototype.html)与已交付面板体现。对应内容见 Solution 与 User Stories（卡片类型/标题/状态、父子下钻与返回、Markdown 预览、独立快捷动作、结果如实报告）以及 Implementation Decisions 的面板与刷新条目。

用户当时确认离线原型足以结束本轮讨论；标签颜色等遗留细节随产品迭代处理，作为地图 Not yet specified 保留，不再由本票跟踪。


## 标签颜色建议处理记录

- 标签颜色｜已转票｜2026-12-26｜[类别语义配色与重复分类标签去重 #04](../../panel-type-icons/issues/04-category-colors-and-label-dedup.md)。共同出处为[面板地图第 45 行](../map.md)、[交互原型 #07 第 23 行](../issues/07-panel-interaction.md)。
- 依据：维护者确认 Q33–Q35。已有状态配色和类型图标，补充 bug、enhancement 类别语义色并去除重复分类展示，普通标签保持中性，原票据数据不变。
- 讨论中追加的深色背景与配色反馈（Q36–Q40）独立进入[深色重设计地图](../../dark-theme-redesign/map.md)及[对比原型 #01](../../dark-theme-redesign/issues/01-dark-theme-comparison.md)。共享主题变量，最终色板待维护者对比后决定。
