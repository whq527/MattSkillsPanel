<!-- DSH-TITLE: VS Code Matt 本地任务面板首版 -->
<!-- DSH-STATUS: ready-for-agent -->
Label: enhancement, ready-for-agent

## Problem Statement

用户需要在 VS Code 中查看 Matt 本地 Markdown 跟踪器里的规格、探索地图及任务票，并在处理对象时通过提示词进入 Copilot SDK 会话。当前缺少统一的本地面板和结构化工具，用户难以从规格导航到所属任务，也无法仅凭面板确认 Agent 修改是否真实写入 Markdown 并及时刷新。会话草稿不可安全操作时，还必须避免覆盖用户文字、投递到错误会话或误报操作成功。

## Solution

提供 VS Code Canvas 本地任务面板，部署在当前项目的 `.github/extensions/` 并纳入 Git 管理，限定当前本地根工作区。面板识别 Matt 约定目录中的规格、探索地图及其目录内票据，展示卡片、预览 Markdown、从父级查看子票，并随工具写入或人工文件变更刷新。配套结构化工具负责校验并实际读写 Markdown，面板和工具共享一致的解析事实。

卡片与独立快捷动作复用参考项目的固定提示词模板及适用条件。目标会话安全识别与预填能力尚未得到验证：在能力经验证前，面板不得预填、创建或切换会话，相关会话动作显示为不可用并说明原因。用户可明确选择独立的“复制提示词”操作，将提示词放入剪贴板后手动粘贴；复制不表示会话已创建或提示词已填入。所有路径均由用户检查并手动发送，不自动发送。

验收以可观察端到端行为为准：从面板浏览规格并进入任务详情，触发会话提示词；用户手动发送并在会话中完成工作后，确认结构化工具确实保存了 Markdown 修改，随后面板反映磁盘内容。提示词不自动触发文件写入；文件变化来自用户发送后的会话工作，不能将其归因于按钮本身。

## User Stories

1. As a VS Code 用户，我想在当前本地根工作区打开任务面板，以便集中查看 Matt 本地 Markdown 跟踪对象。
2. As a VS Code 用户，我想看到规格、探索地图和任务票的类型与标题，以便区分需求、决策问题和实施工作。
3. As a VS Code 用户，我想在卡片上看到类型、标题和明确状态（不显示正文摘要），以便快速判断对象归属与进展。
4. As a VS Code 用户，我想从规格或探索地图查看其所属票据，以便沿父子关系浏览而不是在混合列表中寻找。
5. As a VS Code 用户，我想打开对象的 Markdown 预览，以便阅读完整内容而不把全文塞进卡片或提示词。
6. As a VS Code 用户，我想在预览和下钻后返回上级并保留当前导航位置，以便继续浏览。
7. As a VS Code 用户，我想看到阻塞、认领和生命周期状态各自呈现，以便不把它们误认为同一状态。
8. As a VS Code 用户，我想在进度无法确定时看到“未记录”，以便不把未知进度误认为已完成 0 张。
9. As a VS Code 用户，我想看到父级按归属子票汇总的进度，以便了解明确完成的子任务比例。
10. As a VS Code 用户，我想看到异常或部分识别对象及其路径和原因，以便知道文件存在但不能安全解释。
11. As a VS Code 用户，我想预览部分识别对象，同时让不安全的结构化修改被拒绝，以便检查异常而不破坏文件。
12. As a VS Code 用户，我想在空项目时看到约定目录说明，以便理解没有卡片的原因。
13. As a VS Code 用户，我想区分空项目与读取失败，以便 I/O 错误不会伪装成没有任务。
14. As a Agent，我想通过结构化工具创建规格和任务票，以便按本地约定生成真实 Markdown 文件。
15. As a Agent，我想查询规格、地图和任务票，以便依据与面板相同的解析事实工作。
16. As a Agent，我想修改明确提供的字段、状态、进度、父子关系及阻塞关系，以便维护任务信息而保留未指定内容。
17. As a Agent，我想追加评论，以便记录工作讨论并保留既有正文。
18. As a 用户，我想在写入后收到基于实际文件结果的回执，以便区分已保存、拒绝、部分识别和失败。
19. As a 用户，我想让工具在写入前重新读取并校验当前文件，以便人工编辑或其他会话的改动不会被陈旧内容覆盖。
20. As a 用户，我想在非标准手工 Markdown 无法安全修改时得到明确原因，以便由人工处理而非被静默改写或迁移。
21. As a 用户，我想让卡片提示词动作只携带当前对象的 Markdown 路径及模板要求的最少参数，以便会话按需读取文件且不接收冗长正文。
22. As a 用户，我想看到不适用动作不可用及其原因，以便不会针对缺少必要条件的对象生成误导提示词。
23. As a 用户，我想从独立快捷按钮发起不依赖某张卡片的动作，以便执行诸如新建需求或交接的全局流程。
24. As a 用户，我想在当前目标会话操作能力未验证时看到明确的不支持状态，以便面板不会误投或覆盖草稿。
25. As a 用户，我想通过独立的复制操作取得提示词，以便手动粘贴到自己选择的会话。
26. As a 用户，我想区分已复制、失败和不支持等结果，以便知道下一步需要手动操作什么。
27. As a 用户，我想让面板在任何提示词操作后都不自动发送，以便保留对会话内容及执行时机的控制。
31. As a 用户，我想在工具写入或人工编辑文件后看到列表与预览刷新，以便面板不继续展示过期缓存。
32. As a 用户，我想在文件被移动或删除后看到明确不可用状态，以便面板不把旧缓存显示为最新内容或自动切换到另一对象。
33. As a 用户，我想在会话结束后核对 Markdown 文件与面板显示，以便确认会话中的工作实际持久化且面板展示一致。
34. As a VS Code 用户，我想按生命周期状态筛选全部卡片，以便默认专注于未结束对象，并在需要时查看已结束对象或全部对象。

## Implementation Decisions

- 首版宿主为 VS Code Canvas，优先部署在当前项目的 `.github/extensions/<name>/` 并纳入 Git 管理，验证稳定后再迁到用户级扩展目录；范围仅限当前本地根工作区，不支持多根或远程工作区，不开发独立扩展或市场分发。VS Code 1.146.0 是首轮验证基线，不是已经验收的支持版本或最低版本。
- 用户确认的工作区识别规则：画布打开时，如果 SDK 提供的会话工作目录下有可安全读取的 `.scratch`，就以该目录为工作区自动加载；未提供工作目录、目录不存在或不可读取时说明原因，并允许手动提供当前项目目录。此规则不证明 VS Code 当前项目身份，也不能验证多根或远程状态。
- 本地 Markdown 是唯一后端。兼容约定目录中的 `spec.md`、`map.md` 及其 `issues/` 子目录票据；其他 Markdown 可供链接或预览，但不作为任务卡片。
- 目录、文件名、显式字段及已知元数据用于识别对象。`spec.md` 与 `map.md` 在同一目录共存是正常布局，不是冲突。票据归属由其 `Type` 决定：`task` 属于同目录 `spec.md`，`research` / `prototype` / `grilling` 属于同目录 `map.md`。同一 `issues/` 目录共用票号空间，编号重复仍按异常报告。无法确定归属的票据（缺少或无法识别 `Type`，或目标父文件缺失、不可读）归入该目录唯一的合成「未知父级」节点，仅用于折叠分组且无对应文件。票号只在目录内有效；未知内容保留。部分识别或格式冲突对象可读、可预览，但身份或目标字段不确定时禁止相关结构化写入。
- 工具写入使用参考项目映射后的标准 Markdown 格式；读取宽容兼容标准格式和可识别的手工文件。非标准手工文件不自动修复或迁移；无法安全处理时交由人工。
- 结构化工具提供创建、查询、修改、状态与进度更新、父子及阻塞关系维护、追加评论，并执行参数校验、当前文件核对和真实磁盘读写。未指定字段保持不变；失败回执不得声称已保存。
- 面板与工具使用同一解析规则。工具写入及人工修改后刷新卡片和预览；文件变化时保持当前导航并提示预览内容已变化。移动或删除的对象明确失效，不用旧缓存冒充最新状态。
- 卡片分开展示生命周期状态、认领、阻塞和进度。完成态按票种确定：实施票（`Type: task`）为 `done`，决策票（`research` / `prototype` / `grilling`）为 `resolved`，其他状态不计入完成。任务票不显示进度；父级按其目录中可确认归属的子票计算完成占比，以带缺口的圆环加 `分子/分母` 分数呈现，占比四舍五入只用于圆环缺口。归属可确认但 `Status` 异常的子票计入分母、不计入分子；无法读取正文的票据归属无法确认，落入「未知父级」。没有子票显示空环加 `0/0`；父级子票集合无法确定时显示「未记录」且不画圆环。不从描述推测进度。`Blocked by` 展示文件声明的依赖票号，无声明时省略；任一依赖不在其票种完成态或票号在同目录中不存在时另行显示「被阻塞」，重复或自引用依赖不推导阻塞。认领为空时省略，不显示占位标签。
- 卡片提示词复用参考项目的动作模板与适用条件。候选动作不等于首版全部提供；卡片动作最多附当前 Markdown 路径，全局动作保持模板原样，模板明确要求时才提供其他参数。条件不足时禁用或标记不支持并说明原因。
- 当前 SDK 会话目标识别与安全预填路径尚未验证。能力验证通过并经后续明确决策前，面板不得读取或修改会话草稿，不得创建或切换会话；相关会话动作显示不可用并解释能力限制。
- 提示词可经用户明确触发的独立复制操作写入剪贴板，供用户自行选择并粘贴；不得把复制当作会话创建、会话选择或预填成功。复制结果单独报告。
- 提示词按钮只准备待发送输入或复制内容；发送由用户在会话中手动执行。会话中的 Agent 操作与提示词按钮行为分离，文件修改必须由后续会话工作通过结构化工具完成。
- 主要交互为父级列表和 Markdown 预览并排；窄画布可切换预览并提供返回入口。独立快捷按钮位于首页顶部，卡片动作位于对应卡片。父级分组可收起或展开其子票，默认展开；折叠状态在刷新后保留、切换目录时清空；折叠不因打开子票预览而自动展开，含合成的「未知父级」同样可折叠。
- 卡片筛选作用于规格、探索地图、子票及归属未确定票据，提供「未完成」「已结束」「全部」三档，默认「未完成」。规格和探索地图的 `closed`、实施票的 `done`、决策票的 `resolved` 及任意类型的 `wontfix` 属于筛选中的已结束状态；其他状态以及缺失或无法识别的状态保留在未完成视图。`wontfix` 仅归入已结束筛选，不计为完成进度。
- 筛选逐卡片匹配；若父级卡片不匹配但子票匹配，隐藏父级卡片本身并保留带父级标题的分组上下文。筛选无匹配项时显示专属空状态，并提供切换到「全部」的入口。列表计数同时展示当前可见数和总数；父级子票总数及完成进度始终按全部子票计算，不随筛选变化。
- 当前筛选在刷新时保留；重新打开面板或切换工作区时重置为默认「未完成」。

## Testing Decisions

- 好的测试通过用户可观察行为验证契约，不断言内部组件结构或具体实现细节。主要验收 seam 是本地 Markdown 面板工作流：加载项目、浏览规格、下钻到票据并预览；通过结构化工具改变对象；完成一次提示词会话操作并在会话结束后核对磁盘文件和刷新后的面板内容。
- 该端到端流程必须确认写入由会话中的工具操作真实完成，而非由提示词按钮或“会话结束”本身自动产生；比较磁盘上的 Markdown 与面板呈现的同一对象事实。
- 在同一高层工作流中覆盖有效目录识别、异常对象仍可预览但不安全写入被拒、无进度与父级汇总、工具写入及人工文件变更后的刷新，以及移动/删除后不显示陈旧对象。
- 提示词结果覆盖会话交互能力未验证时不操作会话并显示不可用、用户明确触发后复制成功/失败，以及任何路径均不自动发送。结果断言需区分已复制、失败和不支持；不得声称会话已创建或已预填。
- 参考项目已有相近先例：本地 Markdown 快照读写冒烟、客户端与面板渲染冒烟，以及工具/客户端冒烟测试。它们提供测试风格和领域先例，不构成直接复用其内部实现的要求。
- Canvas 宿主、目标会话识别及项目关联新会话能力仍需在选定验证环境中实证；源码线索或请求已发出不能代替用户可观察验收。
- 卡片筛选验收覆盖三档视图、各类型已结束状态、`wontfix` 与完成进度的区分、未知状态保留、父子卡片匹配不同时的分组上下文、筛选空状态、可见数与总数，以及刷新/重开/切换工作区时的选择记忆规则；筛选不得改变父级汇总。

## Out of Scope

- GitHub 或 GitLab tracker 后端、技能安装/同步/维护/分发，以及技能页、版本控制页或环境检查页。
- 自动发送提示词、自动执行工作、未经用户点击自动创建会话，或自动触碰错误/旧会话。
- 任何未经安全能力验证及后续明确决策的会话草稿读取/写入、会话创建或会话切换；当前会话已有文字时追加、覆盖、清空或以其他方式改写草稿。
- 卡片内编辑、拖拽改状态、删除、批量导入、迁移或自动修复非标准文件。
- 支持 VS Code 原生 Copilot Chat 或其他聊天宿主；独立 VS Code 扩展和市场发布。
- 将参考项目的全部后端、缓存、治理或插件体系整体移植。
- 本规格不授予产品实施、构建、测试、打包、提交或发布授权；实施计划及验证安排须另行确认。

## Further Notes

- 术语按根目录 GLOSSARY：规格、探索地图、任务票、卡片提示词按钮、独立快捷按钮、当前会话、结构化读写工具、本地 Markdown 对象、部分识别和格式冲突。
- 卡片筛选使用「未完成 / 已结束 / 全部」视图；筛选终态与父级完成进度的完成态是不同概念。
- 参考项目的动作目录和 Markdown 映射仅作为兼容与模板依据，不推定其全部实现可直接移植。
- 产品验收仍待用户完成。`ready-for-agent` 表示规格整理为可交接状态，不等于开发计划已批准、接口能力已验证或需求已验收。

## Comments

### Copilot — 2026-11-24T07:45:55.355Z

> *This was generated by AI during triage.*

## Agent Brief

**Category:** enhancement
**Summary:** Add lifecycle-state filtering for all tracker cards

**Current behavior:**
The panel renders all recognized parent cards, child tickets and unowned ticket cards. It has no status-based visibility filter. Existing type-specific completion semantics support progress and action gating, but do not control card visibility.

**Desired behavior:**
Provide three filter modes: `未完成`, `已结束`, and `全部`; default to `未完成`. Apply the filter to specs, maps, child tickets and unowned tickets. Treat `closed` specs/maps, `done` task tickets, `resolved` decision tickets (`research`, `prototype`, `grilling`), and `wontfix` cards as ended. Keep all other statuses and missing or unrecognized statuses in `未完成`. `wontfix` is ended for filtering but does not count as completed progress.

Filter each card individually. If a parent card does not match but a child does, hide the parent card while retaining a group heading with the parent title; the same rule applies in every filter mode. When nothing matches, show a filter-specific empty state with a control to switch to `全部`, not the empty-project message. Show visible and total counts. Parent child counts and completion progress continue to use all children, independent of the selected filter.

Preserve the selected mode during refresh. Reset to `未完成` when the panel is reopened or the workspace changes.

**Key interfaces:**
- The card-list projection/rendering should use parsed object kind/type and status across parent, ticket and unowned collections.
- Keep filter end-state classification separate from completion-progress classification; in particular, `wontfix` must not become completed progress.

**Acceptance criteria:**
- [ ] A newly opened panel defaults to `未完成`; the user can choose `已结束` or `全部`.
- [ ] `closed`, `done`, `resolved` and `wontfix` cards appear in the ended view according to the type rules above; other and unknown statuses remain in the unfinished view.
- [ ] Parent/child groups retain their heading when a matching child is visible, without showing a nonmatching parent card.
- [ ] No matches produce a filter-specific empty state that can switch to `全部`.
- [ ] Visible/total counts are reported, while parent counts and progress remain based on all children.
- [ ] Refresh retains the selection; reopening the panel or switching workspaces resets it to `未完成`.

**Out of scope:**
- Editing card status or Markdown content through the filter.
- Changing completion-progress semantics or unrelated tabs and card actions.

