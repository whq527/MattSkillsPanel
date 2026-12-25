# PROTOTYPE — 「Git」一级视图 · 宽窄栏 / Diff / Worktree（可丢弃，不进 main）

票：`.scratch/git-status-view/issues/04-宽窄栏-git-视图与-diff-worktree-交互可丢弃原型.md`
问题：在 #01（Worktree 口径）与 #02（交互口径）定下后，「Git」视图在宽屏与窄侧栏下的真实观感、信息密度与操作手感如何，哪些布局与样式口径应固化进规格。

> 假设（与票面文字的出入）：票面第 1 节写的「窄栏两段式列表 ↔ 详情」已被 #02 `## Answer` 修订为「≤800px 仅精简状态条 + 未提交清单 + 行内快捷动作，无历史、无 Diff 预览」。本原型按 #02 为准。

## 运行

```
node .scratch/git-status-view/prototype/serve.mjs     # → http://127.0.0.1:4178/?variant=A&width=1100&scenario=dirty
```

也可直接双击 `index.html`（file:// 下剪贴板走降级复制）。零依赖；mock 数据，状态只在内存。

## 文件

| 文件 | 作用 |
| --- | --- |
| `index.html` | 控制页：变体 / 宽度 / 场景 / 宿主 / 主题 / 减少动效 / 强制色彩模拟；把面板放进指定宽度的 iframe，让 `@media (max-width: 800px)` 真实生效 |
| `frame.html` | 宿主外壳（顶栏、`#primary-tabs`「任务 / 文档 / Git」）+ 「Git」视图挂载点 |
| `host-styles.snapshot.css` | `.github/extensions/matt-local-panel/styles.css` 在 `3c4f445` 的逐字快照，保证以后仍能还原同一版宿主外观 |
| `prototype.css` / `prototype.js` / `mock-data.js` | 三变体实现与 mock 数据 |

## 变体（`?variant=`，← → 键切换，默认 `D`）

| 变体 | 一句话 | 状态条 | Worktree 切换器 | 清单行 / 分组 | 二级切换 |
| --- | --- | --- | --- | --- | --- |
| **A 硬边印章** | 最贴宿主既有语言（3px 框、硬阴影、绿色强调、docs 视图同款面板） | 印章边框单条，可折行 | 下拉按钮 + 弹层（条目含路径与「复制路径」，窄栏精简） | 描边卡片行；静态分组条 | 页签（同 `#primary-tabs` 风格） |
| **B 账本步进** | 扁平、高密度、1px 发丝线 | 一行「提示符」式，二级切换并入同一行 | **步进器 `‹ 2/4 分支 ›` + 点名称开弹层** | 单行 `目录/文件名`，粘性分组头 | 下划线文字页签 |
| **C 轨道卡片** | 圆角卡片 + 计数磁贴 | 分支行 + 4 枚只读计数磁贴 | **常显芯片轨道**（≥2 工作树时），宽屏下方附路径与「复制路径」 | 两行行（文件名 / 目录），**可折叠分组** | 胶囊分段控件 |
| **D 混搭 A+B（默认候选）** | 顶栏 A 硬边印章 + 下半 B 账本高密度 + 可拖拽分隔条 | 印章边框单条，页签并入最右 | **左侧首钮直接作为 Worktree 切换**（≥2 时下拉弹层并含「复制分支」；单工作树点击复制分支名） | B 式单行 `目录/文件名` + 粘性分组头 + **文件/Diff 与历史上下/左右可拖拽（双击复位、方向键微调）** + 窄栏行内动作不换行靠最右 | 最右 **A 式硬边印章页签**（窄栏隐藏） |

三者都遵守 #01 / #02 已定行为；仅在视觉语言、状态条形态、切换器形态、清单行形态上结构性不同。

## 其他 URL 参数（`index.html` 与 `frame.html` 通用）

`width=1100|801|800|480|360`（仅 index）、`scenario=dirty|multi|clean|unborn|subdir|subdir-missing|not-a-repo|git-unavailable`、`host=browser|vscode|antigravity|codex`（决定「打开原文件」是否启用）、`theme=auto|light|dark`、`reduced=1`、`forced=1`（强制色彩近似模拟；真实 `forced-colors` 规则也已写在 CSS 里）、`tab=history`、`wt=other`（multi 场景直接观测关联工作树）、`pop=1`（展开切换器弹层）。

## 可操作的状态

- 未提交：过滤、点选、`MM` 互切、重命名/权限/空文件/二进制/超大 Diff（>2000 行截断）/冲突标记/未跟踪预览、折行开关、↑↓ 键切换。
- 历史：62 条（含 4 个 merge、ref 徽标折叠 `+N`）、300ms 防抖「服务端」过滤、加载更多（50→62）、摘要条、展开元信息、扁平变更文件、120 文件提交、空提交。
- Worktree：主 + 4 关联 + 1 bare（被排除）；`detached`、`locked`、`prunable`（禁用）；切换后顶栏项目不动；`模拟清理工作树` → 点顶栏「刷新」触发自动回退 + 顶部非阻塞提示。
- 一级标签：他页点「刷新」→ Git 标过期 → 切回自动刷新。

## 已知限制

- 项目标签条是静态外壳（只有 1 个标签、无溢出箭头），不是本原型的评审对象。
- 复制/打开均为 mock；`file://` 下无真实剪贴板权限时走 `execCommand` 降级。
- 历史列表在所有 Worktree 下共用同一份 mock。
- 强制色彩模拟只是近似，须以真实高对比度主题复核。
