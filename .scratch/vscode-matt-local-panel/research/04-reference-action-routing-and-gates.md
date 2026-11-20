# 参考仓库卡片分流与可实施判定研究

## Executive Summary

参考仓库并不是用单一字段判断“诊断票”或“可实施票”。它把判定拆成三层：**分流状态/标签**决定当前应做什么工作，**对象类型**决定票的默认语义，**动作门禁**决定按钮是否真的可点击。缺省缺陷票进入 `bug + needs-triage`，普通无标签票也按诊断处理；规格票和规格实施子票默认进入 `ready-for-agent`。只有在问题、方案、范围和可验证验收条件已经明确，并且前置阻塞满足时，票才适合实施；但 UI 的“实施”文案主要依赖标签优先级，标签本身并不证明正文质量已经达标。[ ^1 ][ ^2 ]

用户提供的两个外部参考也符合这个模型：字体配置票的正文已形成实施规格并标为 `ready-for-agent`；x64 打包票的主要工作已完成静态定位，但当前 `ready-for-human`，需要人工复验，不能仅凭“存在问题”把它归为诊断或直接实施。[ ^3 ]

## 1. 判定模型

### 1.1 分流状态表示工作阶段

仓库支持五种互斥的分流状态：`needs-triage`、`needs-info`、`ready-for-agent`、`ready-for-human`、`wontfix`。写入新状态会替换旧状态；一次写入多个分流状态会被拒绝。因此应把它理解为一个阶段状态，而不是可叠加的能力标签。[ ^4 ]

典型流转为：

```mermaid
graph LR
    A[无标签或 needs-triage] --> B{信息是否足够}
    B -->|否| C[needs-info]
    C -->|补齐信息| A
    B -->|代理可实施| D[ready-for-agent]
    B -->|需要人工| E[ready-for-human]
    B -->|已实现或不做| F[wontfix]
```

`needs-triage` 表示尚未完成维护者评估；`needs-info` 表示缺少阻塞判断或开工所需信息；`ready-for-agent` 表示可以交给代理；`ready-for-human` 表示需要人工判断、外部访问、设计决策或人工测试；`wontfix` 要求留下实现位置或否决理由。[ ^5 ]

### 1.2 对象类型提供默认语义

建票规则将对象分为地图、地图子票、规格、规格实施子票、缺陷和普通票：

| 对象类型 | 默认含义 | 默认标签/约束 |
|---|---|---|
| `map` | 探索/决策容器 | `wayfinder:map` |
| `map-ticket` | 研究、原型、讨论或任务 | 必须选一个 `wayfinder:*` 标签 |
| `spec` | 已定稿规格 | `ready-for-agent` |
| `spec-ticket` | 可独立验证的实施切片 | 父票必须是规格，默认 `ready-for-agent` |
| `bug` | 待核实缺陷 | `bug + needs-triage` |
| `issue` | 普通票 | 不自动补分流标签 |

这说明“可实施”首先来自票的来源和结构：规格及其实施子票默认位于实施队列，缺陷票默认先进入诊断；地图子票是研究或决策工作，不应直接等同实施票。[ ^6 ]

但这些只是**建票默认值**，不是自动质量证明。显式状态可以覆盖默认值；正文是否已经包含充分的根因、方案、验收和范围，仍由分流流程确认。[ ^6 ][ ^7 ]

## 2. 哪些票需要诊断

### 2.1 UI 动作规则

普通票的动作由标签按顺序匹配：

| 匹配优先级                 | UI 动作 | 语义          |
| --------------------- | ----- | ----------- |
| 无标签或 `needs-triage`   | 诊断    | 先核实问题，不开始实施 |
| `ready-for-human`     | 接手    | 转人工处理       |
| `needs-info`          | 补充    | 补齐开工信息      |
| `bug`                 | 修复    | 缺陷实施路径      |
| `wayfinder:grilling`  | 讨论    | 继续决策        |
| `wayfinder:research`  | 研究    | 收集事实        |
| `wayfinder:prototype` | 原型    | 验证方案        |
| `wayfinder:task`      | 执行    | 执行地图任务      |
| `ready-for-agent`     | 实施    | 调用代理实施      |
| 其他                    | 执行    | 通用执行        |

由于采用第一项命中，`bug + ready-for-agent` 会显示“修复”，而不是“实施”；`bug + needs-triage` 会显示“诊断”。因此不能只问“有没有 `ready-for-agent`”，还必须检查更高优先级标签。[ ^8 ]

### 2.2 诊断动作的边界

诊断提示词要求读取票正文、评论和标签，核实是否已经实现或曾被否决，必要时复现或追问；它明确要求**不改业务代码、不开始实施**。信息不足时，应转 `needs-info`，正文记录已确认事项、缺失项、具体问题和等待对象；答复覆盖全部缺口后再回到 `needs-triage` 重新评估。[ ^5 ][ ^9 ]

对于缺陷建票，实际行为、期望行为、复现步骤和环境是关键输入。四项都为空时应先追问而不建票；已有现象但信息不完整时建票并标 `needs-info`。这比“卡片标题看起来像问题”更严格。[ ^2 ]

## 3. 哪些票可以实施

### 3.1 `ready-for-agent` 的内容门槛

可实施票不只是带标签，还应有代理简报。规范要求至少包括：类别、摘要、当前行为、期望行为、关键接口或影响面、可独立验证的验收判据，以及明确的范围外事项。正常分流应通过评论留下简报；维护者也可直接覆盖状态，但在缺少简报时应补问是否需要简报。[ ^5 ]

规格转实施的路径是：先将讨论结论汇总为规格，再拆成可独立验证的端到端纵向切片；用户确认拆分和依赖顺序后，实施子票默认标 `ready-for-agent`。因此“可实施”的核心不是标题写了 task，而是工作已被切成可验证、范围明确、依赖可追踪的票。[ ^7 ]

### 3.2 票型与实施动作的冲突

规格容器本身可能带 `ready-for-agent`，但 UI 先识别容器身份而非直接套用普通票规则：没有子票时显示“拆票”；有未关闭子票时显示“执行”；全部子票关闭时显示“完成”。所以规格容器不能仅凭标签判断为普通“实施票”。[ ^8 ]

地图容器同样按子票统计呈现“检查/执行/完成”，而地图子票按自身 `wayfinder` 标签呈现研究、原型、讨论或执行。容器三态优先于普通票标签。[ ^8 ]

## 4. “可实施”与“按钮可点击”是两件事

即使标签决定动作文案，动作门禁还会检查：

1. 本票自身已关闭或已合并：主动作不可点击；
2. 存在明确为 `open`、票号为正整数且未合并的阻塞票：主动作不可点击；
3. 阻塞状态未知、票号无效或阻塞清单缺失：不据此禁用，保持可点击；
4. 关闭优先于阻塞，阻塞票号会去重并按升序展示。[ ^10 ]

地图卡片的展示状态更保守：未知的图外阻塞者可能让卡片显示“被挡”，但动作门仍保持可点击。反之，票有人认领时卡片可能显示“在办”，如果同时存在明确打开的阻塞票，动作仍不可点击。因此卡片状态、动作文案和动作门禁不能合并成一个判断。[ ^11 ]

禁用通常只作用于主动作和新会话按钮；复制、打开原票和进入详情仍可用。接线层还会二次检查门禁，无法唯一识别原始行时不执行回调。[ ^11 ]

## 5. 两个参考票的对照

### 5.1 字体配置票：实施型

`06-extract-font-config-widget.md` 的结构包含来源、目标与范围、非目标、实施计划、验收、状态、评论和进度。验收明确关注字体配置兼容、Reset/Cancel/OK 语义及职责迁移；文件还记录了用户批准补全 UI 的状态。因此它符合“范围已界定、接口行为已描述、验收可验证、已有实施授权”的 `ready-for-agent` 形态。[ ^3 ]

需要注意：该票曾记录过写入拒绝造成的不完整改动，所以仍应先核对当前文件和授权。`ready-for-agent` 是队列状态，不是对工作区当前实现完整性的自动保证。[ ^3 ]

### 5.2 x64 内部打包票：人工复验型，而非直接实施型

`01-x64-internal-package-flow.md` 当前标为 `ready-for-human`。正文已经给出静态根因判断、修正结果、依赖契约、修订计划、运行反馈和验收要求；当前剩余事项主要是人工复验，例如核对客户宏、调度和 ZIP 映射。它因此不是“尚未诊断”的 `needs-triage`，也不是可直接点“实施”的 `ready-for-agent`，而是等待人工接手/验证。[ ^3 ]

该票中的 `Blocked by` 文字说明是人工复验描述，不是结构化票号依赖；相邻 Admin 和 x86 票才明确使用 `Blocked by: 01`。不能把普通文字中的编号臆造为可用于按钮门禁的阻塞关系。[ ^3 ]

## 6. 推荐的实际判定顺序

```mermaid
flowchart TD
    A[读取票型、标签、状态、父子关系] --> B{是否容器?}
    B -->|是| C[按子票统计: 拆票/执行/完成]
    B -->|否| D{是否关闭或合并?}
    D -->|是| X[动作不可点击]
    D -->|否| E{是否存在明确 OPEN 且票号有效的阻塞票?}
    E -->|是| X
    E -->|否| F{按标签优先级选动作}
    F --> G{无标签或 needs-triage?}
    G -->|是| H[诊断，不改业务代码]
    G -->|否| I{needs-info?}
    I -->|是| J[补充信息]
    I -->|否| K{ready-for-agent 且无更高优先级标签?}
    K -->|是| L[实施]
    K -->|否| M[按 bug/wayfinder/人工状态处理]
```

落实到两个参考票：

- 字体配置票：检查 `ready-for-agent`、票型和阻塞关系；若没有更高优先级标签且没有明确打开的阻塞票，可显示并点击“实施”。
- x64 打包票：检查 `ready-for-human`；动作应走人工接手/复验，而不是诊断或代理实施。若产品实现使用的是普通票规则，则“接手”优先于 `bug` 和 `ready-for-agent`。

## Confidence Assessment

- **高置信度**：标签动作优先级、五种分流状态互斥、缺陷/规格默认标签、关闭/明确打开阻塞票的动作门禁，均有源码和测试证据。[ ^4 ][ ^8 ][ ^10 ]
- **中高置信度**：`ready-for-agent` 的内容门槛来自流程规范和代理简报文档；代码不会自动验证全部正文质量，因此“可实施”仍包含维护者判断。[ ^5 ][ ^7 ]
- **中置信度**：两个外部参考票的最终可点状态只能依据快照正文和标签推断；未运行 UI、未请求线上票据、未执行测试。字体票的实际文件状态和 x64 票的当前人工复验结果仍需用户在工作区核验。[ ^3 ]
- **范围限制**：本报告基于本地仓库、用户提供的票据快照和本地参考文件，未访问 GitHub 或外部网络。

## Footnotes

[^1]: [src/client/kernel/row-actions.ts:46-64](E:/ai/MattSkills/dsh-mattpocock-skills-deck/src/client/kernel/row-actions.ts#L46-L64); [src/deck/rules/object-kind.ts:69-93](E:/ai/MattSkills/dsh-mattpocock-skills-deck/src/deck/rules/object-kind.ts#L69-L93)
[^2]: [config/prompts/ticket-creation.yaml:12-17,166-178](E:/ai/MattSkills/dsh-mattpocock-skills-deck/config/prompts/ticket-creation.yaml#L12-L17); [package/bundled-skills-zh/triage/SKILL.md:24-45](E:/ai/MattSkills/dsh-mattpocock-skills-deck/package/bundled-skills-zh/triage/SKILL.md#L24-L45)
[^3]: [06-extract-font-config-widget.md:3-59](D:/work/code/OnlineReviewer/.scratch/ui-font-settings/issues/06-extract-font-config-widget.md#L3-L59); [01-x64-internal-package-flow.md:3-155](D:/work/code/CAVICPackage/.scratch/packaging-update/issues/01-x64-internal-package-flow.md#L3-L155); [02-admin-package-flow.md:1-7](D:/work/code/CAVICPackage/.scratch/packaging-update/issues/02-admin-package-flow.md#L1-L7); [03-x86-package-flow.md:1-7](D:/work/code/CAVICPackage/.scratch/packaging-update/issues/03-x86-package-flow.md#L1-L7)
[^4]: [src/deck/tools/issue-patch-labels.ts:91-105](E:/ai/MattSkills/dsh-mattpocock-skills-deck/src/deck/tools/issue-patch-labels.ts#L91-L105); [tests/verify-1832-single-triage-state.ts:174-226](E:/ai/MattSkills/dsh-mattpocock-skills-deck/tests/verify-1832-single-triage-state.ts#L174-L226)
[^5]: [package/bundled-skills-zh/triage/SKILL.md:68-90](E:/ai/MattSkills/dsh-mattpocock-skills-deck/package/bundled-skills-zh/triage/SKILL.md#L68-L90); [package/bundled-skills-zh/triage/AGENT-BRIEF.md:28-68](E:/ai/MattSkills/dsh-mattpocock-skills-deck/package/bundled-skills-zh/triage/AGENT-BRIEF.md#L28-L68); [config/prompts/ticket-action-templates.yaml:12-15,239-260,302-322](E:/ai/MattSkills/dsh-mattpocock-skills-deck/config/prompts/ticket-action-templates.yaml#L12-L15)
[^6]: [src/deck/rules/object-kind.ts:29-35,69-93](E:/ai/MattSkills/dsh-mattpocock-skills-deck/src/deck/rules/object-kind.ts#L29-L35); [src/deck/rules/object-kind.ts:162-247](E:/ai/MattSkills/dsh-mattpocock-skills-deck/src/deck/rules/object-kind.ts#L162-L247); [docs/agents/issue-tracker.md:160-174](E:/ai/MattSkills/dsh-mattpocock-skills-deck/docs/agents/issue-tracker.md#L160-L174)
[^7]: [package/bundled-skills/to-spec/SKILL.md:11-19](E:/ai/MattSkills/dsh-mattpocock-skills-deck/package/bundled-skills/to-spec/SKILL.md#L11-L19); [package/bundled-skills/to-tickets/SKILL.md:25-65](E:/ai/MattSkills/dsh-mattpocock-skills-deck/package/bundled-skills/to-tickets/SKILL.md#L25-L65)
[^8]: [src/client/kernel/row-actions.ts:28-64,90-110](E:/ai/MattSkills/dsh-mattpocock-skills-deck/src/client/kernel/row-actions.ts#L28-L64); [src/client/kernel/container-view.ts:46-79,103-127](E:/ai/MattSkills/dsh-mattpocock-skills-deck/src/client/kernel/container-view.ts#L46-L79); [tests/verify-1295-dual-panel.ts:769-793](E:/ai/MattSkills/dsh-mattpocock-skills-deck/src/client/kernel/row-actions.ts#L28-L64)
[^9]: [config/prompts/ticket-action-templates.yaml:1-27,157-177,239-260](E:/ai/MattSkills/dsh-mattpocock-skills-deck/config/prompts/ticket-action-templates.yaml#L1-L27); [tests/verify-prompts.ts:1647-1701](E:/ai/MattSkills/dsh-mattpocock-skills-deck/tests/verify-prompts.ts#L1647-L1701)
[^10]: [src/client/kernel/detail-top-gate.ts:27-80](E:/ai/MattSkills/dsh-mattpocock-skills-deck/src/client/kernel/detail-top-gate.ts#L27-L80); [tests/verify-1792-card-action-gate.ts:174-193](E:/ai/MattSkills/dsh-mattpocock-skills-deck/tests/verify-1792-card-action-gate.ts#L174-L193)
[^11]: [src/client/views/mapDetailV2/model/tickets/ticketCardFacts.ts:177-219,389-426](E:/ai/MattSkills/dsh-mattpocock-skills-deck/src/client/views/mapDetailV2/model/tickets/ticketCardFacts.ts#L177-L219); [src/client/views/cards/PixelCardBtns.ts:37-75](E:/ai/MattSkills/dsh-mattpocock-skills-deck/src/client/views/cards/PixelCardBtns.ts#L37-L75); [tests/verify-1792-card-action-gate.ts:245-281,328-359](E:/ai/MattSkills/dsh-mattpocock-skills-deck/tests/verify-1792-card-action-gate.ts#L245-L281)
