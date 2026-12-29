# 14. Git 视图只读安全执行边界与关联工作树白名单模型

日期：2026-12-25

## 状态

已接受

## 背景

面板在一级导航新增「Git」只读视图，四端宿主（独立浏览器、VS Code Copilot Canvas、Antigravity App 与 Codex 桌面端）共用 `.github/extensions/matt-local-panel/` 单源码与纯 Node 零第三方依赖运行时（见 ADR 0006、0013），且须原生支持 AI 会话创建的关联工作树（Linked worktree）与仓库子目录工作区。直接将本地 `git` 命令、工作树路径与未跟踪文件读入面板涉及命令注入、不可信仓库外挂执行、兄弟目录越界暴露、大仓库阻塞主视图以及 MCP Apps 通道载荷过载等不可逆安全与架构风险。

## 决策

1. **纯 Node 只读子进程护栏与保留用户配置**
   - 统一通过 `child_process.spawn('git', args, { shell: false, windowsHide: true })` 执行，绝不走 shell 拼接。
   - 固定注入 `GIT_TERMINAL_PROMPT=0`、`GIT_OPTIONAL_LOCKS=0`、`GIT_PAGER=cat`、`GIT_ASKPASS=`、`SSH_ASKPASS=`，并前置 `--no-optional-locks -c core.quotepath=false -c i18n.logOutputEncoding=utf-8 -c color.ui=never`；diff/show 强制加 `--no-ext-diff --no-textconv -c diff.external= -c core.fsmonitor=false` 与受控重命名检测 `-M` + `-c diff.renameLimit=1000`；所有路径参数置于 `--` 之后。
   - **刻意不禁用用户/系统级 gitconfig**，以保留 Windows 常见的 `core.longpaths` 与 `safe.directory` 配置；遇 `dubious ownership` 等仓库安全拦截直接显式报告 `git-error`，绝不代改配置。

2. **独立只读并发队列与前后端双层作废**
   - Git 只读查询不塞入 `panel-service.mjs` 的 `enqueueOn(instance)` 串行主队列，改用每视图实例独立只读并发限流（2），请求前校验已确认 `root`、返回前二次复核 `root` 未变化；配合常规 `10s` / 过滤 `15s` 超时即杀进程、列表 `4 MiB` 与 diff 采集 `512 KiB` 流式字节熔断，以及前端按作用域递增请求代数（HTTP 辅以 `AbortController`）作废过期响应。

3. **不透明 `worktreeId` 现查白名单与子目录 pathspec 防泄露**
   - 客户端永远不向服务端传工作树本机路径：服务端在 `getGitStatus` 现查 `git worktree list --porcelain` 时，按规范化真实路径为每个非 `bare` 工作树生成确定性不透明短 ID（`wt_<16hex>`）。后续所有 Git 接口仅接受可选 `worktreeId`，每次请求均从当前视图实例已确认 `root` 现查 porcelain 重建白名单并复核 `realpath` 可读性。
   - 失效回退：`getGitStatus({ worktreeId })` 遇失效直接回退采集当前项目工作树并附带 `worktreeFallback`；明细接口返 `409 WORKTREE_UNAVAILABLE` 驱动前端回退刷新。
   - 当顶栏当前项目 `root` 位于仓库子目录（`scopePrefix` 非空）时，所有 `git` 命令均强制附带 `-- <scopePrefix>`，切至关联工作树继续沿用同相对子目录（缺失则返 `repoState: 'subdir-missing'` 不放宽）；服务端出口统一剥离 `scopePrefix`，跨子目录重命名丢弃越界 `oldPath` 归一为 `A`/`D`，杜绝兄弟目录路径或内容泄露。

4. **双端最小只读契约、流式 OR 过滤与打开原文件宿主能力**
   - `panel-host.mjs` / `POST /api/git/*` / `panel_git_*`（`visibility: ["app"]`）对称拆分 7 个轻量只读接口（`getGitStatus`、`getGitDiff`、`listGitCommits`、`getGitCommitDetail`、`getGitCommitFileDiff`，以及提交与票据双向关联查询 `getGitCommitLinks` / `getGitTicketLinks`，对应 `POST /api/git/commit-links` / `POST /api/git/ticket-links` 与仅应用内部可见的 `panel_git_commit_links` / `panel_git_ticket_links`），列表与单文件 diff 彻底分离；关联查询只读取已加载票据快照与观测工作树 `HEAD` 可达的项目目录历史，沿用统一只读执行器、工作树白名单与 `scopePrefix` 出口边界，不扩展 Git 写权限、不访问远程、不跨仓搜索；单文件预览受 `256 KiB` / `2000` 行截断保护，未提交清单上限 `2000` 条（优先保留冲突/已暂存/未暂存），单次提交变更文件上限 `500` 条；未跟踪与冲突文本采用逐段 `lstat` 禁符号链接 + `realpath` 校验 + `fs.open`/`handle.read` 分块流式读取（首批 `8 KiB` 含 NUL 字节判二进制）。
   - `listGitCommits` 过滤采用单次流式 `git log` + Node 侧纯子串 OR 匹配（提交说明 / 作者 / hash 前缀），凑满 `skip + limit + 1` 早停、上限扫描 `5000` 条并显式标 `searchTruncated: true`。
   - 未提交非删除真实常规文件的「打开原文件」抽象为独立能力 `canOpenGitFile` + `openGitFile({ worktreeId?, path })`，在四端宿主全部启用：HTTP / VS Code 经 `POST /api/git/open-file`；MCP Apps（Antigravity / Codex）新增仅应用内部可见的 `panel_resolve_git_file`（`visibility: ["app"]`，必传 `instanceId`、可选 `worktreeId`），复用同一白名单工作树 + 子目录 + 逐段 `lstat` 禁符号链接 + `realpath` 校验且仅限未提交非删除真实常规文件，返回 `file://` URI 后沿用宿主既有文件打开协议（Antigravity `toggle-aux-pane` 的 `fileView` / Codex `openai/files/open`）。不新增可解析任意源码路径的 MCP 工具，也不复用仅限项目文档白名单的 `openDocFile`。

## 影响

- 后续实现「Git」视图的四端协议、安全单测与错误处理均以本边界为硬约束；任何新增 Git 读取能力都必须经过统一只读执行器、白名单工作树校验与 `scopePrefix` 出口归一。
- 慢 `git` 查询不会拖慢「任务 / 文档」切换或项目切换，且所有可预期环境态（`ready` / `unborn` / `not-a-repo` / `git-unavailable` / `git-error` / `subdir-missing`）遵循 ADR 0007 显式表达。
- Antigravity / Codex 可从「Git」视图对未提交非删除真实文件直接「打开原文件」，沿用面板既有文件打开协议；宿主缺少能力或协议调用失败时回退提示使用面板 Diff 预览或「复制路径」，不谎称已打开。历史提交变更文件仍不提供「打开原文件」，仅通过「复制路径」衔接外部编辑器。

## 备选方案

- **由客户端直接传工作树路径给后端**：增大路径穿越与 Windows 盘符大小写不一致风险，且语义上误导实现方信任客户端路径。拒绝。
- **通过 `GIT_CONFIG_GLOBAL=/dev/null` 彻底隔离用户 gitconfig**：会破坏 Windows 用户已配的 `core.longpaths` 与 `safe.directory`，导致合法仓库大面积报错。拒绝。
- **使用 `git log --grep` 与 `--author` 原生过滤**：两者在 Git 中为 AND 关系且不支持 hash 前缀，无法满足单输入框同时搜说明/作者/hash 前缀的需求。拒绝。
- **将 Git 只读查询塞入 `enqueueOn(instance)` 主串行队列**：大仓库 `git status` / `git log` 会阻塞「任务 / 文档」读取与顶栏切项目。拒绝。
- **复用 `openDocFile` 或在 MCP Apps 侧开放任意源码 `file://` 解析工具**：前者受限于项目文档发现白名单无法打开源码与关联工作树文件，后者扩大了 Agent 宿主任意源码解析攻击面且跨非 Markdown 文件兼容性不可控。拒绝；改用经同一未提交白名单与路径校验约束的 `panel_resolve_git_file`。

## 修订记录

- 2026-12-26：维护者确认 Antigravity / Codex 既有票面与文档文件打开正常，调整决策 4 与影响：两端同样启用 Git「打开原文件」，经 app-only `panel_resolve_git_file` 复用白名单校验并沿用宿主既有文件打开协议；仍不开放任意源码路径解析工具，也不复用 `openDocFile`。
- 2026-12-29：「Git 视图与任务工作流联动」规格收口核对时补充记录：决策 4 的只读契约新增双向关联只读查询 `getGitCommitLinks` / `getGitTicketLinks`（HTTP `POST /api/git/commit-links`、`POST /api/git/ticket-links`，MCP Apps `panel_git_commit_links`、`panel_git_ticket_links` 仍为仅应用内部可见），接口总数由 5 增至 7；两者继续走统一只读执行器、工作树白名单与 `scopePrefix` 边界，不新增 Git 写能力或远程访问。
