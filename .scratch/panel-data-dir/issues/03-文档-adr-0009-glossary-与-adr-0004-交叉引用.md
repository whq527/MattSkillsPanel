# 03: 文档：ADR 0009、GLOSSARY 与 ADR 0004 交叉引用

Type: task
Status: done
Label: enhancement
Blocked by: 01, 02
Assignee: agent
Updated: 2026-12-13 01:51:01
## 目标

把「默认数据目录为 `.data`、界面偏好以磁盘为唯一真源」这两条不可逆决策写进领域文档与 ADR，使后来者能回答「为什么这里多了一个 `.data`」「为什么浏览器端不再用 localStorage」。

## 变更范围

### 1. 新增 ADR `docs/adr/0009-panel-data-directory.md`

- 标题：`# 9. 面板数据目录落在扩展目录下的 .data，界面偏好以磁盘为唯一真源（补充 ADR 0004）`。
- 段序沿用 ADR 0001 / 0003 / 0006 / 0007 的体例：状态 / 背景 / 决策 / 影响 / 备选方案。
- 记录取舍：不迁移旧数据；不按工作区分片存偏好；不固定端口；`.data` 自带 `.gitignore`；Antigravity 仍走 `${PLUGIN_DATA}`。
- 备选方案至少写清：迁到用户级目录（拒绝，因会让已有用户配置失效）、固定默认端口（拒绝，因引入端口冲突运维成本）、保留 `localStorage` 双写（拒绝，因两处真源必然漂移）。

### 2. ADR 0004 顶部补交叉引用

- 在 `docs/adr/0004-workspace-prompt-template-config.md` 增加一句指向 ADR 0009 的补充说明，正文结论不改。

### 3. GLOSSARY 补术语

- 新增「界面偏好」：主题与三档字号，全局一份，磁盘为唯一真源，不随工作区或端口变化。
- 新增「面板数据目录」：面板写入用户可写状态的目录；默认 `.data`，Antigravity 为 `${PLUGIN_DATA}`，可由 `MATT_PANEL_DATA_DIR` 覆盖。
- 新增「数据目录回退链」或在该条目内说明 `MATT_PANEL_DATA_DIR` > 显式目录 > `.data`。

## 验收标准

- [ ] `docs/adr/0009-panel-data-directory.md` 存在，段序符合仓内体例，且明确写出三条被拒备选方案及理由。
- [ ] ADR 0004 有一句指向 0009 的交叉引用，其余内容不变。
- [ ] GLOSSARY 新增条目措辞不含实现细节（不写文件名、不写代码路径以外的机制），并与既有「插件数据目录」条目互不矛盾。
- [ ] 文档不与代码实际行为冲突（`.data`、优先级、Antigravity 路径均可对照实现核对）。

## Comments

### agent — 2026-12-12T17:51:01.279Z

已完成并合入集成分支 `integration/panel-data-dir`（提交 cc95b14 / 合并 6655dc2）。

- 新增 `docs/adr/0009-panel-data-directory.md`：段序为 状态 / 背景 / 决策 / 影响 / 备选方案；记录不迁移旧数据、偏好全局一份、不固定端口、`.data` 自带 `*` 忽略规则、Antigravity 仍走 `${PLUGIN_DATA}`；备选方案含三条必写拒绝理由（用户级目录、固定端口、`localStorage` 双写）另加两条。
- `docs/adr/0004-…md` 顶部新增指向 ADR 0009 的交叉引用，正文结论未改。
- `GLOSSARY.md` 新增「面板数据目录」与「界面偏好」，并补「插件数据目录」的互指。
- 附带发现：ADR 0006 决策 1/5 关于 `localStorage` 与原有路径的描述已被本次改动取代；按不越权原则未修改 0006，而是在 ADR 0009 的「影响」段点名两处失效表述。

