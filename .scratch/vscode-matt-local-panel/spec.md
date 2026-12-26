Updated: 2026-12-26 17:25:20
<!-- DSH-TITLE: VS Code Matt 本地任务面板首版 -->
<!-- DSH-STATUS: closed -->
Label: enhancement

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
16. As a Agent，我想修改明确提供的字段、状态及阻塞关系，并查询系统派生的进度和父子关系，以便维护任务信息而保留未指定内容。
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
- 刷新按钮始终可用。SDK 会话工作目录是有效本地目录、但其中尚无 `.scratch` 时，保留该目录作为待初始化项目的刷新目标；用户初始化后点击刷新即可重新检查并加载新生成的 `.scratch`。没有可确认的目录时，点击刷新明确提示需要手动选择目录。
- 本地 Markdown 是唯一后端。兼容约定目录中的 `spec.md`、`map.md` 及其 `issues/` 子目录票据；其他 Markdown 可供链接或预览，但不作为任务卡片。
- `spec.md` / `map.md` 缺少一级标题和 `DSH-TITLE` 时，用所属 feature 目录名作为卡片标题，不因此产生识别诊断；票据缺少标题仍按文件名回退并保留提示。
- 目录、文件名、显式字段及已知元数据用于识别对象。`spec.md` 与 `map.md` 在同一目录共存是正常布局，不是冲突。符合当前 `/to-tickets` 普通票据模板、且没有 `Type` 的票据按实施任务识别并归入同目录 `spec.md`；Wayfinder 子票使用 `Type` 区分，`task` 属于同目录 `spec.md`，`research` / `prototype` / `grilling` 属于同目录 `map.md`。缺少 `Type` 且状态为 `claimed` 或 `resolved` 的票据仍视为类型未明，避免把缺失类型的决策票猜成实施任务。`Category: bug|enhancement` 表示票据类别，不代替 `Type`，与 `Label` 分开读取。结构化工具允许规格、实施任务票与探索决策票设置多个 `.scratch/` 相对路径依赖，目标限于规格、探索地图、实施任务票或具体决策票文件；票据原有同目录整数及具体 `issues/<NN>-<slug>.md` 路径读取保持兼容。工具写出路径依赖时使用逐项 Markdown 列表，读取时兼容 `**Blocked by:**` 后的多行反引号路径列表。路径按工作区对象核实，缺失目标视为未满足依赖；规格以 `Status: closed` 满足依赖，其余对象按状态值判定结束态：`done` 或 `resolved` 满足，`wontfix` 不满足。探索地图本身是顶层容器，不接受任何 `Blocked by`；它的子票不受此限制。同一 `issues/` 目录共用票号空间，编号重复仍按异常报告。无法确定归属的票据（显式 `Type` 冲突或不受支持、目标父文件缺失或不可读）归入该目录唯一的合成「未知父级」节点，仅用于折叠分组且无对应文件。未知内容保留。部分识别或格式冲突对象可读、可预览，但身份或目标字段不确定时禁止相关结构化写入。
- 工具写入使用参考项目映射后的标准 Markdown 格式；读取宽容兼容标准格式和可识别的手工文件。非标准手工文件不自动修复或迁移；无法安全处理时交由人工。
- 结构化工具提供创建、查询、字段与状态修改、阻塞关系维护、追加评论，并执行参数校验、当前文件核对和真实磁盘读写。进度由子票状态推导，父子归属由目录和 `Type` 推导；两者只读、不提供写入。未指定字段保持不变；失败回执不得声称已保存。
- 面板与工具使用同一解析规则。工具写入及人工修改后刷新卡片和预览；文件变化时保持当前导航并提示预览内容已变化。移动或删除的对象明确失效，不用旧缓存冒充最新状态。
- 卡片分开展示生命周期状态、认领、阻塞和进度。父级进度分子计入实施票（`Type: task`）的 `done`、决策票（`research` / `prototype` / `grilling`）的 `resolved`，以及任意票种的 `wontfix`；`wontfix` 表示该工作已终止，不表示已交付。分母仍是全部可确认归属的子票。任务票不显示进度；父级按其目录中可确认归属的子票计算进度，以带缺口的圆环加 `分子/分母` 分数呈现，占比四舍五入只用于圆环缺口。归属可确认但状态未达到上述进度终态的子票计入分母、不计入分子；无法读取正文的票据归属无法确认，落入「未知父级」。没有子票显示空环加 `0/0`；父级子票集合无法确定时显示「未记录」且不画圆环。不从描述推测进度。`Blocked by` 展示文件声明的依赖票号或路径，无声明时省略；同目录票号依赖与路径依赖都按状态值判定结束态（`done` 或 `resolved` 满足，规格另以 `closed` 满足），因此 `wontfix` 目标仍会使依赖方显示「被阻塞」。重复或自引用依赖不推导阻塞。认领为空时省略，不显示占位标签。
- 卡片提示词复用参考项目的动作模板与适用条件。候选动作不等于首版全部提供；卡片动作最多附当前 Markdown 路径，全局动作保持模板原样，模板明确要求时才提供其他参数。条件不足或票据状态为 `wontfix` 时禁用动作并说明原因，不为已明确不再处理的票生成提示词。
- 当前 SDK 会话目标识别与安全预填路径尚未验证。能力验证通过并经后续明确决策前，面板不得读取或修改会话草稿，不得创建或切换会话；相关会话动作显示不可用并解释能力限制。
- 提示词可经用户明确触发的独立复制操作写入剪贴板，供用户自行选择并粘贴；不得把复制当作会话创建、会话选择或预填成功。复制结果单独报告。
- 提示词按钮只准备待发送输入或复制内容；发送由用户在会话中手动执行。会话中的 Agent 操作与提示词按钮行为分离，文件修改必须由后续会话工作通过结构化工具完成。
- 主要交互为父级列表和 Markdown 预览并排；窄画布可切换预览并提供返回入口。卡片分三层：上层左侧显示类型、识别状态、生命周期状态和阻塞标签，右侧按顺序显示父级进度、复制 Markdown 绝对路径、在 VS Code 中打开 Markdown 文件；中层显示标题和浅色相对路径；下层显示 Category、Label、认领和阻塞关系等事实标签。右侧工具与卡片共用卡片表面，不另设突兀的边框区域。每个规格/探索地图及其所属子票构成一个分组区域，相邻区域交替使用浅色背景以清晰区分；分组包含父级卡片和子票列表。进度仅适用于父级；合成的「未知父级」只显示进度，不提供文件操作。独立快捷按钮位于首页顶部，提示词动作位于对应卡片下方。父级分组可收起或展开其子票，默认展开；折叠状态在刷新后保留、切换目录时清空；折叠不因打开子票预览而自动展开，含合成的「未知父级」同样可折叠。
- 卡片筛选作用于规格、探索地图、子票及归属未确定票据，提供「未完成」「已结束」「全部」三档，默认「未完成」。规格和探索地图的 `closed`、任意票种的 `done` / `resolved` 及 `wontfix` 属于筛选中的已结束状态；其他状态以及缺失或无法识别的状态保留在未完成视图。结束态按状态值判定，不区分票种。`wontfix` 既是已结束状态，也计入父级进度终态分子，但不代表工作已交付；它仍不满足其他票据的阻塞依赖。
- 筛选逐卡片匹配；若父级卡片不匹配但子票匹配，隐藏父级卡片本身并保留带父级标题的分组上下文。筛选无匹配项时显示专属空状态，并提供切换到「全部」的入口。列表计数同时展示当前可见数和总数；父级子票总数及完成进度始终按全部子票计算，不随筛选变化。
- 当前筛选在刷新时保留；重新打开面板或切换工作区时重置为默认「未完成」。

## Testing Decisions

- 好的测试通过用户可观察行为验证契约，不断言内部组件结构或具体实现细节。主要验收 seam 是本地 Markdown 面板工作流：加载项目、浏览规格、下钻到票据并预览；通过结构化工具改变对象；完成一次提示词会话操作并在会话结束后核对磁盘文件和刷新后的面板内容。
- 该端到端流程必须确认写入由会话中的工具操作真实完成，而非由提示词按钮或“会话结束”本身自动产生；比较磁盘上的 Markdown 与面板呈现的同一对象事实。
- 在同一高层工作流中覆盖有效目录识别、异常对象仍可预览但不安全写入被拒、无进度与父级汇总、工具写入及人工文件变更后的刷新，以及移动/删除后不显示陈旧对象。
- 提示词结果覆盖会话交互能力未验证时不操作会话并显示不可用、用户明确触发后复制成功/失败，以及任何路径均不自动发送。结果断言需区分已复制、失败和不支持；不得声称会话已创建或已预填。
- 参考项目已有相近先例：本地 Markdown 快照读写冒烟、客户端与面板渲染冒烟，以及工具/客户端冒烟测试。它们提供测试风格和领域先例，不构成直接复用其内部实现的要求。
- 本规格范围的 Canvas 工作流已在真实工作区核验，见票 21；当前会话目标识别、草稿读写与新会话创建仍未验证并明确不支持，需另行规格与授权后再测试。
- 卡片筛选验收覆盖三档视图、父级 `closed`、`done` / `resolved` 的各类票据、`wontfix` 的终止状态与未交付含义、未知状态保留、父子卡片匹配不同时的分组上下文、筛选空状态、可见数与总数，以及刷新/重开/切换工作区时的选择记忆规则；筛选不得改变父级汇总。

## Out of Scope

- GitHub 或 GitLab tracker 后端、技能安装/同步/维护/分发，以及技能页、版本控制页或环境检查页。
- 自动发送提示词、自动执行工作、未经用户点击自动创建会话，或自动触碰错误/旧会话。
- 任何未经安全能力验证及后续明确决策的会话草稿读取/写入、会话创建或会话切换；当前会话已有文字时追加、覆盖、清空或以其他方式改写草稿。
- 卡片内编辑、拖拽改状态、删除、批量导入、迁移或自动修复非标准文件。
- 结构化工具不提供进度写入或父子关系写入；进度及归属由系统规则派生，只能查询。
- 支持 VS Code 原生 Copilot Chat 或其他聊天宿主；独立 VS Code 扩展和市场发布。
- 将参考项目的全部后端、缓存、治理或插件体系整体移植。
- 本规格不授予产品实施、构建、测试、打包、提交或发布授权；实施计划及验证安排须另行确认。

## Further Notes

- 术语按根目录 GLOSSARY：规格、探索地图、任务票、卡片提示词按钮、独立快捷按钮、当前会话、结构化读写工具、本地 Markdown 对象、部分识别和格式冲突。
- 卡片筛选使用「未完成 / 已结束 / 全部」视图；筛选终态、进度终态和交付完成是不同概念。`wontfix` 同时属于已结束和进度终态，但不表示交付完成；父级 `closed` 只影响筛选，不计入子票进度。
- 参考项目的动作目录和 Markdown 映射仅作为兼容与模板依据，不推定其全部实现可直接移植。
- 用户于 2026-11-26 确认缩减用户故事 16：进度与父子关系只由系统派生并可查询，不提供结构化写入；该边界与票 18 一致。
- 本规格范围的 Canvas 工作流已在真实工作区核验，见票 21；当前会话目标识别、草稿读写与新会话创建仍未验证并明确不支持，需另行规格与授权后再测试。

## Comments

### Copilot — 2026-11-24T07:45:55.355Z

> *This was generated by AI during triage.*

## Agent Brief

**Category:** enhancement
**Summary:** Add lifecycle-state filtering for all tracker cards

**Current behavior:**
The panel renders all recognized parent cards, child tickets and unowned ticket cards. It has no status-based visibility filter. Existing type-specific completion semantics support progress and action gating, but do not control card visibility.

**Desired behavior:**
Provide three filter modes: `未完成`, `已结束`, and `全部`; default to `未完成`. Apply the filter to specs, maps, child tickets and unowned tickets. Treat `closed` specs/maps, `done` or `resolved` tickets of any type, and `wontfix` cards as ended; end state is decided by status value, not by ticket type. Keep all other statuses and missing or unrecognized statuses in `未完成`. `wontfix` counts as a terminal outcome in parent progress, but does not represent delivered work or satisfy a blocking dependency.

Filter each card individually. If a parent card does not match but a child does, hide the parent card while retaining a group heading with the parent title; the same rule applies in every filter mode. When nothing matches, show a filter-specific empty state with a control to switch to `全部`, not the empty-project message. Show visible and total counts. Parent child counts and completion progress continue to use all children, independent of the selected filter.

Preserve the selected mode during refresh. Reset to `未完成` when the panel is reopened or the workspace changes.

**Key interfaces:**
- The card-list projection/rendering should use parsed object kind/type and status across parent, ticket and unowned collections.
- Keep filter end-state classification separate from progress and dependency semantics; `wontfix` counts as a parent-progress terminal outcome but does not satisfy a dependency.

**Acceptance criteria:**
- [ ] A newly opened panel defaults to `未完成`; the user can choose `已结束` or `全部`.
- [ ] `closed` specs and maps, `done` / `resolved` tickets of any type and `wontfix` cards appear in the ended view; other and unknown statuses remain in the unfinished view.
- [ ] Parent/child groups retain their heading when a matching child is visible, without showing a nonmatching parent card.
- [ ] No matches produce a filter-specific empty state that can switch to `全部`.
- [ ] Visible/total counts are reported, while parent counts and progress remain based on all children.
- [ ] Refresh retains the selection; reopening the panel or switching workspaces resets it to `未完成`.

**Out of scope:**
- Editing card status or Markdown content through the filter.
- Changing completion-progress semantics or unrelated tabs and card actions.

### Copilot — 2026-11-26T04:54:24.628Z

### 2026-11-26 收尾核验

**核对口径：** 规格正文现有用户故事编号为 1–27、31–34（28–30 未列入正文）；规格没有统一 Given/When/Then，故按每张实施票判据、故事逐条证据及票 21 端到端验收记录核对，未把关闭状态当实现证据。用户本轮确认故事 16 缩减为“进度与父子关系只派生、只读查询，不提供写入”，已写回规格原处，与票 18 的已实施边界一致。没有其他用户故事按“不做/重复”削减；当前会话读写、创建或切换继续明确不支持，属于故事 24/27 的约束而非删减。

**逐票证据：**
- #10：`index.html`、`client.js` 的模板编辑/预览/保存路径；`tests/prompt-templates.test.mjs` 覆盖目录、校验、保存重载、版本重置及副作用边界。
- #16：`markdown.mjs`、`server.mjs`、`client.js`；`tests/markdown-server.test.mjs` 的 Type 归属、合成未知父级、读取错误与安全根测试。
- #17：`client.js`、`refresh-change.mjs`；`tests/refresh-change.test.mjs` 四态判定及 `tests/markdown-server.test.mjs` 内容指纹、刷新、删除/失效和读取失败用例。
- #18：`mcp-server.mjs`、`tools.mjs`、`document.mjs`；`tests/markdown-tools.test.mjs` 覆盖创建、字段补丁、指纹拒绝、字节保真、冲突拒绝和评论追加。进度/父子关系写入已依本轮确认从规格移除，工具保持只读派生。
- #19：`server.mjs`、`client.js`、`markdown.mjs`；`tests/markdown-server.test.mjs` 的类型终态、`wontfix`、未知/空进度、阻塞与预览一致性用例。
- #20：`actions.mjs`、`action-templates.mjs`、`prompts.mjs`；`tests/actions.test.mjs` 覆盖动作阶梯、门禁、路径参数、占位符和复制结果；票 20 验收记录含 Canvas 复制核验。
- #21：票 21 的 2026-11-26 验收记录核对了真实 Canvas 工作区的解析、筛选、刷新及提示词/文件操作，并记录磁盘与面板一致性。
- #22：`mcp-server.mjs`、`tools.mjs`；`tests/markdown-tools.test.mjs` 的 MCP initialize、tools/list、tools/call 与 stdio server 用例。
- #23：`card-filter.mjs`、`client.js`；`tests/card-filter.test.mjs` 六项覆盖终态、父子上下文、空结果、计数、Type/Label 组合和阻塞依赖。Type/Label/被阻塞药丸及直接未完成阻塞票上下文按用户此前明确要求实现。
- #24：`actions.mjs`、`action-templates.mjs`、`prompts.mjs`；`tests/prompt-templates.test.mjs` 覆盖初始快照说明与模板标识保护，`tests/actions.test.mjs` 保留动作正文断言。

**用户故事逐条证据：**
1. 当前根工作区加载：`server.mjs`；`markdown-server.test.mjs` 的安全 `.scratch` 自动加载用例；票 21 Canvas 验收。
2. 识别规格/地图/票据类型：`markdown.mjs`；扫描 Type 归属测试。
3. 卡片显示类型、标题、状态且不放正文摘要：`client.js` 的 `createCard`；票 16/21 Canvas 验收记录。
4. 父级下钻所属票据：`server.mjs` 的 `childIds`；扫描归属测试。
5. 完整 Markdown 预览：`server.mjs` `/api/read`、`client.js` 预览；票 16/21 验收记录。
6. 返回并保留导航：`client.js` 的窄画布返回路径；票 17 的 Canvas 验收记录。
7. 状态、认领、阻塞分开呈现：`client.js` 卡片事实区；`markdown-server.test.mjs` 的阻塞/预览一致性用例。
8. 未知进度不显示为 0：`server.mjs`；父级空集合与未知集合区分测试。
9. 父级按全部子票汇总：`server.mjs`；`done` / `resolved` 进度与 `wontfix` 测试。
10. 异常对象显示路径与原因：`markdown.mjs` findings、`client.js`；缺失/未知/冲突 Type 扫描用例。
11. 异常对象可预览但不安全写入拒绝：`server.mjs`、`tools.mjs`；`markdown-tools.test.mjs` 格式冲突拒绝用例。
12. 空项目显示约定目录说明：`client.js` 的空列表状态分支。
13. 空项目与读取失败区分：`client.js` 错误状态、`server.mjs`；`markdown-server.test.mjs` unreadable `.scratch` 用例。
14. Agent 创建规格和任务票：`tools.mjs`；`markdown-tools.test.mjs` 创建四种对象用例。
15. Agent 查询对象：`tools.mjs` 共用解析结果；`markdown-tools.test.mjs` list 摘要及 get 指纹用例。
16. 用户确认缩减后可修改字段/状态/阻塞并查询派生进度/父子关系：`tools.mjs` 写入字段白名单、`server.mjs` 派生结果；`markdown-tools.test.mjs` 工具 schema 与只读边界用例。
17. 追加评论不重排既有正文：`tools.mjs`；`markdown-tools.test.mjs` 评论追加用例。
18. 回执反映实际保存/拒绝结果：`tools.mjs`；`markdown-tools.test.mjs` 写后回读、拒绝及部分结果用例。
19. 写前重读并校验：`tools.mjs`；`markdown-tools.test.mjs` expectedDigest 匹配/不匹配用例。
20. 非标准文件不静默迁移：`document.mjs`、`markdown.mjs`、`tools.mjs`；格式冲突和字节保真测试。
21. 提示词只带对象路径及必要参数：`actions.mjs`；`tests/actions.test.mjs` 路径和无未展开占位符用例。
22. 不适用动作说明原因：`actions.mjs`、`client.js`；`tests/actions.test.mjs` 完成态/部分识别禁用用例。
23. 独立快捷动作：`actions.mjs`、`client.js`；`tests/actions.test.mjs` shortcut actions 用例。
24. 会话能力未验证时显示不支持且不操作会话：`actions.mjs`、`client.js`；票 20/21 的不支持边界记录。
25. 只有明确点击才复制：`client.js` clipboard click handler；`markdown-server.test.mjs` copy-only 控件用例及票 20 Canvas 记录。
26. 区分复制成功、失败和不支持：`client.js` 结果提示分支、`actions.mjs` unavailable reason；`tests/actions.test.mjs` 结果用例。
27. 不自动发送：`client.js` 仅执行用户触发的剪贴板写入；票 20 的会话边界验收记录。
31. 写入/编辑后刷新：`server.mjs`、`client.js`；`refresh-change.test.mjs` 及票 21 端到端记录。
32. 移动/删除后不展示陈旧内容：`server.mjs`、`client.js`；`markdown-server.test.mjs` deleted object invalidation 用例。
33. 会话后核对磁盘与面板：票 21 的真实 Canvas 端到端验收记录及本次全量测试。
34. 三档生命周期筛选：`card-filter.mjs`、`client.js`；`tests/card-filter.test.mjs` 六项筛选规则用例，另含用户确认的 Type/Label/阻塞筛选。

**交付与检查：** 后端由 `docs/agents/workspace.yaml` 确认为 `markdown`；仓库 `E:\ai\MattSkills` 未配置 remote，因此无 PR/MR，按直接交付规则落在本地长期分支 `master`。检查运行于该分支提交 `e318fb208b4a04c5e420342cf83953c7d2c7e514`：`$tests = Get-ChildItem -LiteralPath '.github\extensions\matt-local-panel\tests' -Filter '*.test.mjs' | ForEach-Object { $_.FullName }; node --test $tests` → 133 tests，132 pass、1 skip、0 fail；唯一跳过为 Windows ACL 行为不由 POSIX mode bits 表示。对 10 个改动 JS/MJS 源与测试逐个运行 `node --check` 全通过，`git diff --check` 通过。检查与该提交代码树一致；提交后只有规格/票据文档改动。

**遗留处置：** 用户已确认故事 16 的范围缩减并写回规格；#16/#17 的过期 `ready-for-agent` 标签已移除，状态为 `done`。`git branch -vv` 仅有 `master`，`git worktree list` 仅有 `E:\ai\MattSkills`，无未提交产品改动、临时工作树或未合并分支独有提交；无 remote，故未推送。已用 `matt-issue_list` 回读 10 张实施票 #10、#16–#24 均为 `done`。本会话未注册 `deck_issue_report`，故在此列明已核对票号。


### Copilot — 2026-11-29T03:40:00.000Z

### 2026-11-29 二次收尾核验（票 25–31）

**为什么再核一次：** 2026-11-26 的上一轮核验只覆盖 #10、#16–#24；之后又落了一批「模板兼容 / 解析收敛 / 归属分诊」的实施票，最终行为与原核验记录不同，原结论不能直接沿用。

**核对口径：** 仍按每张实施票的验收判据、所属用户故事与端到端记录核对，不把关闭状态当实现证据。规格没有新增用户故事，也没有新增/删减能力；本轮改动的都是既有故事（解析事实、异常原因、提示词不适用原因）的内部口径。

**逐票证据：**
- #25（bug）：缺 Type 时按目录固定组合定归属（`spec` 归 `task`，`map` 归决策票），状态推断收口到 `markdown.mjs` 一处；`markdown-server.test.mjs` 的状态矩阵与恢复的模板用例。对应故事 10–11、15。
- #26（enhancement）：扫描与 `tools.mjs` 收敛为两阶段（显式 Type → 目录唯一容器 → 调用方归属），删除靶向重解析与重复映射；新增用例断言扫描与 `/api/read` 在双容器/单容器 × 三种状态下完全一致。对应故事 10、15、18、22。
- #27（bug）：状态字段同时接受 `Status` / `状态`（含加粗与全角冒号），写入侧就地改写同一行；新增两份模板端到端用例。对应故事 2、7、18、20。
- #28（bug）：切换状态胶囊不再清空卡片列表（客户端渲染修正，`card-filter` 相关用例）。对应故事 34。
- #29（research → wontfix）：`isTaskStatus` 在仓内不存在，现象归为 #25 口径的必然表现，按重复项关闭，无独立交付。
- #30（enhancement）：归属未确认的票一律改走 `/triage`（新模板 `tpl.triage`），提示词要求补齐 Type 与 spec/map 归属并带入解析线索；归属已确认的票阶梯不变。对应故事 21–22（动作选择与不适用原因）。
- #31（enhancement）：`matt-issue_patch` 新增 `type`（仅票据、四选一），就地改写并保留原样式，返回 `ownership` 以便确认归属已补齐。对应故事 16、18–19。

**规格一致性检查：** 规格里「结构化工具提供……字段与状态修改」，而归属按「只派生、只读查询」处理。现在 `patch` 能写 `Type`，归属仍只由目录派生、不提供父子归属写入参数——`Type` 是票据自身字段（故事 15 的解析事实），不是归属写入，因此没有与「归属只派生」的边界冲突。此处保留判断依据，供后续复核。

**交付与检查：** 后端仍为本地 `markdown` 跟踪器；无 PR/MR。当前分支 `master`，最新提交 `63ed67f`，`git branch -vv` 显示 `[origin/master: ahead 7]`，`git worktree list` 只有 `D:/git/ai/MattSkills` 一个工作树。全量测试 `node --test "tests/*.test.mjs"` 得到 **253 tests，252 pass、1 skip、0 fail**；唯一跳过仍为 Windows ACL 行为不由 POSIX mode bits 表示。

**开放项：** 同目录 #25–#31 全部为终态（#29 为 `wontfix`），没有遗留的 `ready-for-agent` / `in-progress` 实施票。规格状态保持 `closed`。

**未处理（不阻塞收口，建议另开票）：** 多轮重复跑全量测试时偶发 `server.mjs` 的 `listen` / `archive-root` 类用例失败；单文件复跑与连续多轮多数为全绿，多次尝试未能稳定复现，与本批改动无直接关联。

## 测试偶发失败的处理记录

listen / archive-root 偶发失败｜暂缓｜2026-12-26。维护者确认 Q25–Q26，不另建票。共同出处为[原面板规格第 217 行](spec.md)、[#27 第 85 行](issues/27-兼容-to-spec-的加粗状态字段与-to-tickets-的缺-type-模板.md)。历史记录缺少完整错误堆栈且未能稳定复现，不能认定与 [项目文档 #01 第 25 行](../project-docs-view/issues/01-一级-任务-文档-视图切换与默认约定文档的只读发现和预览.md) 中已由 `1552273` 处理的随机禁用端口问题同因。

重提条件（任一满足）：再次出现相同异常、获得可定位的失败用例名称或完整错误堆栈、出现可稳定复现的并发、端口或文件占用问题。
