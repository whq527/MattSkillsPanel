# 项目级待办清单与会话联动

Status: open
Label: wayfinder:map
Updated: 2026-12-29 16:30:52

## Destination

敲定 MattSkillsPanel 项目级「待办清单」的领域模型、单文件 Markdown 存储与双端并发策略、独立 MCP 工具契约、面板「待办」一级视图交互及提示词模板联动规则，形成可直接交给 `/to-spec` 的完整决策结论。

## Notes

- 目标仓库：`e:\ai\MattSkillsPanel`。后续推进各决策票时请查阅 `GLOSSARY.md`（已登记「待办清单」「待办条目」）、`docs/adr/0009-panel-data-directory.md`、`docs/adr/0016-cross-process-write-consistency.md`、`docs/adr/0019-personal-mcp-write-scope.md`，并按需使用 `/grilling`、`/domain-modeling` 与 `/prototype`。
- 本图已对齐的前置共识：
  - 定位：项目级前置轻量草稿清单，与既有票内「后续建议 / 建议盘点」并存并互为补充；允许 MCP 扫描让会话知道用户预计还要做什么，支持会话补充与用户手动录入，成功建票后允许编辑或挂载票据引用，并允许用户手动删除。
  - 存储与权限：以 `.scratch/` 根下的单文件结构化 Markdown 随项目保存（已核实 `scanWorkspace` 仅扫描 `.scratch/` 子目录，不与票据扫描冲突）；面板「待办」一级视图与 MCP 工具双端可写，共用同一套读写与并发校验内核；Agent 默认可读写与挂载引用，未经明确授权不得擅自删除。
  - 模板与交互：面板新增第 4 个一级视图标签页「待办」（与「任务 | 文档 | Git」并列）；多选条目带入 `grill-with-docs` 沿用全宿主一致的「复制提示词」边界，复用 `newSpec` 模板并保留用户自定义覆盖；首版联动三处模板（多选带入 `newSpec`、`suggestionReview` 建议盘点、`newWayfinder`/`newSpec` 调查提示）。
- 本图仅作探索与决策，不直接实施产品代码。

## Decisions so far

<!-- 每关闭一张决策票后在此追加一行指针：- [票的标题](相对路径): 一句话结论 -->

## Not yet specified

- 规格拆分与多端交付验证边界：最终合并为一份规格还是按模块拆分，以及 VS Code / 独立浏览器 / Antigravity / Codex 四端同步与人工验收步骤，待四张决策票结论齐备后在 `/to-spec` 阶段确定。
- 后续扩展能力评估（视 `#01` 与 `#04` 结论决定是否需要另开决策票）：条目分类/标签、优先级或手动排序、正文搜索、条数较多时的归档/折叠，以及从「任务」视图票据反向查看来源待办条目的能力。

## Out of scope

- 本图不直接实施产品代码，不修改现有票据的状态体系与 `.scratch/<feature>/` 目录结构。
- 不替代或废除票内「后续建议」机制，不强制迁移历史建议。
- 不实现自动发送消息或直接向各宿主会话输入框注入文本（严格沿用「复制提示词」约定）。
- 不开放面板对既有「任务」「文档」「Git」三个只读视图的项目文件写权限。
- 不引入独立数据库或跨项目全局待办池。
