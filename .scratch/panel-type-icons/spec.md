# 按类型区分卡片：七类显示名与图标

Status: closed
Label: 
Updated: 2026-12-21 10:16:56
## 问题背景

面板用一枚纯文字胶囊区分对象类型（[client.js] 的 `createCard` 里 `addChip(badges, 'type-chip', item.typeLabel ...)`），实际标签由 [markdown.mjs] 的 `typeLabel` 派生，共 6 种。三个问题：

1. **看不出区别。** 六种类型全是同款灰底文字胶囊，扫一列卡片只能逐字读，无法靠形状或颜色一眼分层。
2. **档位名与类型名互相干扰。** 「实施票」「决策票」已经是展开区的分档标题（[group-order.mjs] 的 `partitionChildrenByTier`），但卡片上的类型名却是「实施任务票」「探索决策票」，同一层语义出现两套词。而「地图票据」根本不是一种票的性质——它只说明「这张票归属一张探索地图」，其下仍是按 `Type:` 分出的 task / research / prototype / grilling。
3. **决策票内部的三类被压成一类。** `research` / `prototype` / `grilling` 在动作词里已有稳定中文（研究 / 原型 / 盘问，见 [actions.mjs] 的 `ACTION_LABELS`），却在卡片上统统显示为「探索决策票」，用户无法从卡片区分这三类工作。

## 目标与核心设计

### 1. 类型收敛为 7 个显示名

| 显示名 | 判定依据 |
| --- | --- |
| 规格 | `kind === 'spec'` |
| 探索地图 | `kind === 'map'` |
| 实施票 | `ticketType === 'task'` |
| 调研票 | `ticketType === 'research'` |
| 原型票 | `ticketType === 'prototype'` |
| 盘问票 | `ticketType === 'grilling'` |
| 未分类票据 | 无 `Type` 或无法识别 |

「地图票据」从显示名中彻底移除：map 下的子票按其 `Type` 显示为实施票或某一类决策票。「决策票」退回为**分组名**，只出现在展开区分档标题与筛选组说明里，不再作为卡片上的类型名。原始 Type 值保留在卡片类型胶囊的 `title` / `aria-label` 与预览详情的「类型」行（形如「调研票（Type: research）」）。

### 2. 图标：内联 SVG + 现有语义色

新增一个类型图标映射模块，提供「类型判定 → `{ key, label, tone }`」的纯函数，形状为该类型的固定 SVG 路径，颜色取现有 CSS 变量，不新增变量：

| 类型 | 形状 | 色调变量 |
| --- | --- | --- |
| 规格 | 文档 | `--info` |
| 探索地图 | 分叉路线 | `--accent` |
| 实施票 | 勾选框 | `--accent-line` |
| 调研票 | 放大镜 | `--info-line` |
| 原型票 | 方块叠加 | `--warning` |
| 盘问票 | 问号气泡 | `--danger` |
| 未分类票据 | 空心圆 | `--muted` |

已知代价：`--info` / `--info-line` 与 `--accent` / `--accent-line` 两对在 16px 下色差小，可读性由形状兜底。图标只表达类型，不叠加状态。

### 3. 落点

- 卡片类型胶囊：图标 + 短名。
- 预览详情「类型」行：图标 + 短名 + 原始 Type。
- Type 筛选胶囊：图标 + 短名，原始值放 `title`；筛选键（`ticket:task` 等）保持不变，只改显示标签。
- 「回到父票」浮动按钮：图标 + 父票短名，空间不足时只留图标并保留 `aria-label`。
- 展开区分档标题（「实施票」「决策票」）不加图标——档内会同时出现多种图标。

### 4. 去掉卡片上的重复类型信息

卡片 facts 行里现有的 `Type: xxx` 胶囊删除，原始值并入类型胶囊的 `title` / `aria-label`，避免同一事实在同一张卡片上出现两次。

## 验收标准

- [ ] 7 种类型在卡片上都显示各自的图标与短名；同一屏幕内规格、探索地图、实施票三类可仅凭图标区分。
- [ ] 决策票的三种子类型（调研票 / 原型票 / 盘问票）在卡片上显示为三个不同图标与三个不同短名。
- [ ] 「地图票据」不再作为任何位置的显示名出现；探索地图下的 `Type: task` 子票显示为实施票。
- [ ] 预览详情「类型」行同时给出中文短名与原始 `Type:` 值。
- [ ] Type 筛选胶囊显示图标 + 短名，`title` 含原始筛选键值，筛选行为与改动前完全一致。
- [ ] 卡片上不再出现重复的 `Type: xxx` 胶囊。
- [ ] 亮色与暗色主题下图标颜色均取自现有变量，两种主题下都可辨认。
- [ ] 全量面板测试通过。

## 明确不做（Out of Scope）

- 不为图标新增 `--type-*` 配色变量，也不新增第三套调色板。
- 不让图标承载状态（已结束 / 待分诊 / 格式冲突），状态继续由 `status-chip` 与识别胶囊表达。
- 不改筛选键、搜索词与已存筛选状态的语义。
- 不改 `Type:` 字段本身的取值集合，也不自动补写缺失的 `Type`。
- 不在展开区分档标题上放图标。

## 拆票进度

拆成 3 张实施票：

- #01 类型图标映射模块与类型名收敛（无阻塞）
- #02 卡片、预览、筛选与回到父票四处落点接入（阻塞：#01）
- #03 文档：GLOSSARY 补实施票、决策票与三张子类票术语（阻塞：#01）

## Comments

### agent — 2026-12-13T06:49:21.509Z

## 实施完成

3 张实施票全部完成并合入集成分支 `spec/panel-type-icons`。

**提交与合并**
- #01 e38213c → 合并 f0b1496
- #03 7bd2482 → 合并 3850b61
- #02 8f2529a → 合并 c1ba891
- 代码评审修复 1c51efe + 4ba03bb → 合并（本次提交）

**验收逐条核对**
1. 7 种类型各自图标 + 短名 → `type-visual.mjs` 的 `TYPE_ICONS` / `TYPE_VISUALS`，7 条路径互不相同（`tests/type-visual.test.mjs` 断言 path 唯一）。
2. 调研票 / 原型票 / 盘问票三个不同图标与短名 → `tests/type-visual-points.test.mjs` 的 `TYPES` 表逐项断言。
3. 「地图票据」不再出现 → 生产代码 grep 零命中；map 下的 `Type: task` 子票得 `implementation`（实施票）。
4. 预览「类型」行同时给短名与 `Type:` 原文 → `makeTypeValue` + 断言 `row.children[2].textContent === 'Type: research'`。
5. Type 筛选胶囊图标 + 短名、`title` 含原始键值 → `typeChipOption` 返回 `{ content, title: option.value }`；筛选键与 `cardFilters.types` 形态未动，`tests/card-filter.test.mjs` 的筛选行为断言未改。
6. 卡片上无重复 `Type: xxx` 胶囊 → facts 行那条 `addChip` 已删，`tests/type-visual-points.test.mjs` 断言 facts 内无 `Type:` 文本。
7. 亮暗主题颜色全部取自现有变量 → `.type-tone-*` 只给 `border-color` 与 `.type-icon` 的 `color`，引用 `--info` / `--accent` / `--accent-line` / `--info-line` / `--warning` / `--danger` / `--muted`；**未新增任何 CSS 变量**（测试断言 `--*-text` 不存在）；短名文字用 `--muted`（亮 4.82:1 / 暗 6.48:1）。
8. 全量面板测试通过 → 443 项、442 通过、0 失败、1 跳过（该跳过为既有用例）。

**额外**：`npm run build:app` 与 `npm run build:plugin` 均通过（653.0 KiB，在限制内）。

请点规格详情页的「完成」按钮做收口核对。

### agent — 2026-12-21T02:16:56.333Z

## 收口（正常完成）

**范围**：规格 + 3 张子票（#01/#02/#03 状态均为 done，无遗留阻塞）。

**依据**
- 交付：#01 e38213c、#03 7bd2482、#02 8f2529a、评审修复 1c51efe/4ba03bb 均已包含在本地长期分支 main（`git branch --contains` 均返回 main；规格合并提交 85fa70d）。无远端 PR 流程，未使用自动关单关键词。
- 检查：在 main 上执行 `npm run test:panel`，452 项、451 通过、0 失败、1 跳过（既有跳过用例）。
- 验收抽查：`git grep 地图票据` 在非测试生产代码中零命中；其余验收项对应的实现与测试见上一条「实施完成」评论（type-visual.mjs、type-visual*.test.mjs、card-filter.test.mjs 等）。
- 未新增 CSS 变量，符合 Out of Scope。

**遗留**：无未完子票、无待定项；无临时分支（仅 main）。

