# 06: 未提交变更 Unified Diff 预览、特殊内容降级与快捷动作

Type: task
Status: done
Label: enhancement
Blocked by: 05
Updated: 2026-12-26 10:56:14

**What to build:**

在宽屏「未提交」视图中打通单文件 Unified Diff 只读预览、特殊内容安全降级、可拖拽分栏与轻量只读快捷动作：用户点选任意未提交变更文件即可在右侧查看带双等宽行号、横滚/自动折行切换与体积/行数保护的差异预览；同时支持在 HTTP / VS Code 宿主对未提交非删除真实文件一键「打开原文件」，并在 Agent 宿主（Antigravity / Codex）明确禁用该动作并引导复制相对路径。

**验收标准：**

- [x] 宿主抽象层新增 `getGitDiff({ worktreeId?, scope, path, oldPath? })`（`scope` 为 `staged` | `unstaged` | `untracked` | `conflict`），HTTP 侧映射 `POST /api/git/diff`，MCP Apps 侧映射 `panel_git_diff`（`visibility: ["app"]`、复用实例失效恢复链）；服务端拼回 `<scopePrefix><relPath>` 并二次断言不越界。
- [x] Diff 执行严格遵守 ADR 0014：强制附加 `--no-ext-diff --no-textconv -c diff.external= -c core.fsmonitor=false -M -c diff.renameLimit=1000`；`unborn` 空仓下已暂存 diff 正常对比空树；原始缓冲触达 `512 KiB` 即流式熔断杀进程。
- [x] 未跟踪文件与合并冲突文件经逐段 `lstat` 禁符号链接 + `realpath` 校验，改用 `fs.open` + `handle.read` 按上限分块流式只读（绝不整文件读取），首批最多 `8 KiB` 含 NUL 字节（`0x00`）即判二进制不下发正文。
- [x] 单文件预览统一返回 `kind` 判别字段（`diff` | `text` | `conflict-text` | `binary` | `submodule` | `rename-only` | `mode-only` | `empty`）与 `isBinary`、`truncated`、`truncatedReason`（`bytes` | `lines` | `null`）、`shownLines`、`additions`/`deletions` 及按需元数据（`conflictType`、`submoduleSummary`、`oldMode`/`newMode`）；单文件预览受 `256 KiB` 或 `2000` 行硬保护，按完整行截取并在顶/尾醒目提示截断与外部查看引导，不提供绕过上限按钮。
- [x] 宽屏「未提交」采用原型 D 高密度账本与可拖拽竖向分隔条（未提交文件清单 ↔ Diff，默认 `320px`，`801–960px` 收窄至 `280px`，范围 `200px`～`min(容器宽 - 280px, 65%)`，`6px` 热区 + 居中握柄，支持指针拖拽、方向键微调 `24px` 与双击复位，比例仅保存在会话内存不落盘）。
- [x] 单栏 Unified Diff 呈现「旧行号 | 新行号」双等宽行号列、保留 `+` / `-` / 空格前缀与 `@@ ... @@` hunk 头（标准 3 行上下文），默认横向滚动并提供会话级「自动折行」开关（默认关）；未跟踪文本以带新行号等宽纯文本只读呈现（不全篇涂绿）；合并冲突文件以带行号纯文本只读呈现并高亮 `<<<<<<<` / `=======` / `>>>>>>>` 标记（工作区已删或二进制显式占位，不渲染三栏 `diff --cc`）；二进制、纯重命名、仅权限变更、空文件与子模块指针变更（不递归展开）均显式呈现说明占位。
- [x] Diff 头部在默认 `1100px` 分栏宽下确保超长文件名完整展示不截尾部（优先左截断目录前缀，宽度不足时右侧动作区自然折行至第二行）；对同时存在暂存与未暂存改动的 `MM` 文件，右侧 Diff 头部以醒目范围徽标区分当前对比范围并提供一键互切另一侧改动的按钮。
- [x] 抽象独立宿主能力 `canOpenGitFile` 与 `openGitFile({ worktreeId?, path })`：仅 HTTP / VS Code 宿主启用（`POST /api/git/open-file`，经白名单工作树 + 子目录 + 逐段 `lstat` 禁符号链接 + `realpath` 校验且仅限未提交非删除真实文件）；MCP Apps 宿主（Antigravity / Codex）首版固定 `canOpenGitFile = false`，不新增任意源码打开 MCP 工具也不复用 `openDocFile`，界面明确禁用「打开原文件」并引导使用「复制路径」。
- [x] 在「Git」视图点击「刷新」时，保留仍在列表中的原选中未提交 `(分组, 路径)` 并重拉最新 Diff；若原选中项已消失，平滑退回空占位并在顶部轻提示。
- [x] 补充真实临时 Git 仓库双端集成测试（涵盖 staged/unstaged/`unborn`/`MM`/untracked 文本与二进制/冲突/子模块/纯重命名/仅权限/空文件/符号链接越界/`256 KiB` 与 `2000` 行截断/`open-file` 白名单注入与 MCP Apps 禁用）及纯 Unified Diff 解析、冲突高亮与分隔条钳制单元测试。

## Comments

### Antigravity — 2026-12-26T02:56:14.274Z

已通过合并提交 `6364c25`（源提交 `9e3bd0e`）合入集成分支 `implement-spec/git-status-view`，与 `#07` 关联工作树回退链打通。新增 `getGitDiff` / `openGitFile` 双端契约（MCP Apps 固定 `canOpenGitFile = false`）、原型 D 宽屏 Diff 视图与可拖拽竖向分隔条、`MM` 互切与 `tests/git-diff-endpoint.test.mjs`，`npm run test:panel` 全部通过（645 passed / 0 failed / 2 pre-existing skipped）。

