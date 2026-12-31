# Matt 插件 MCP 能力盘点

> 盘点日期：2026-12-31。来源：仓库源码 `.github/extensions/matt-local-panel/`、打包配置 `antigravity-plugin/` / `codex-plugin/`，以及本机 DSH profile 中的 `matt` MCP 配置。

## 1. 当前加载形态

- MCP server 标识：`matt-local-markdown` v1.0.0（stdio，JSON-RPC MCP）。
- 本机 DSH 配置：`matt` → `node E:/ai/MattSkillsPanel/.github/extensions/matt-local-panel/mcp-server.mjs`，未加 `--ui` / `--codex-plugin`。
- 因此当前会话里模型可见的工具只有 **12 个**：8 个票据工具 + 4 个待办工具，前缀为 `mcp__matt__`。
- 三种打包形态的模型可见工具数：DSH 独立 MCP **12**；Antigravity（`--plugin-ui`）**13**；Codex（`--codex-plugin`）**13**。后两者多出 `open_panel`，并且 Antigravity 另挂 39 个 `visibility: ["app"]` 的面板内部工具（不占模型上下文）。

## 2. MCP 工具名

### 2.1 票据（8 个，issue_*）

| 工具 | 读/写 | 作用 | 关键参数 |
| --- | --- | --- | --- |
| `issue_context` | 只读 | 查父级、前置、直接接入方、决策引用、已有摘要 | root, feature, kind, number, maxChars |
| `issue_get` | 只读 | 单读事项字段、正文、digest | root, feature, kind, number, view, cursor, maxChars, includeBody |
| `issue_get_many` | 只读 | 按事项身份批量读（最多 25 项） | root, items[], maxChars |
| `issue_list` | 只读 | 按字段筛选列表；compact 分页 | root, feature, kind, ticketType, status, blocked, compact, pageSize, cursor |
| `issue_create` | 写 | 创建 spec / map / ticket | feature, kind, ticketType, title, status, labels, assignee, blockedBy, body, reuse |
| `issue_create_many` | 写 | 按依赖顺序批建 | root, items[]（requestId 唯一；blockedBy 可用 {requestId}） |
| `issue_patch` | 写 | 按 expectedDigest 更新字段/正文/评论 | feature, kind, number, expectedDigest, bodyDigest, body, edits[], comment, humanNotes |
| `issue_patch_many` | 写 | 批改互相独立的事项 | root, items[]（每项 requestId + 指纹） |

### 2.2 项目待办（4 个，todo_*）

| 工具 | 读/写 | 作用 | 关键参数 |
| --- | --- | --- | --- |
| `todo_list` | 只读 | 按原序分页列待办摘要 | root, status（all/pending/linked）, pageSize, cursor |
| `todo_get` | 只读 | 读详情、引用可用性，续读备注 | root, id, cursor |
| `todo_create` | 写 | 追加待办 | root, title, notes, expectedDigest（首次 absent） |
| `todo_patch` | 写 | 改标题/备注/引用，不能删除 | root, id, expectedDigest, changes |

### 2.3 面板入口（1 个）

- `open_panel`：打开/更新 Matt Panel，可选绝对路径 `root`；仅在启用 UI 或 Codex 形态注册。

### 2.4 面板内部工具（39 个，app-only）

这些工具带 `_meta.ui.visibility: ["app"]`，只供面板界面调用，不暴露给模型：

- 会话/工作区：`panel_get_session`、`panel_select_root`、`panel_refresh`、`panel_open_workspace`、`panel_list_recent_workspaces`、`panel_remove_recent_workspace`、`panel_list_directories`、`panel_save_project_order`、`panel_reset_project_order`、`panel_project_badges`
- 读取/搜索：`panel_read_object`、`panel_search`、`panel_list_docs`、`panel_read_doc`、`panel_get_handoff`
- 待办：`panel_list_todos`、`panel_create_todo`、`panel_patch_todo`、`panel_delete_todo`
- 提示词模板：`panel_get_prompt_template_config`、`panel_get_prompt_templates`、`panel_preview_prompt_template`、`panel_save_prompt_template`
- 技能目录：`panel_list_skills`、`panel_get_skill_reference`、`panel_get_skill_detail`
- 偏好/剪贴板/文件定位：`panel_get_ui_preferences`、`panel_save_ui_preferences`、`panel_write_clipboard`、`panel_resolve_file`、`panel_resolve_doc`、`panel_resolve_git_file`
- Git：`panel_git_status`、`panel_git_diff`、`panel_git_commits`、`panel_git_commit`、`panel_git_commit_diff`、`panel_git_commit_links`、`panel_git_ticket_links`

命名空间按宿主不同：DSH `mcp__matt__*`，Codex `mcp__matt__*`（扁平）或 `mcp__matt:issue_*`，Antigravity `matt-panel_matt`。

## 3. Skills

`.github/extensions/matt-local-panel/skills/` 保存 27 个 Matt Pocock 工作流技能的中英双语快照（`en/`、`zh/` 各 27 篇），由面板只读展示；`index.json` 标注调用方式。16 个 manual、11 个 auto。

| 技能 | 调用 | 摘要 |
| --- | --- | --- |
| `ask-matt` | manual | 技能路由：说明处境，推荐应使用的技能或流程 |
| `setup-matt-pocock-skills` | manual | 仓库初始化：配置 issue tracker、triage 标签与领域文档路径 |
| `wayfinder` | manual | 把一次会话装不下的大活拆成决策地图，逐张票问到路清 |
| `grill-me` | manual | 纯对话里反复追问，把计划或设计磨到站得住 |
| `grill-with-docs` | manual | 边追问边写文档（ADR 与词汇表） |
| `to-spec` | manual | 把已讨论内容固化成规格并发到 issue tracker |
| `to-tickets` | manual | 把计划或规格切成可独立验证的票，标清阻塞边 |
| `implement` | manual | 按规格或票逐项实现，必要时 tdd，最后 code-review 并提交 |
| `handoff` | manual | 把当前对话压成交接文档，供新会话接手 |
| `research` | auto | 派后台代理查一手来源，把结论连同引用写进仓库 Markdown |
| `prototype` | auto | 写一次性原型回答设计问题 |
| `triage` | manual | 让 issue 与外部 PR 走分诊状态机 |
| `wizard` | auto | 生成 bash 向导，一步步带人完成只有人才能做的操作 |
| `code-review` | auto | 按仓库规范与原规格两条轴并行审查改动 |
| `diagnosing-bugs` | auto | 难缠缺陷与性能回归：红绿反馈回路、复现、假设、验证 |
| `retro` | manual | 复盘编码会话，只提能改进后续运行的环境改动 |
| `grilling` | auto | 按轮次盘问设计树，直到每个分叉都拍板 |
| `domain-modeling` | auto | 打磨领域词汇，落成 GLOSSARY 与 ADR |
| `to-questionnaire` | manual | 把答不了的决定做成问卷，交给知道答案的人 |
| `implement-spec` | manual | 把整份规格拆出的票在一个集成分支上全部跑完 |
| `tdd` | auto | 测试驱动：先写失败测试，再写最小实现，只在约定接缝测 |
| `codebase-design` | auto | 深模块词汇：接口、实现、深度、接缝与适配器 |
| `improve-codebase-architecture` | manual | 扫出可深化的重构机会，出 HTML 报告后逐项盘问 |
| `pr` | auto | 按 Summary、Evidence、Merge Danger 三段写 PR 正文 |
| `teach` | manual | 在工作区里跨会话教一项技能或概念 |
| `wait-what` | manual | 没听懂时喊停：用大白话重讲上一段并补上下文 |
| `writing-for-agents` | auto | 写给 agent 读的文档：上下文指针、信息层级与完成判据 |

另有 1 个真正面向 Matt MCP 的 Skill：`codex-plugin/skills/issue-operations/SKILL.md`（Codex 里通过 `$matt-panel:issue-operations` 调用），内容即 `issue_*` 与 `todo_*` 工具的使用纪律。其余 27 个技能是通用工作流，通过提示词模板里的斜杠命令与 MCP 工具衔接。

## 4. 提示词模板（templateSetVersion: 16）

内置默认值：`.github/extensions/matt-local-panel/prompt-templates.defaults.json`（34 个模板 + 13 个共享片段 + 1 个 `templateDiscussion` 讨论提示词）。用户覆盖存在各自数据目录的 `prompt-templates.json`，版本号不一致时旧覆盖不自动迁移。

### 4.1 独立入口（4）

| key | 标签 | 首行命令 |
| --- | --- | --- |
| `newWayfinder` | 新增需求 · 探索地图 | `/wayfinder` |
| `newSpec` | 新增需求 · 实施地图 | `/grill-with-docs` |
| `newBugWayfinder` | 新增 Bug | `/wayfinder` |
| `setupRun` | 初始化项目 | `/setup-matt-pocock-skills` |

### 4.2 卡片动作（11）

| key | 标签 | 首行命令 |
| --- | --- | --- |
| `tpl.triage` | 分诊 | `/triage` |
| `tpl.diagnose` | 诊断 | `/triage` |
| `tpl.takeover` | 接手 | `/triage` |
| `tpl.supplement` | 补充 | `/triage` |
| `tpl.fix` | 修复 | `/implement` |
| `tpl.grill` | 盘问 | `/grilling` |
| `tpl.research` | 研究 | `/research` |
| `tpl.prototype` | 原型 | `/prototype` |
| `tpl.implement` | 实施 | `/implement` |
| `tpl.review` | 评审 | `/code-review` |
| `tpl.route` | 路由 | `/ask-matt` |

### 4.3 父级动作（7）

| key | 标签 | 首行命令 |
| --- | --- | --- |
| `specSupplement` | 补充规格并建票 | `/grill-with-docs` |
| `specSplit` | 拆分规格 | `/to-tickets` |
| `specExecute` | 执行规格 | `/implement-spec` |
| `mapInspect` | 检查探索地图 | `/wayfinder` |
| `mapExecute` | 推进探索地图 | `/wayfinder` |
| `complete` | 收口（规格 / 探索地图） | 无斜杠命令 |
| `mapToSpec` | 转规格（探索地图） | `/to-spec` |

### 4.4 独立快捷入口（8）

| key | 标签 | 首行命令 |
| --- | --- | --- |
| `tpl.handoff1` | 交接（写交接文档） | `/handoff` |
| `tpl.handoff2` | 交接（读交接文档） | `/handoff` |
| `fixate` | 沉淀 | `/fixate` |
| `suggestionReview` | 建议盘点 | `/grill-me` |
| `plainReply` | 大白话解释 | 无（自然语言） |
| `explainAndRecord` | 大白话解释并记录到票面 | 无 |
| `recordReplies` | 记录对话到票面 | 无 |
| `checkup` | 体检 | `/checkup` |

### 4.5 Git 动作（4）

- `git.review` 审查当前改动、`git.summary` 总结当前改动、`git.commit` 提交、`git.reviewCommit` 审查指定提交。

### 4.6 共享片段（13）

`{{shared:<name>}}` 在展开时注入模板：`replyExplanation`、`replyAppend`、`executionRecord`、`projectContext`、`implementationBaseline`、`todoDiscussion`、`firstPrinciples`、`followUpSuggestions`、`requirementChanges`、`ponytail`、`investigation`、`sharedTools`、`sessionTitle`。

另：`templateDiscussion` 是模板编辑器的“逐命令讨论”入口；待办多选讨论会复用 `newSpec` 并追加 `{{shared:todoDiscussion}}`。

## 5. 票据记录格式模板

见 `docs/agents/issue-record-contract.md`，核心结构：

- 正式区：标题、元数据（Type / Status / Blocked by 等）、原要求与验收、需求变更、`## 执行摘要`、`## Comments`。
- 人读说明附录：文件末尾以 `---` 加 `<!-- matt:human-notes:start -->` / `<!-- matt:human-notes:end -->` 包裹，默认不受正文替换影响。
- 评论格式：`### 作者 — ISO 时间` 后接正文，顺序追加。

## 6. 文档一致性修正记录

2026-12-31 已按源码修正以下文档，当前数量与工具清单保持一致：

- 根 `README.md`：补全 8 个 `issue_*` 与 4 个 `todo_*` 工具，Codex 段落由“七个票据工具”改为 8 个票据工具 + 4 个待办工具。
- `antigravity-plugin/README.md`：改为 8 个票据工具 + 4 个待办工具 + `open_panel`，模型可见 13 个，独立 MCP 默认 12 个工具。
- `antigravity-plugin/rules/AGENTS.md`：票据工具数量改为 8 个。
- 历史 ADR（如 `docs/adr/0006-antigravity-mcp-app-dual-host.md` 的“5 个模型可见工具”）保留原样，因为 ADR 记录的是当时决策。
