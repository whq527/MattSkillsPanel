# 给 index.json 加字段会牵动哪些代码与测试

Type: research
Status: resolved

## Question

要在 `index.json` 每项上加 `invocation`（可能还有 `effective`），先摸清从文件到屏幕这一路的耦合点：

- `loadSkillCatalog` 现在把每项裁成 `{ name, command, summary }`；加字段要在哪里透传，会不会被这个裁剪悄悄丢掉。
- 面板列表渲染在哪个模块（`client.js` / `panel-service.mjs` / `extension.mjs` 各自职责），要显示一枚徽章得改哪几处；有没有现成的徽章/标签样式可复用（`styles.css`）。
- 详情页（`GET /api/skills/<name>/<lang>`、`skill-detail-render.test.mjs`）与列表页是否共用同一份技能对象。
- 测试面：`tests/skills.test.mjs` 对目录结构的断言、`tests/antigravity-plugin-build.test.mjs` 对发布产物的断言。
- 有没有第二处也在读 `skills/index.json`（`scripts/sync-antigravity-plugin.mjs`、antigravity-plugin 目录）。

产出：一张"加一个字段要动 N 个文件"的清单，外加现有可复用样式与测试必须同步改的位置。

## Answer

研究笔记：[research/04-schema-coupling.md](../research/04-schema-coupling.md)

**必改 5 处**（数据 + 生产代码 + 测试）：

| 文件 | 改动 |
|---|---|
| `skills/index.json` | 27 项各加 `invocation`（及可能的 `effective`） |
| `skills.mjs:44` | 该行重建对象 `{ name, command, summary }`，**字段在这里被裁掉**，必须显式透传 + 补校验 |
| `client.js:871-874` | `renderSkillList` 是列表 DOM 的唯一生成点，徽章挂这里 |
| `styles.css:1168-1178` | `.skill-row` 三列网格需容纳徽章；窄屏覆盖在 `:1740-1741` |
| `tests/markdown-server.test.mjs:1300` | `Object.keys(skill).sort()` 精确三键断言，**加字段必红** |

**可选 4 处**：详情页透传（`skills.mjs:123` + `client.js:2600/2625`）、`index.html:395`、`markdown-server.test.mjs:1426`、`skills.test.mjs:15`。

**可直接复用的样式**：`.status-chip` + `.tone-*`（`styles.css:1386-1404`，最适合两态），另有 `.type-chip`、`.number-chip`、`.filter-chip`、`.browser-item-badge`、`.card-badges`。

**其他事实**：生产代码只有 `skills.mjs:13` 一处在读 `index.json`；构建脚本 `build-antigravity-plugin.mjs:352` 是字节级拷贝，新字段自动进产物但**不校验合法性**；详情页与列表页**不共用同一对象**，所以徽章要显示两处就得改两处。
