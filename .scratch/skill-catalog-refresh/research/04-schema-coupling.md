# 研究：新增字段的耦合面

针对票据 `04-schema-coupling.md`：给 `skills/index.json` 每项加 `invocation`（可能还有 `effective`），从 JSON 到浏览器屏幕一共有几处需要动。

## 结论先说

- **数据字段在 `skills.mjs:44` 被重建对象裁掉**，今天的 `loadSkillCatalog` 返回 `{ name, command, summary }`，未声明的键静默丢失——这是唯一"会悄悄吃掉新字段"的地方。
- **列表渲染只有一处**：`client.js:867-888` 的 `renderSkillList`，DOM 结构在 JS 里生成，`index.html` 只有一个空 `<ul id="skill-list">`。
- **详情页与列表页共用同一个 catalog 对象**：`client.js:2625` 用它开详情、`skills.mjs:99-103` 再按名回查；但详情响应体是 `skills.mjs:123` 另起的一份，`markdown-server.test.mjs:1426` 对该形状做精确断言。
- **两条传输通道（HTTP 与 MCP App）都不校验输出形状**，字段只要从 `skills.mjs` 出去就能到达屏幕（`mcp-server.mjs:36-46`、`mcp-apps.mjs:236-245`）。
- **有现成徽章样式可复用**：`.status-chip` + `.tone-*`（`styles.css:1386-1404`）、`.filter-chip`（`styles.css:934`）、`.browser-item-badge`（`styles.css:786`）。
- **必须同步改的测试只有一处硬断言**：`tests/markdown-server.test.mjs:1300` 用 `Object.keys(skill).sort()` 精确比对三个键。

## 数据流总览

```
skills/index.json
  └─ skills.mjs:33-45  loadSkillCatalog   ← 对象在这里被重建（裁剪点）
       ├─ panel-service.mjs:1227  listSkills  →  server.mjs:163  GET /api/skills
       │                          →  http-host-adapter.mjs:265  →  client.js:2527
       │                          →  mcp-apps.mjs:683  panel_list_skills  →  mcp-app-host-adapter.mjs:624
       │                          →  client.js:867  renderSkillList  →  #skill-list
       └─ skills.mjs:91-124  loadSkillBody（详情，另一份对象）
            ├─ panel-service.mjs:1234  getSkillDetail  →  server.mjs:166-178  GET /api/skills/<name>/<lang>
            └─ client.js:2588  loadSkillDetailLanguage  →  #skill-detail-body / #skill-detail-toc
```

## 1. `loadSkillCatalog` 的裁剪点

`.github/extensions/matt-local-panel/skills.mjs`

- `skills.mjs:33` 起 `parsed.skills.map((entry, index) => { ... })` 逐项校验。
- `skills.mjs:34-39` 只校验 `name`（`SKILL_NAME_PATTERN` 在 `skills.mjs:8`），`skills.mjs:40-43` 只校验 `summary`。**没有任何"未知键报错"路径**，多余键现在被静默忽略——所以加字段不会让现有加载报错，但也读不到。
- `skills.mjs:44`：`return { name, command: `/${name}`, summary: summary.trim() };` —— **裁剪发生在这里**。要透传必须在此显式列出新键（并在此处或上方补校验，比如 `invocation` ∈ `manual|auto`，非法值抛错，与本文件"缺说明即报错"的风格一致）。
- `skills.mjs:123`：`return { name, command, lang, body, headings }` —— 详情响应体同样是一份新对象；若详情页也要显示徽章，需同样透传。

补充事实：`skills/index.json` 里每项当前只有 `name` 与 `summary` 两个键（`skills/index.json:3-6`），`command` 是运行时由 `skills.mjs:44` 派生的，磁盘上不存在该字段。新字段应写成 `"invocation": "manual"` 这类**磁盘键 + 运行时派生 command** 的混合形态，与现状不一致点需注意。

## 2. 浏览器侧渲染链路与徽章落点

各模块职责（均为实测）：

| 模块 | 职责 | 与技能列表的关系 |
| --- | --- | --- |
| `.github/extensions/matt-local-panel/extension.mjs` | VS Code Copilot Canvas 扩展入口，按 instanceId 起 `createPanelServer`（`extension.mjs:24-33`） | 不碰技能渲染 |
| `.github/extensions/matt-local-panel/http-entry.mjs` | 独立 HTTP 模式的启动壳，`startPanel(createHttpHostAdapter())`（`http-entry.mjs:2-4`） | 不碰技能渲染 |
| `.github/extensions/matt-local-panel/server.mjs` | 只读 HTTP 门面：路由 + 静态资源（`server.mjs:159-192`） | 透传 `service.listSkills()`（`:164`） |
| `.github/extensions/matt-local-panel/panel-service.mjs` | 唯一业务层，包 `loadSkillCatalog` / `loadSkillBody`（`:1227-1240`） | 透传，不裁剪 |
| `.github/extensions/matt-local-panel/client.js` | **浏览器侧全部 DOM 生成**：`renderSkillList`（`:867-888`）、`openSkillView`（`:2502-2539`）、`openSkillDetail`（`:2622-2638`） | 唯一渲染点 |
| `.github/extensions/matt-local-panel/index.html` | 静态骨架：工具栏按钮 `:70-71`、`#skill-view` `:380-389`、`#skill-list` 空 `<ul>` `:389`、`#skill-detail` `:392-411` | 只有容器，无行模板 |

要显示一枚徽章，改这几处：

1. `client.js:871-874`：`item.append(makeElement('span','skill-command',...), makeElement('span','skill-summary',...))` —— 在这里插入第三个 `span`（如 `makeElement('span','skill-badge', ...)`），或把徽章塞进 `skill-command` 所在列。
2. `client.js:843-848` `makeElement(tag, className, text)` 只支持单一 className 字符串；多类名需传 `'status-chip tone-active'` 之类的拼接串，或改用 `classList`。
3. `client.js:876-884` 的 `skill-actions` 是第三列，徽章不要混进去（那是 `flex: none` 的操作区）。
4. `styles.css:1168-1178` `.skill-row` 是 `grid-template-columns: minmax(0,220px) minmax(0,1fr) auto;` 三列；加第四列要同步改这里，以及 `styles.css:1740-1741` 的窄屏覆盖（`grid-template-columns: minmax(0,1fr) auto`）。
5. 详情页若也显示：`client.js:2625` `activeSkillDetail = { name, command, lang: null }` 需带上新字段（或 `client.js:2600` 的 spread 里补），并在 `index.html:395-396` 的 `.skill-detail-title` 旁加一个静态容器。

不需要动 `index.html` 的列表结构——列表项不是模板，全部由 JS 生成；也不需要动 `http-host-adapter.mjs:265` / `mcp-app-host-adapter.mjs:624`，它们原样转发 JSON。

`client.js:2529-2532` 的计数文案（`随扩展提供的 ${result.skills.length} 个…`）若要做"手动/自动"分栏统计，是第二处要改的文本。

## 3. 可复用的徽章 / 标签样式

`styles.css` 里现成可用（按贴合度排序）：

| 类名 | 位置 | 形态 |
| --- | --- | --- |
| `.status-chip` + `.tone-complete/-active/-ready/-open/-attention/-neutral` | `styles.css:1386-1404` | 圆角药丸、带边框与底色，6 档语义色——**最贴合"手动/自动"两态**（如 `tone-active`=自动、`tone-neutral`=手动） |
| `.type-chip` / `.recognition-chip` / `.label-chip` / `.blocked-chip` / `.number-chip` | `styles.css:1386-1397`、`:1405-1411` | 与 `.status-chip` 共用一条基础规则（`styles.css:1386`），只换色；`.number-chip` 是等宽字体强调 |
| `.filter-chip` | `styles.css:934-961` | 可交互药丸（含 `[aria-pressed="true"]`），仅适合做成可点的筛选钮 |
| `.browser-item-badge` | `styles.css:786-792` | 纯静态小徽章，`--accent` 前景色 |
| `.recent-workspace-badge` | `styles.css:231-239` | 无边框淡底徽章，最小号 |
| `.hit-chip` | `styles.css:1564` | 搜索命中高亮色，语义不符，不建议借用 |
| `.card-badges` | `styles.css:1383` | 只是 `flex` 容器，可复用作徽章组 |

注意：`.status-chip` 系列的 `font-size` 走 `var(--card-label-font-size)`（`styles.css:1395`），在技能行里可能偏小/偏大，实际取值需确认；若要独立字号，建议新增 `.skill-badge` 并在 `styles.css:1184` 附近追加，而不是覆盖全局 chip。

## 4. 详情页路由与对象共用

- 路由实现：`server.mjs:166-178`，正则 `/^\/api\/skills\/([^/]+)\/([^/]+)$/`，`decodeURIComponent` 后调 `service.getSkillDetail(name, lang)`。列表路由在 `server.mjs:163-165`。
- 业务实现：`panel-service.mjs:1234-1240`（404 语义，异常一律包成 `RequestError(404, …)`）；`panel-service.mjs:1227-1233` 是列表。
- 运输层：`http-host-adapter.mjs:265-266`；MCP App 侧 `mcp-apps.mjs:699-718` → `mcp-app-host-adapter.mjs:625`。
- **是否共用同一份对象**：不是同一份。
  - 列表页用 `loadSkillCatalog` 的产物（`skills.mjs:44`）。
  - 详情页用 `loadSkillBody` 的产物（`skills.mjs:123`），内部虽在 `skills.mjs:99-103` 重新读了 catalog 并按名 `find`，但只取 `name`/`command` 用于拼错误信息与返回值，**不把 catalog 项整体带出**。
  - 浏览器侧 `client.js:2625` 只从列表项拷 `name`/`command` 进 `activeSkillDetail`，`client.js:2600` 切换语言时也只回填 `command`。
  - 因此"详情页显示徽章"要**两处都改**：`skills.mjs:123` 透传 + `client.js:2625/2600` 携带；只改 `skills.mjs:44` 详情页拿不到该字段。

## 5. 测试面：逐条列出会因新增字段失败的断言

### `tests/markdown-server.test.mjs`（**必改，且是唯一硬失败**）

- `:1300` `assert.deepEqual(Object.keys(skill).sort(), ['command','name','summary'], skill.name)` —— 列表响应每项多一个键即失败。必须改成包含新键的集合，或改成"包含"式断言。
- `:1302-1303` `summary` 含 CJK 且 `length <= 60` —— 不直接受新字段影响，但若把 `effective` 之类文本塞进 summary 会踩线。
- `:1418` `assert.equal(catalog.skills.length, 27)` —— 与字段无关，字段增删不影响；仅提醒技能数被两处（`:90`、`:1418`、`MATT_SKILL_NAMES` `:1284-1290`）写死。
- `:1426` `assert.deepEqual(Object.keys(detail).sort(), ['body','command','headings','lang','name'])` —— **只有**在详情响应体也加字段时失败；只改列表不触发。
- `:1442` `Object.keys(heading).sort()` —— 不涉及。
- `:1366-1367` `assert.match(styles, /\.skill-command\s*\{/…)` —— 只要不删旧类名就不失败；新增徽章样式建议在此补一条断言（非必须）。
- `:1511-1518` 对 `renderSkillList` 内联字符串做正则匹配（`makeElement('button','skill-detail-open','详情')` 等）—— 在 `:871-874` 插新节点不会破坏这些正则，但改动这几行的写法会。

### `tests/skills.test.mjs`

- `:9-18` `makeCatalog` 写出的目录每项只有 `{ name, summary }`（`:15`）。**若**在 `skills.mjs:44` 附近把 `invocation` 设为必填且无默认值，本文件全部用例会因"缺少字段"报错。设为可选 + 默认值则不失败。
- `:80` `assert.equal(english.command, '/demo')` —— 不受影响（断言的是 command 派生）。
- 本文件**不 import `loadSkillCatalog`**（`:7` 只取 `headingsFrom, isSkillLanguage, loadSkillBody, stripFrontmatter`），所以没有对列表项形状的精确断言；但它直接 `readFile('skills/index.json')` 三处（`:105`、`:138`、`:165`），新增键只要不破坏 `skills` 数组即可。

### `tests/antigravity-plugin-build.test.mjs`

- `:189-191` 只断言 `server/skills/index.json` 与中英文 `implement.md` **存在且非空** —— 加字段不失败。
- `:280` `skillsRes.result.structuredContent.skills.length > 0` —— 只查长度，不失败。
- `:184` 断言产物根目录无 `skills/` —— 与新字段无关。
- 结论：该文件**不必改**；但若在 `build-antigravity-plugin.mjs` 里加 schema 校验（见第 6 节），需同步此文件。

### `tests/skill-detail-render.test.mjs`

- `:90` `assert.equal(catalog.skills.length, 27)` —— 不失败。
- `:92-111` 遍历 `catalog.skills` 取 `name` 渲染正文，断言 `dataset.skillHeading` 与 `detail.headings` —— 与新字段无关。
- 该文件只测 Markdown 正文渲染，**不必改**；但若详情头新增徽章 DOM，本文件不会覆盖（它用 `FakeElement` 只跑 `renderMarkdown`，`slice('makeElement','promptTemplateIsDirty')` 在 `:66`，新函数若落在该切片区间外则不受影响）。

### `tests/docs-endpoint.test.mjs`

- 全文 `grep -c skill` = **0**，与技能目录零交集，**不会失败**。

### 其他顺带发现的断言（票据未列，但同属这一路）

- `tests/panel-service.test.mjs:198-200`：只断言 `skills.skills.length > 0` 与能取详情，不失败。
- `tests/host-adapter.test.mjs:550-554`：同样只查长度，不失败。

## 6. 是否还有第二处读 `skills/index.json`

| 位置 | 是否读文件 | 说明 |
| --- | --- | --- |
| `.github/extensions/matt-local-panel/skills.mjs:13` | **是**（唯一解析点） | `path.join(directory, 'skills/index.json')` |
| `.github/extensions/matt-local-panel/panel-service.mjs:1229` | 间接 | 只经 `loadSkillCatalog`；`skillDirectory` 默认安装目录（`:595`），`:629` 断言非空目录 |
| `.github/extensions/matt-local-panel/mcp-apps.mjs:683-698` | 否 | `panel_list_skills` 只调 `service.listSkills()`，`parameters.additionalProperties:false` 约束的是**入参**，不约束输出 |
| `.github/extensions/matt-local-panel/mcp-server.mjs:36-46` | 否 | `rawToolResult` 原样透传 `structuredContent`，无输出 schema 校验 |
| `scripts/build-antigravity-plugin.mjs:245` | 只 `stat` | 只检查 `server/skills/index.json` 非空 |
| `scripts/build-antigravity-plugin.mjs:350-352` | **是（字节级拷贝）** | `copyReadOnlySkillCatalog` 用 `fs.copyFile` 原样复制，不解析 → 新字段自动进产物；`:421-425` 调用点 |
| `scripts/sync-antigravity-plugin.mjs` | 否 | 只 `import` 上面的 build/verify（`:6-15`），无 `index.json` 字面量 |
| `antigravity-plugin/`（源模板） | 否 | 只有 `README.md`、`assets/`、`mcp_config.json`、`plugin.json`、`rules/`，无 `skills/` |
| `tests/skills.test.mjs:105,138,165`、`tests/skill-detail-render.test.mjs:89`、`tests/markdown-server.test.mjs:1457` | **是（测试直读）** | 直接 `JSON.parse(readFile(...))`，新增键不影响 |

结论：**生产代码只有 `skills.mjs` 一处解析**；构建脚本按字节拷贝，所以"加了字段但产物里丢了"不会发生。反过来说，构建侧也不会帮你校验字段合法性。

## 清单：加一个字段要动 N 个文件

N = **5 个必须**（含数据文件本身）+ 4 个视范围可选。

| # | 文件 | 改动类型 | 是否必须 |
| --- | --- | --- | --- |
| 1 | `.github/extensions/matt-local-panel/skills/index.json` | 数据：27 项逐条加 `invocation`（+ 可选 `effective`） | **必须** |
| 2 | `.github/extensions/matt-local-panel/skills.mjs:44` | 代码：对象重建时显式透传新键；`:40-43` 旁补取值校验（枚举/布尔） | **必须**（否则字段被裁剪丢弃） |
| 3 | `.github/extensions/matt-local-panel/client.js:871-874` | 代码：`renderSkillList` 插入徽章节点（第 2 节第 1 条） | **必须**（不渲染就等于没加） |
| 4 | `.github/extensions/matt-local-panel/styles.css:1168-1178`（+ `:1740-1741`） | 样式：`.skill-row` 加列 / 新增 `.skill-badge`（或直接复用 `.status-chip`） | **必须**（除非只用现成 chip 类名，则仅需确认字号） |
| 5 | `.github/extensions/matt-local-panel/tests/markdown-server.test.mjs:1300` | 测试：改精确键集合断言 | **必须**（当前会硬失败） |
| 6 | `.github/extensions/matt-local-panel/skills.mjs:123` + `client.js:2600,2625` | 代码：详情响应体与 `activeSkillDetail` 携带新字段 | 可选（仅当详情页也显示徽章） |
| 7 | `.github/extensions/matt-local-panel/index.html:395-396` | 结构：详情标题旁加静态徽章容器 | 可选（同 6） |
| 8 | `.github/extensions/matt-local-panel/tests/markdown-server.test.mjs:1426` | 测试：详情键集合断言 | 可选（做 6 就变成必须） |
| 9 | `.github/extensions/matt-local-panel/tests/skills.test.mjs:15` | 测试：`makeCatalog` 补字段 | 可选（仅在 `invocation` 设为必填时变成必须） |
| 10 | `docs/adr/0005-bundled-skill-catalog.md:3`、`GLOSSARY.md:92-93` | 文档：目前只写"名称、斜杠命令与中文短说明" | 可选（但按仓库 ADR 习惯，目录语义扩展应补记） |

`tests/antigravity-plugin-build.test.mjs`、`tests/skill-detail-render.test.mjs`、`tests/docs-endpoint.test.mjs`：**无需改动**（理由见第 5 节逐条）。

## 假设与未决

- 假设 `invocation` 缺失时给默认值（如 `manual`），以便 `tests/skills.test.mjs` 的临时目录与任何第三方 index 继续可用；若决定设为必填，清单第 9 项升级为必须，并应给出与 `skills.mjs:40-43` 同风格的明确报错文案。
- `effective: boolean` 语义未在票据中定义（"可用/已生效"？）；它是否需要与 `invocation` 联动（如 `auto` 才可能 `effective`）不属本调研范围，需回到 `map.md` 的领域定义。
- 未查：`.scratch/matt-skill-catalog/spec.md:85` 等历史规格也描述了三字段形态，属过期文档，本次未纳入改动面。
