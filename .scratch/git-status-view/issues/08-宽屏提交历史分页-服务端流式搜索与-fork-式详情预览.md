# 08: 宽屏提交历史分页、服务端流式搜索与 Fork 式详情预览

Type: task
Status: done
Label: enhancement
Blocked by: 06
Updated: 2026-12-26 11:09:03

**What to build:**

在宽屏（`>800px`）「Git」视图中交付完整的「历史」二级视图：提供当前 `HEAD` 的 50 条分页提交列表、服务端流式关键词 OR 搜索（说明 / 作者 / hash 前缀）与扫描上限提示，以及原型 D 的 Fork 式上下+左右三栏详情预览（紧凑单行摘要条 + 可展开限高内滚元信息小面板 + 扁平变更文件清单 + 单栏 Unified Diff），并补全干净工作区一键跳转「历史」的轻引导。

**验收标准：**

- [x] 宿主抽象层新增 `listGitCommits({ worktreeId?, limit?, skip?, query? })`、`getGitCommitDetail({ worktreeId?, hash })` 与 `getGitCommitFileDiff({ worktreeId?, hash, path, oldPath? })`，HTTP 侧映射 `POST /api/git/commits`、`POST /api/git/commit`、`POST /api/git/commit-diff`，MCP Apps 侧映射 `panel_git_commits`、`panel_git_commit`、`panel_git_commit_diff`（`visibility: ["app"]`、复用实例失效恢复链，且全部遵循工作树白名单与子目录 `scopePrefix` 隔离）。
- [x] `listGitCommits` 默认 `limit=50`、上限 `100`；`unborn` 空仓直接返回空数组不报错；带 `query` 时采用单次流式 `git log` + Node 侧大小写不敏感纯子串 OR 匹配（完整提交说明 `%B` / 作者名与邮箱 `%an`/`%ae` / 40 位 hash 前缀 `%H`），凑足 `skip + limit + 1` 早停，扫描上限 `5000` 条（或触达 `15s` 超时 / `4 MiB` 输出上限）时返回 `searchTruncated: true` 与已扫条数。
- [x] `getGitCommitDetail` 单次执行 `git show --first-parent -m --raw --numstat -z` 返回元信息与扁平变更文件清单（含单文件 `+N / -M`，不含 diff，上限 `500` 个文件，超限标 `filesTruncated: true` 与 `totalFileCount`）；`getGitCommitFileDiff` 按单文件执行 `--first-parent -m --patch`，复用 `256 KiB` / `2000` 行完整行截断与统一 `kind` 判别契约（历史变更文件不提供「打开原文件」动作）。
- [x] 宽屏「历史」视图顶部提供约 `300ms` 防抖搜索框并在触达上限时显式告知结果已截断；提交列表首屏 50 条 + 底部显式「加载更多」每次追加 50 条、末尾标示全部条数；每条展示 7 位短 hash、单行标题（悬浮完整标题）、作者、相对时间（悬浮完整本地时间）、最多 2 枚 ref 徽标（超出折叠 `+N`）与 Merge 徽标。
- [x] 「历史」采用原型 D Fork 式双可拖拽分隔条（均支持指针拖拽、键盘微调与双击复位，比例仅保存在会话内存不落盘）：
  - 上下分隔条（提交列表 ↔ 提交详情）：默认 `38%`，范围 `max(18%, 110px)`～`min(72%, 容器高 - 140px)`，方向键微调 `3%`；
  - 底部左右分隔条（变更文件 ↔ Diff）：默认 `260px`（`801–960px` 收窄至 `200px`），范围 `160px`～`min(容器宽 - 280px, 55%)`，方向键微调 `24px`。
- [x] 提交详情顶部呈现紧凑单行摘要条（点击可展开/收起限高 `34%` 内滚元信息小面板，展示完整 40 位 hash、完整多行提交说明、作者邮箱与父提交，并提供复制短/完整 hash 与提交摘要快捷动作）；下方左为扁平变更文件清单（含 `+N / -M`）、右为复用自 `#06` 的单栏 Unified Diff（含复制相对路径、自动折行与截断提示），点选提交后默认自动加载首个变更文件的 Diff。
- [x] 宽屏干净工作区空态在已有提交时提供一键切「历史」轻引导，0 提交空仓（`unborn`）不显示该引导；在「历史」页点击「刷新」保留仍在列表中的原选中提交并重拉详情，若已消失则平滑退回空占位并顶部轻提示。
- [x] 补充真实临时 Git 仓库双端集成测试（涵盖 >50 条分页、Merge 提交 `--first-parent -m`、流式 OR 关键词搜索与截断标记、`500` 文件上限、`unborn` 空历史、子目录限定与 MCP Apps `visibility: ["app"]`）以及纯历史状态与双分隔条钳制单元测试。

## Comments

### Antigravity — 2026-12-26T03:09:03.684Z

已快进合入集成分支 `implement-spec/git-status-view`（提交 `1a7c3fa`）。新增 `listGitCommits` / `getGitCommitDetail` / `getGitCommitFileDiff` 双端契约（50 条分页、5000 条流式 OR 搜索、500 文件上限与 `--first-parent -m`）、原型 D Fork 式双分隔条详情预览与 `tests/git-history-endpoint.test.mjs`，`npm run test:panel` 全部通过（658 passed / 0 failed / 2 pre-existing skipped）。

