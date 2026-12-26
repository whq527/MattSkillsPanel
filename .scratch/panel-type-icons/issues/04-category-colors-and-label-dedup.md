# 04: 卡片类别语义配色与重复分类标签去重

Type: task
Status: needs-triage
Label: enhancement, needs-triage
Blocked by: —
Updated: 2026-12-26 17:35:45

## 来源与目标

[原面板地图第 45 行](../../vscode-matt-local-panel/map.md) 和 [交互原型 #07 第 23 行](../../vscode-matt-local-panel/issues/07-panel-interaction.md) 留下标签颜色建议。2026-12-26 维护者确认 Q33–Q35、Q40，将范围明确为类别配色与展示去重。关联[深色主题探索地图](../../dark-theme-redesign/map.md)，共享语义颜色变量，可独立交付，原规格保持关闭。

## 验收标准

- [ ] 仅对 bug 和 enhancement 类别分别使用红色系、紫色系，保留可读文字。普通标签、负责人和依赖维持现有样式。
- [ ] Category 与 Label 表达同一分类时只显示一次，保留其他标签及原始票据数据。覆盖显式 Category、由 Label 推导类别、两者并存、无类别等情况。
- [ ] 区别于状态、阻塞、搜索命中和选中样式。覆盖浅色、深色与强制色彩，窄栏可读且不依赖颜色独自表达含义。
- [ ] 使用可替换的主题变量，避免将某套候选深色色值写死。除本票类别展示外保持浅色主题不变。
