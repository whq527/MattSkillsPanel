# 10: 未提交视图的 Git 提示词入口、纯图标文件动作与复制反馈

Type: task
Status: done
Label: enhancement
Blocked by: 09
Assignees: lead
Updated: 2026-12-28 20:07:02

**What to build:**

在宽窄栏未提交视图中交付 Git 提示词动作与复制反馈：工具栏四按钮「审查全部」「总结全部」「提交」「提交已暂存」，选中文件行右侧两个纯图标按钮「审查此文件」「总结此文件」，窄栏隐藏原有文字快捷动作并保留图标；复用现有提示词准备与剪贴板通道就地复制，成功结果条可核对全文，失败可查看原文，不谎称已复制。面板自身不执行 Git 写操作。

**验收标准：**

- [x] 宽窄栏未提交工具栏提供四个可见按钮「审查全部」「总结全部」「提交」「提交已暂存」，不保留旧「生成提交信息」单一动作；窄栏按钮自然换行不溢出，工具栏不产生横向溢出。
- [x] 选中未提交文件行后，仅在选中行右侧出现两个纯图标按钮「审查此文件」「总结此文件」，按钮本身无文字，悬停名称与无障碍名称由 `title` 与 `aria-label` 提供；点击不改变当前选中文件；不新增独立按钮行，图标随改选文件移动。
- [x] 窄栏隐藏原有「复制路径」「打开」文字快捷动作，只保留两枚提示词图标；宽栏 Diff 头部等原有文件动作不受影响。
- [x] 两个按钮分别说明范围：审查全部/总结全部为项目目录内全部未提交改动（含冲突提醒，选中文件不缩小范围）；提交为全部未提交改动且排除冲突；提交已暂存仅已暂存；文件级只取选中行所属分组部分。按纯模型展示可用/禁用状态与原因，不在客户端重新推导范围。
- [x] 界面显示当前项目与观测目标；两者不同时分别显示，相同时可简化显示；复制文本使用解析后的绝对执行目录。
- [x] 采用就地直接复制，复用现有提示词准备与剪贴板通道；成功后在结果条写明动作与范围，提供「核对全文」逐字查看生成文本及本次实际复制通道，结果条可关闭；不自动发送、填入会话或触发执行。
- [x] 复制失败显示真实原因并可查看原文；Codex 桌面端无法经其通道写入时打开原文供手动复制；其他宿主沿用现有剪贴板失败与回退行为；不把回退、模拟或失败显示为直接复制成功。
- [x] 面板自身不调用提交、推送、文件修改或建票能力，只生成和复制提示词。
- [x] 生成或复制期间观测目标改变时，旧在途生成与待用复制结果作废，旧目标文本不落入新结果条；已写入外部剪贴板的文本不追踪；切换项目、工作树切换/回退、刷新后选择消失按共享上下文规则清空并提示；不引入复制前自动复核或强制刷新。
- [x] 覆盖干净、仅未暂存、仅已暂存、无暂存、未跟踪、同文件已暂存+未暂存双分组、冲突、尚无首次提交、项目子目录在观测工作树缺失、Git 不可用或读取错误、展示截断、选中项消失、窄栏与宽栏；纯状态与界面测试不依赖浏览器端到端框架。
- [ ] 提供并核对四端真实复制成功与可控失败的验收清单：独立浏览器、VS Code Copilot Canvas、Antigravity App、Codex 桌面端；实际剪贴板内容与「核对全文」逐字一致，Codex 失败时能打开原文手动复制。

## 实施记录

- 合并提交：`1cbb0d3af85b90cbfc2544b5f12a8e7639cfe86c`（集成分支，父 `76c21f2` + `ab8e479`，合入 `feat/ticket-10-uncommitted-prompts`；提交 `f89bc0a` 剪贴板通道、`cac7745` 反馈/作废纯模型、`ab8e479` 客户端接入）。
- 改动：`panel-host.mjs`、`http-host-adapter.mjs`、`mcp-app-host-adapter.mjs`（writeClipboard 返回真实通道 `browser`/`codex`/`system`/`unknown` 与标签）；`git-prompt-model.mjs`（`buildGitPromptFeedback`、`isGitPromptResultInvalidated`）；`git-view-state.mjs`（移除旧窄栏文字动作状态）；`client.js`/`styles.css`/`index.html`；`module-preflight.mjs`/`server.mjs`/测试登记；测试 `git-prompt-feedback`、`git-prompt-ui`、`git-prompt-state-matrix` 等。
- 行为：未提交工具栏四按钮（审查全部/总结全部/提交/提交已暂存）来自 `getGitPromptModel`，展示目标/范围/禁用原因和 notices；选中行仅追加两枚纯 SVG 图标（审查此文件/总结此文件，title+aria-label，无文本，不改选中），窄栏隐藏旧复制路径/打开文字动作；就地复制成功后结果条含动作+范围+实际通道+核对全文，失败含真实原因+查看原文，Codex 失败打开手动复制对话框；异步阶段按 pending 作废，目标/选择/刷新变化清空并提示，不追踪已写外部剪贴板，不自动提交/发送/建票。
- 验证：合并后禁用 fsmonitor（`GIT_CONFIG_COUNT=1`/`core.fsmonitor=false`）逐文件顺序运行 19 个测试文件全部通过：`git-prompt-ui` 6、`git-prompt-feedback` 4、`git-prompt-state-matrix` 4、`git-prompt-model` 18、`git-view-state` 20、`git-target-context` 30、`host-adapter` 21、`mcp-app-adapter` 18、`search-endpoint` 11、`module-preflight` 1、`git-path-render` 3、`git-link-client` 2、`git-ticket-link-client` 2、`markdown-server` 74（1 既有 skip）、`codex-plugin-build` 1、`prompt-templates` 39、`actions` 67、`antigravity-plugin-build` 12、`git-prompt-templates-mcp` 2；`node --check client.js` 通过。
- 环境说明：Git for Windows 系统配置 `core.fsmonitor=true`，并发/临时仓测试 `git add/reset/worktree add` 会偶发永久挂起；禁用 fsmonitor 后全部通过。未跑 `git-links-endpoint`、全量测试/构建。
- 验收清单（独立浏览器、VS Code Copilot Canvas、Antigravity App、Codex 桌面端）：核对成功结果条动作/范围/通道标签，粘贴内容与「核对全文」逐字一致；浏览器覆盖 `navigator.clipboard.writeText` 拒绝验证失败原文；Antigravity 浏览器拒绝触发 `panel_write_clipboard` 系统剪贴板兜底并核对通道标签；Codex 正常显示 Codex 通道，令 `panel_write_clipboard` 失败则打开手动复制并显示失败原因、不出现成功。
- 残留风险：四端真实 UI/系统剪贴板人工核对尚未执行，最后一条验收入口保留未勾选，待 #12/维护者实机验收完成后回填；客户端异步复制竞态仅有纯模型+静态合约验证，无浏览器 E2E；未运行全量构建/全量测试。
