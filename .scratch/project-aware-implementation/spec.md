# 面向项目整体的实施工作流与知识沉淀优化

Status: ready-for-agent
Updated: 2026-12-30 15:31:26

## 目标

让实施者能说清一张票在整个项目中的作用，让负责人看懂需要批准的变化，让后来接手的人既能快速续办，也能查清当时的取舍。普通任务不应为全部复杂场景反复加载长说明。

本规格汇总已确认的 Q1–Q43。全部票据归 MattSkillsPanel 管理。全局沟通规则的实施目标为 E:/ai/workflow-agents，其他工作在 E:/ai/MattSkillsPanel。统一在本目录回填进度，不复制第二套票。规划获准不代表已批准改代码、认领、测试或提交。

## 实施约束

### 项目视角与最小完整改动（Q1–Q10）

- 先看用户明确指令、当前票的交付及验收、关联规格、地图与架构决策，再看符合目标的成熟实现和通用约定，最后比较局部实现成本。明确来源实质冲突时解释并询问，不自行挑选。
- 结合直接前置和后续接入，按风险扩大阅读。关注职责、调用方向、数据、兼容、验证及迁移阶段。目标尚无样板可按已确认规划建立第一份实现。方向不清先提出最小必要方案询问。
- 已确定的后续需求可证明接口、类型、分层、过渡兼容的必要性。保证后续可接入，不代做后续业务。只知长期方向时避免明显堵死接入，不为假想场景建框架。超范围时确认调整或拆前置。
- 保留复用、安全、错误处理、防丢失、无障碍、测试要求和验收标准。架构改变即使票面已有要求，也在实施前用大白话明确影响并取得确认，已覆盖同一决定的确认不用重复。

### 沟通与确认（Q11–Q17、Q37）

先讲为什么、准备怎么改、影响和待决定事项。按复杂度补充项目位置、收益、风险、代价、真实备选及推荐理由。复杂关系可画前后图。主要文件说明职责，验证说明如何判断成功。简单任务保持简短，允许追问。重大分歧先讨论。所有确认尽量通俗，专业名词作补充。保留全局授权边界和既有豁免，不把编译测试或提交打包进默认确认。

### 双层记录（Q18–Q30、Q36）

正式区保留原需求、验收、依赖、评论和最新执行摘要。所有有效决定、后续约束、验证证据和缺项必须能在不读附录时获得。文件末尾仅一份人读说明，用约定的 Markdown 分隔和不可见标记界定。说明以最终实际做法为主，复用认可的解释、图表和有价值的问答。被取代的方案明确标旧，保留有用原因，不复制聊天流水。

已确认待实施、实施中、已实施与验证结果分别表述。重要变化增量更新，简单任务合并记录。普通实施按复杂度，重点覆盖架构改造与决策、Grilling、Bug 排查修复。普通研究、原型、琐碎维护不强制。公共背景在规格或 ADR 维护一份。旧票按需兼容，不批量改写。

### 读取、保护与成本（Q31–Q42）

- 列表仅看摘要。单读和批读支持工作正文、人读说明、完整 Markdown、执行摘要。新流程优先工作正文，旧客户端保留原有完整读取。摘要缺失显式报告并补读。追溯原因、冲突、用户询问和维护说明时按需深入。
- 普通写回、评论、状态变更和批改保护末尾说明。隐藏内容变化也影响整票指纹。异常边界不能导致静默删文。保留授权、冲突处理、独立读回和中断恢复。
- 增加只读 issue_context，优先获取直接关系与已有记录，标出缺口和截断。按需补读，不递归倾倒全文，不调用模型生成摘要。
- 复用场景模板和共享片段。核心规则常驻，特定规范只在相关场景出现，异常细节有可靠入口才按需外移。不同宿主保留必要兜底。不增加二次路由或 workflow_get。按展开结果比较成本，语义完整优先，无硬性字数限额。

## 交付顺序与验收（Q43）

1. 并行起点为现状与成本盘点、全局沟通规则、双层记录契约。盘点后重写 ponytail，记录契约确定后实现分层读写，再接入项目上下文查询。
2. 汇合后接入相关模板、优化成本，最后跨宿主验收。以子票 Blocked by 为准。首次实际实施时按仓库分别记录基线，不能从规划时状态推断。
3. 用同一组场景对照前后表现。首次建架构能支持后续、迁移期保留旧入口、简单修复不引入无关设计、缺少方向能询问。抽查确认说明是否能看出改变和代价。
4. 验证长附录不进入日常扫描，普通写回不丢记录，历史票仍可用，信息不足可追溯。比较模板固定长度与典型任务总开销，不能靠搬运必读内容宣称降本。未验证项单列。

## 实施基线

2026-12-30 · MattSkillsPanel（E:/ai/MattSkillsPanel）· 首票 [#01 盘点模板、共享规则与固定上下文成本](issues/01-baseline.md)。首次写入前 `git rev-parse HEAD` 为 `1bea5fcc79bb74d8317ccdc3e7d29c7fc4525282`。规格和子票均未跟踪，以下为 `git -c core.quotePath=false status --short -uall` 记录，已暂存 0、未暂存修改 4、未跟踪 12。workflow-agents 仅供只读对照，其实施基线待 #03 单独记录。

```text
 M .scratch/project-todo-list/issues/01-敲定待办清单数据模型-markdown-存储格式与双端并发策略.md
 M .scratch/project-todo-list/issues/02-确定待办清单-mcp-工具契约-权限边界与多宿主说明同步.md
 M .scratch/project-todo-list/map.md
 M GLOSSARY.md
?? .scratch/project-aware-implementation/issues/01-baseline.md
?? .scratch/project-aware-implementation/issues/02-ponytail.md
?? .scratch/project-aware-implementation/issues/03-communication.md
?? .scratch/project-aware-implementation/issues/04-record-contract.md
?? .scratch/project-aware-implementation/issues/05-views.md
?? .scratch/project-aware-implementation/issues/06-context.md
?? .scratch/project-aware-implementation/issues/07-integration.md
?? .scratch/project-aware-implementation/issues/08-cost.md
?? .scratch/project-aware-implementation/issues/09-acceptance.md
?? .scratch/project-aware-implementation/spec.md
?? docs/adr/0020-project-todo-markdown-storage.md
?? docs/adr/0021-project-todo-mcp-boundary.md
```

2026-12-30 · workflow-agents（E:/ai/workflow-agents）· 首票 [#03 完善全局实施方案与通俗确认规范](issues/03-communication.md)。首次实施前 `git rev-parse HEAD` 为 `d8152b631ffa2b598e7010e5514dee6919a36b55`。`git status --short -uall` 无输出，已暂存 0、未暂存 0、未跟踪 0。

## 方案与决策说明（供人阅读）

以工具注册为例，第一张票要给 PCB、原理图和系统工具搭好共同入口。眼下只有 PCB 调用，写死 PCB 最省几行，却会让后两张票重新拆入口。合理范围是先约定三个模块怎样接入，只完成本票的试点。若总代码入口因此改变，负责人应在批准前知道以后在哪里添加工具、为什么暂留旧入口、何时可以删。

同样，几个月后回看这张票，需要知道当初为什么保留旧入口。日常接手只需立即看到“旧入口必须等剩余模块迁完再删”。两部分分开可同时满足这两种需要。此处是设计示例，尚无实际实施结果。
