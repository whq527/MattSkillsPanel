# 05: 一级「Git」视图骨架、仓库状态条与未提交变更清单

Type: task
Status: done
Label: enhancement
Blocked by: —
Updated: 2026-12-26 10:36:34

**What to build:**

在面板主区域「任务」「文档」右侧新增第三个一级只读视图——**「Git」视图**，交付完整的端到端只读骨架：从纯 Node 零第三方依赖的 Git 只读执行器与安全护栏，到 HTTP 与 MCP Apps 双端对称状态接口，再到宽屏原型 D（混搭 A+B）顶部单行硬边印章状态栏、未提交变更分组清单与 6 类仓库环境态显式呈现。

停留在「任务」或「文档」视图时不提前执行 `git`、不常驻轮询也不挂脏文件角标；仅首次切入「Git」视图、在「Git」视图点「刷新」、或他页点「刷新」标为过期后再切回「Git」时按需采集。同项目内切换一级标签保留「Git」视图状态；切换顶栏当前项目立即整体复位并作废所有在途请求。

**验收标准：**

- [x] 顶栏一级标签栏在「任务」「文档」右侧新增「Git」，在宽屏与 `360px` 窄宽度下均保持单行整齐无溢出。
- [x] 新增独立的无 DOM 纯状态模块管理「Git」视图状态：停留在「任务 / 文档」时不触发 `git` 请求；同项目内切页保留观测工作树、二级标签、过滤词、选中项、元信息面板展开态、自动折行开关、分隔条比例与滚动位置；切换顶栏当前项目整体复位并递增请求代数（HTTP 辅以 `AbortController`）作废在途请求；他页点「刷新」仅标 `stale`，本页点「刷新」立即刷新当前观测工作树。
- [x] 纯 Node 零第三方依赖 Git 只读执行器遵守 ADR 0014：统一经 `spawn('git', args, { shell: false, windowsHide: true })` 执行，注入 `GIT_TERMINAL_PROMPT=0`、`GIT_OPTIONAL_LOCKS=0`、`GIT_PAGER=cat`、`GIT_ASKPASS=`、`SSH_ASKPASS=` 与固定参数前缀（`--no-optional-locks -c core.quotepath=false -c i18n.logOutputEncoding=utf-8 -c color.ui=never`），保留用户/系统 gitconfig（不代改配置），路径一律置于 `--` 之后且拒绝空串、NUL、绝对路径与 `..`，输出按 UTF-8 解码、`\r\n` 归一 `\n`、展示路径统一 `/` 分隔。
- [x] 常规查询 `10s` 超时即杀进程，列表类原始输出硬上限 `4 MiB`；Git 只读查询不进入主服务串行主队列，采用每面板视图实例独立只读并发限流（上限 `2`），请求前校验已确认 `root`、返回前二次复核 `root` 未变化（已变更返回 `409`），确保慢 `git` 不阻塞「任务 / 文档」与切项目。
- [x] 宿主抽象层新增 `getGitStatus({ worktreeId? })`，HTTP 侧暴露 `POST /api/git/status`（强校验同源与 `x-panel-instance`、复用实例失效自动恢复链），MCP Apps 侧暴露 `panel_git_status`（`visibility: ["app"]` 对模型隐藏、必传 `instanceId`）；并预留共享的观测工作树解析接缝供后续关联工作树与明细接口复用。
- [x] 正确识别并显式呈现 6 类可预期 `repoState`（`200` 响应）：`ready`、`unborn`（0 提交空仓，展示初始分支 +「尚无提交」且允许展示已暂存与未跟踪改动）、`not-a-repo`、`git-unavailable`、`git-error`（含 `dubious ownership`）与 `subdir-missing`。
- [x] 仓库子目录工作区通过 `rev-parse --show-toplevel --show-prefix --git-dir --is-shallow-repository` 与 `realpath` 确定 `scopePrefix`，全部 `git` 命令以工作树根为 `cwd` 并附加 `-- <scopePrefix>`，出口剥离 `scopePrefix`，跨子目录重命名丢弃越界 `oldPath` 归一为 `A`/`D`，状态条明示「仅限子目录：<相对路径>」，绝不泄露兄弟或上级目录。
- [x] 顶部硬边印章单条状态栏呈现：单工作树左首钮为无箭头分支按钮（点击复制分支名，detached 复制 7 位短 hash）、基于 `rev-parse --git-dir` 哨兵文件的进行中操作徽标（`MERGE` / `REBASE` / `CHERRY-PICK` / `REVERT` / `BISECT`，零额外子进程）、非 0 上游偏差 `↑n ↓m`（悬浮看上游分支名）、变更摘要（有冲突前置醒目 `冲突 N`，干净示「工作区干净」），右端宽屏（`>800px`）展示硬边印章 `未提交 [N]` / `历史` 二级页签。
- [x] 宽屏「未提交」清单按「合并冲突 → 已暂存 → 未暂存 → 未跟踪」固定分组展示并自动隐藏空分组（超 `2000` 条按此优先级截断并标 `entriesTruncated: true`）；每条展示单字符状态码徽标（`U`/`M`/`A`/`D`/`R`/`C`/`?` 及中文悬浮说明）、清晰文件名与弱化相对路径（重命名/复制示 `← 原路径` 且悬浮示 `old → new`），不计算每文件 `+/-` 行数统计；同时存在暂存与未暂存改动的 `MM` 文件同时出现在两组；脏工作区提供本地多词路径过滤框（匹配时隐藏空分组），干净工作区隐藏过滤框并展示干净空态。
- [x] 补充真实临时 Git 仓库双端集成测试（涵盖常规脏仓、冲突、`MM`、重命名、`unborn`、`not-a-repo`、子目录隔离、`2000` 条截断、独立并发不阻塞、切项目 `409`、MCP Apps `visibility: ["app"]`，以及边界注入 `git` 缺失/超时/`dubious ownership`）与纯状态机/过滤单元测试。

## Comments

### Antigravity — 2026-12-26T02:36:34.486Z

已合入集成分支 `implement-spec/git-status-view`（提交 `914e76b`）。新增 `git-readonly.mjs`、`git-view-state.mjs` 及双端集成与纯状态测试，`npm run test:panel` 全部通过（624 passed / 0 failed / 2 pre-existing skipped）。

