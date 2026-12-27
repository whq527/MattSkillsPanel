# 深色模式整体配色与视觉层次重设计

Status: open
Updated: 2026-12-27 09:17:09

## 目标与来源

2026-12-26 维护者在标签颜色讨论中反馈深色背景过深、整体配色不理想，确认 Q36–Q40。希望提高页面、面板与卡片的层次，让长时间阅读、查找和操作更舒适。早期标签建议见[原地图第 45 行](../vscode-matt-local-panel/map.md)、[原型 #07 第 23 行](../vscode-matt-local-panel/issues/07-panel-interaction.md)，由[类别配色增强 #04](../panel-type-icons/issues/04-category-colors-and-label-dedup.md)独立承接，共享主题变量。

## Decisions so far

- [原型 #01](issues/01-dark-theme-comparison.md) 已 resolved。维护者确认 [v3.1 离线原型](prototype/dark-theme-v3.1.html) 为唯一还原基准。深色选 C2 柔和纸张，保留硬边并减轻阴影。浅色按后续确认扩至 V3 纸面和按钮状态。原 A/B/C 与浅色 V2 仅作对照。
- 普通操作、绿色主操作、蓝色新增需求和红色新增 Bug 分别配对前景与背景。技能目录「关闭」上方留 6 px、右侧留 5 px，保留点击面积。具体采用项、排除项、参数和维护者复核要求见 [#01 的 Answer](issues/01-dark-theme-comparison.md#answer)。
- 保留手动选择和跟随宿主深浅模式，以面板色板控制主要视觉层次，保留必要的无障碍适配。类别配色与展示去重仍由 [类别配色增强 #04](../panel-type-icons/issues/04-category-colors-and-label-dedup.md) 独立承接。

## Fog

1. 在真实宽窄面板、文档与代码块、Git Diff、设置和滚动条中，如何稳定复现选定层次，并避免类别、状态、阻塞、搜索命中与选中冲突？
2. 不同宿主实际提供哪些主题变量，如何验证手动、跟随、动态切换与强制色彩下的可读性和焦点？

## 交接

原型选择已完成。后续规格以 #01 明列的确认项为限，由本次拍板的维护者复核。当前地图保持开放，尚未据此创建正式规格或实施产品改动。

## 交棒记录

- 2026-12-27 已将原型 #01 的定版结论转为[深色模式整体配色与视觉层次重设计规格](./spec.md)。地图保持开放。