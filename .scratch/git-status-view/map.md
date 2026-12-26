# 面板新增「Git」一级只读视图

Status: open
Updated: 2026-12-26 09:57:40

## Destination

在面板主区域「任务」「文档」右侧新增第三个一级视图 **「Git」**，锁定一份可直接交棒 `/to-spec` 的完整决策蓝图（并按需同步 `GLOSSARY.md` 与 ADR）：以严格只读方式呈现当前项目的 Git 状态摘要、未提交内容与 diff、当前 `HEAD` 历史提交与提交详情，以及 AI 会话新建 Git Worktree 时的发现与展示口径，四端面板宿主（独立浏览器、VS Code Copilot Canvas、Antigravity 侧栏/全页、Codex 桌面端）单源码一致交付。

走完这张图 = 所有影响 Worktree 展示、交互与 diff 细节、只读安全护栏、双端传输契约与宽窄栏视觉的决定都已拍板，可直接交由 `/to-spec` → `/to-tickets` 推进；**不是**在本图内直接改产品代码或构建产物。

## Notes

- **单源码四端约束**：`.github/extensions/matt-local-panel/` 是唯一源码真源，并行服务独立浏览器、VS Code Copilot Canvas、Antigravity 插件（`aux_pane` 侧栏 + `global` 全页）与 Codex 桌面端（`thread` 侧栏 + `global` 全页）。宽屏左右分栏、≤800px 窄栏自动切换列表/详情两段式，运行时保持纯 Node 零第三方依赖。见 `docs/adr/0006-antigravity-mcp-app-dual-host.md`、`docs/adr/0013-codex-panel-entrypoints.md`。
- **既有主视图与懒加载先例**：一级标签 `#primary-tabs` 现含「任务」「文档」，纯状态模块见 `docs-view-state.mjs`，切换与过期标记见 `client.js`（`setPrimaryView`、`docsState` 切页保态、切项目复位、他页点「刷新」置 `stale`）；安全路径边界参考 `workspace.mjs` 与 `.scratch/project-docs-view/spec.md`。
- **环境实时事实原则**：按 `docs/adr/0007-environment-facts-vs-content-facts.md`，Git 状态与历史属本机环境实时事实，按需读取、不落盘缓存，缺失或异常态显式表达，不以沉默冒充否定。
- **建图前两轮盘问已锁定口径**：
  1. **终点**：只做决策与路线收口，不改产品代码；走完后交棒 `/to-spec`。
  2. **严格只读**：只观测状态、未提交变更/diff、历史提交/diff 与轻量复制动作（路径、hash、提交标题等），不做 stage/unstage、commit、discard、checkout、pull/push 等任何 Git 写操作。
  3. **标签名与多宿主**：一级标签名固定为「Git」，位于「任务」「文档」右侧；四端单源码统一交付。
  4. **内部信息架构**：顶部紧凑仓库状态条 + 左侧「未提交」（已暂存 / 未暂存 / 未跟踪分组）与「历史」（当前 `HEAD` 分页 + 轻量过滤，不做分支切换器或拓扑连线图）二级分段切换；宽屏左右分栏，≤800px 窄栏两段式。
  5. **Diff 与安全底线**：统一采用单栏 Unified Diff（不做左右双栏并排 diff）；同一文件同时有已暂存与未暂存改动（`MM`）时分别归组、各自查看对应 diff；强制单文件/单次 diff 体积与行数上限及二进制保护；调用 `git` 禁用仓库自定义 `ext-diff`/`textconv` 与可选锁（`--no-ext-diff`、`--no-textconv`、`--no-optional-locks`、`GIT_TERMINAL_PROMPT=0`）。
  6. **仓库边界**：原生支持 Git Worktree；若选中工作区位于更大 Git 仓库的子目录，严格按当前目录做 pathspec 限定并明示，不越界暴露上级或兄弟目录内容。
  7. **懒加载节奏**：停留在「任务」/「文档」时不提前跑 `git`、不挂实时脏文件角标；仅切入「Git」或于该视图点「刷新」时按需拉取，他页点「刷新」仅标为过期、下次切回自动刷新。
  8. **提示词范围**：首版仅提供轻量只读复制动作，暂不扩展可编辑的 Git 专用提示词模板组。
  9. **核心关注点（单独立票决策）**：AI 会话（如 Codex、Antigravity、`/swarm` 或手工 `git worktree add`）在当前仓库新建关联 Worktree 时，面板如何发现、展示、切换观测与处理清理回收。
- **会话规矩**：本图每会话最多解一张决策票（`research` 票除外）；开工前先认领（`assignee`），答案写入 `## Answer` 并置为 `resolved`，再回填本图 `## Decisions so far`。涉及术语定型或不可逆架构权衡时同步 `GLOSSARY.md` 与 ADR（遵循 `grilling` 与 `domain-modeling` 技能）。

## Decisions so far

<!-- 索引：每关闭一张决策票追加一行要点与链接，细节留在各票内 -->
- [01: 定夺 AI 会话新建 Worktree 的发现、展示与切换口径](issues/01-定夺-ai-会话新建-worktree-的发现-展示与切换口径.md)：仅在 ≥2 个非 `bare` 工作树时露出切换器（`prunable` 禁用标失效、`locked` 可只读观测）；切换仅改 Git 视图的观测工作树且只提供「复制路径」，不动顶栏项目与顺序文件；不预探测其他工作树脏状态；同项目切页保态、切项目复位、失效自动回退并顶部非阻塞提示；严格按现查 porcelain 白名单 + 同相对子目录 pathspec 授权；已同步 `GLOSSARY.md`（Git 视图 / 关联工作树 / 观测工作树），宽窄栏视觉与紧凑模式精简（优先列未提交文件清单）交棒 `#02` 与 `#04` 原型，ADR 归 `#03` 合并评估。
- [02: 定夺未提交变更、历史提交与 Diff 预览的交互与快捷动作口径](issues/02-定夺未提交变更-历史提交与-diff-预览的交互与快捷动作口径.md)：修订窄栏策略为「`≤800px` 仅展示精简状态条 + 未提交文件清单与文件级快捷动作，隐藏『历史』且不做 Diff 预览」；宽屏「未提交」按冲突/已暂存/未暂存/未跟踪分组（空组隐藏、无列表 `+/-`、本地路径过滤、`MM` 头部标范围并可互切）；宽屏「历史」改 Fork 式上下分栏（顶部 50 条分页+服务端 `git log` 过滤列表，底部单行摘要条+可展开元信息小面板+左扁平变更文件含 `+/-`+右单栏 Unified Diff，默认自动加载首文件）；Diff 双行号+`+`/`-` 前缀+默认横滚带折行开关，未跟踪文本用带行号纯文本只读预览、超大 Diff 保留前部并显式截断提示；快捷动作覆盖复制相对路径/分支/短与完整 hash/提交摘要，未提交非删除文件在浏览器/VS Code 启用「打开原文件」（Agent 宿主不支持或不合适时禁用）；切页保态、切项目复位、他页刷新置 `stale`、本页刷新保选或平滑回退；不增术语与 ADR，交棒 `#03` 与 `#04`。
- [03: 定夺 Git 只读采集协议、安全护栏与边缘仓库语义](issues/03-定夺-git-只读采集协议-安全护栏与边缘仓库语义.md)：纯 Node `spawn('git', { shell: false })` 只读护栏（禁交互/可选锁/外挂 diff 与 fsmonitor、受控 `-M` `renameLimit=1000`、保留用户 gitconfig、10s/15s 超时、列表 `4 MiB`/diff `512 KiB` 流式熔断、不阻塞主队列的每实例独立并发 2 + 前后端双层作废）；双端对称 5 接口（`getGitStatus` / `getGitDiff` / `listGitCommits` / `getGitCommitDetail` / `getGitCommitFileDiff`）+ 不透明 `worktreeId`（`wt_<16hex>`）现查白名单与 `worktreeFallback` / `409 WORKTREE_UNAVAILABLE` 回退；`listGitCommits` 流式 Node 侧 OR 过滤（5000 条扫描上限显式标截断）；`canOpenGitFile` 仅在 HTTP/VS Code 启用、MCP Apps 禁用；6 态 `repoState`（`ready`/`unborn`/`not-a-repo`/`git-unavailable`/`git-error`/`subdir-missing`）、`--git-dir` 哨兵判进行中状态、冲突文件以工作区文本高亮冲突标记、子模块不递归展开、子目录 `scopePrefix` 强制 pathspec 与出口剥离防泄露；未跟踪/冲突文本流式 `handle.read`（8 KiB NUL 判二进制），保护阈值锁定单文件 `256 KiB`/`2000` 行、未提交 `2000` 条（冲突/已改优先）、单提交 `500` 文件；新增 [ADR 0014](../../docs/adr/0014-git-readonly-execution-and-worktree-boundary.md)，`GLOSSARY.md` 不增词条。
- [04: 宽窄栏「Git」视图与 Diff / Worktree 交互可丢弃原型](issues/04-宽窄栏-git-视图与-diff-worktree-交互可丢弃原型.md)：定版 **D · 混搭 A+B**（快照在一次性分支 `prototype/git-status-view` @ `402072c`，未合入 `main`）：顶部 A 式单条硬边印章栏位，左首钮直接作为 Worktree 切换（≥2 非 `bare` 时左对齐下拉弹层含「复制分支」；单工作树同位退化为「复制分支」），最右端为硬边印章 `未提交 [N]` / `历史` 页签（窄栏隐藏）；下半 B 式高密度账本（粘性分组头、单行 `目录/文件名`），宽屏带三处可拖拽分隔条（未提交 `320px`、历史 `38%` / `260px`，支持方向键微调与双击复位）；窄栏 `≤800px` 选中行 `复制路径` / `打开` 同行不换行固定靠最右、`360px` 顶栏 `#primary-tabs` 无溢出；A/B/C 仅作对照不算数，照做标准与复核人已写入 `## Answer`。

## Not yet specified

- 首版落地后，是否需要与「任务」视图做轻关联（例如按提交信息里的票号跳转）或补齐独立的 Git 提示词模板组，待核心视图定稿后再独立评估，当前不预切票。
- 四端宿主在实现阶段的实机点验清单（特别是 Antigravity `aux_pane`、Codex `thread` 窄栏及大 diff 在 MCP Apps 通道下的实测表现），待决策票全部收口后随 `/to-spec` 固化进规格验收标准。

## Out of scope

- 在本图内编写产品代码、修改构建脚本或产出正式规格文件（交后续 `/to-spec` → `/to-tickets`）。
- 任何 Git 写操作（`stage`/`unstage`、`commit`、`discard`、`stash`、`checkout`/`switch`、`pull`/`push`/`fetch`、`worktree add/remove`）。
- 左右双栏并排（side-by-side）diff、分支切换器、全仓库 `--all` 提交历史与图形化分支拓扑连线图。
- 后台定时轮询、常驻文件监听（`fs.watch`）或在「任务 / 文档」标签页常驻实时脏计数角标。
- 首版扩展可编辑提示词模板体系以容纳 Git 专用模板。
- 越出已选工作区浏览无关仓库或上级父仓库兄弟目录（同仓库关联 Worktree 的展示与授权边界由决策票专门定夺）。

## 交棒记录

- 2026-12-26：已通过 `/to-spec` 固化为规格 [面板新增「Git」一级只读视图](spec.md)。