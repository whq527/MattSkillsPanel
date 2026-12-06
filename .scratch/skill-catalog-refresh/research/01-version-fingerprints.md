# 研究：版本指纹锚点

对应票据 `.scratch/skill-catalog-refresh/issues/01-version-fingerprints.md`。本笔记只记录事实，不做选型结论。

- 范围：`.github/extensions/matt-local-panel/`（`skills.mjs`、`panel-service.mjs`、`server.mjs`、`client.js`、`tests/`）、`scripts/`、`antigravity-plugin/`、`docs/adr/`。
- 方法：读源码定位每处判断点，再用 Node 直接执行**同一份源码里的纯函数/函数片段**验证行为（`stripFrontmatter`、`headingsFrom`、`loadSkillCatalog`、`copyReadOnlySkillCatalog`），全程只读，未改动仓库任何文件；探针目录一律建在 `os.tmpdir()`。
- 本文里「会红」指 `npm run test:panel`（`package.json:9`，`node --test .github/extensions/matt-local-panel/tests/*.test.mjs`）失败。

## 事实速览

| 问题 | 事实 | 依据 |
| --- | --- | --- |
| zh frontmatter 加自定义字段，展示/导航是否受影响 | 不受影响。剥离后的 body 与 headings 与加字段前逐字相同 | `skills.mjs:9,54-56,118`；实测 A/B |
| `FRONTMATTER` 正则能否容纳额外字段 | 能，任意多行、任意键名；但字段块内出现**独占一行的 `---`** 会提前闭合，把剩余 frontmatter 泄漏进正文 | `skills.mjs:9`；实测 D |
| `index.json` 未知字段 | 静默忽略：不校验键集，且 `skills.mjs:44` 重建对象时裁掉 | `skills.mjs:28-45`；实测 |
| 有没有「多余键报错」路径 | 没有。报错只有 5 类：非 JSON、`skills` 非非空数组、`name` 非法、重名、`summary` 空 | `skills.mjs:23-43` |
| 现有测试对文件数量/条数的硬断言 | 两处 `=== 27`，一处名称全集，多处形状精确比对 | 见第 4 节 |
| 构建是否整体复制 `skills/` | 不是。白名单复制：`index.json` + `en|zh/*.md` | `build-antigravity-plugin.mjs:350-367`；实测 |
| 新增 `skills/manifest.json` 会漏进产物吗 | 会被静默丢弃，且构建期校验不报错 | 同上 + `:239-252` |

## 1. 现状：三份文件的真实形态

### 1.1 27×2 篇正文

实测（对 `skills/en/*.md` 与 `skills/zh/*.md` 逐文件读文本）：

| 语言 | 文件数 | 有 frontmatter | 含 BOM | 换行符 |
| --- | --- | --- | --- | --- |
| `en` | 27 | 27 | 0 | 全部 CRLF |
| `zh` | 27 | 27 | 0 | 全部 CRLF |

两目录文件名集合完全一致（`diff <(ls en) <(ls zh)` 无输出）。

frontmatter 键分布（两语言相同）：

| 键 | 出现篇数 | 说明 |
| --- | --- | --- |
| `name` | 27 | 与文件名一致，如 `name: implement` |
| `description` | 27 | 中文/英文一句话说明 |
| `disable-model-invocation` | 16 | 布尔 |
| `argument-hint` | 2 | — |
| `metadata` | 1 | **嵌套多行块**，仅在 `zh/pr.md:4-10` 与 `en/pr.md` 中 |

`zh/pr.md:4-10` 原文：

```yaml
metadata:
  credits:
    skill: show-me
    author: Dex Horthy
    organisation: Humanlayer
    url: "https://github.com/humanlayer/skills/blob/main/plugins/show-me/skills/show-me/SKILL.md"
```

这是一条重要既有事实：**多行、嵌套的 frontmatter 已经存在于随包发布的文件里，并且当前全套测试是通过的**——说明「frontmatter 里塞结构化元数据」这件事本身不是新地基。

### 1.2 `skills/index.json`

- 3695 字节，顶层只有 `skills` 一个键（无 `revision`/`version` 之类）。
- 27 个条目，条目键集合恰好 `{name, summary}`（`command` 是运行时派生，磁盘上不存在）。
- 解析与校验在 `skills.mjs:12-47`。

### 1.3 消费者链路（谁会把指纹送到屏幕）

```
skills/index.json
  └─ skills.mjs:33-45 loadSkillCatalog（对象在此重建，未知键被裁）
       ├─ panel-service.mjs:1227-1232 listSkills → { skills: await loadSkillCatalog(...) }
       │    ├─ server.mjs:163 GET /api/skills
       │    │    → http-host-adapter.mjs:265 → client.js:867 renderSkillList
       │    └─ mcp-apps.mjs:684 panel_list_skills → mcp-app-host-adapter.mjs:624
       └─ skills.mjs:91-124 loadSkillBody（另起一份对象，`skills.mjs:123`）
            ├─ panel-service.mjs:1234-1239 getSkillDetail
            ├─ server.mjs:166-168 GET /api/skills/<name>/<lang>
            └─ client.js:2588 loadSkillDetailLanguage → client.js:2573-2574 renderSkillDetailBody(result)
                 （客户端只读 `result.body`、`result.headings`、`result.command`、`result.lang`）
```

## 2. `stripFrontmatter` 的行为边界

### 2.1 正则与调用点

```
skills.mjs:9   const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;
skills.mjs:54  export function stripFrontmatter(markdown) {
skills.mjs:55    return String(markdown ?? '').replace(FRONTMATTER, '');
```

- 只匹配**字符串开头**的 frontmatter（`^`，无 `m` 标志），非贪婪到第一个「行首 `---`」。
- 允许 `\r\n` 或 `\n`，允许闭合行尾带空格/制表符，闭合行之后必须有换行或文件结束。
- 调用点三处：`skills.mjs:118`（`loadSkillBody` 里 `stripFrontmatter(contents).trim()` 得到展示正文）、`skills.mjs:72`（`headingsFrom` 内部再剥一次，作用于已剥过的 body，幂等无副作用）、`skills.mjs:123`（返回 `headings: headingsFrom(body)`）。
- 展示正文 = 剥离后 `trim()`（`:118`）；空正文直接报错（`:119-121`）。章节导航 = `headingsFrom(body)`（`:123`），`slugify` 在 `:58-65`，标题正则 `:78`。

### 2.2 实测 A：加顶层自定义字段

对 `skills/zh/implement.md` 插入 `aligned-en-sha: 3f2a9c1b7d4e5f60718293a4b5c6d7e8f9012345`：

```
frontmatter 增加字段后 body 相同: true
标题列表相同: true
body 首行: "把用户在规格说明或工单里描述的工作实现出来。"
```

即：**展示内容与章节导航完全不受影响**，首行仍是正文 H1 之后的第一段。

### 2.3 实测 B：换行符混用

源文件是 CRLF。分别验证「CRLF 新增字段」与「CRLF 文件里插入 LF 写的新字段」：

```
CRLF 加字段 body 不变: true
CRLF 文件混入 LF 字段 body 不变: true
```

因为 `\r?` 是可选的，混写不会让闭合行失配。

### 2.4 实测 C（风险 1）：未闭合 frontmatter

```
输入 '---\nname: x\n'  →  stripFrontmatter 返回 '---\nname: x\n'
```

不匹配时**原样返回**，于是 `---` 与 `name:` 都会进入 body。此时 `loadSkillBody` 不会报错（body 非空），但 `markdown-server.test.mjs:1431`（`doesNotMatch(body.trimStart(), /^---/)`）与 `:1432`（`doesNotMatch(body, /^name:\s/m)`）会红。这是「字段写坏」唯一会被现有测试抓到的信号。

### 2.5 实测 D（风险 2）：字段块内出现独占一行的 `---`

构造 `note: |` 块标量、块内某行就是 `---`：

```
body 首行: ["b","name: implement","description: \"按照一份规格说明或一组工单…\""]
```

正则把块内那行 `---` 当成闭合，剩余 frontmatter 全部泄漏进正文——同样由 `:1432` 兜住（body 里出现 `name:` 行）。

结论性事实：只要**不写出单独成行的 `---`**，任意键名/任意多行值都能被容纳；写错时由 `:1431`/`:1432` 发现。

### 2.6 BOM

`FRONTMATTER` 的 `^` 要求 `---` 位于字符串第 0 位，若文件带 UTF-8 BOM，匹配失败 → frontmatter 不被剥离。现状 54 个文件均无 BOM；ADR 0002 明确读入记录 BOM 并原样还原，所以新增指纹的工具若复用既有写入路径不会引入 BOM，但「手工用某些编辑器另存」会。

### 2.7 与约束文档的张力

`docs/adr/0005-bundled-skill-catalog.md:9`：

> 完整说明另存两份原文快照，`skills/zh/<name>.md` 与 `skills/en/<name>.md`，同样随扩展发布。两份都保留原始 `SKILL.md` 的 frontmatter，展示时剥离，只呈现正文，因此原文能被逐字核对。

同一 ADR `:3` 固定「27 个技能」。这是事实层面的约束：在 zh 快照 frontmatter 里加字段，等于让「原文快照」不再是上游 frontmatter 的逐字副本（正文仍逐字）；这条需要与该 ADR 的措辞对齐才算自洽——但技术上没有任何代码或测试阻止它。

`docs/adr/0002-format-fidelity.md` 只在票据/规格类对象上谈「只改已有写法、不引入另一种写法」，未提及 skill 快照，不构成约束。

## 3. `index.json` 校验：未知字段被忽略

### 3.1 代码事实

- `skills.mjs:28-30`：只要求 `parsed` 是对象、`parsed.skills` 是非空数组。**不检查顶层未知键**。
- `skills.mjs:33-45`：逐项只读 `entry?.name`（`:34-37`，`SKILL_NAME_PATTERN` 在 `:8`）与 `entry?.summary`（`:40-43`）。**没有任何「未知键报错」分支**。
- `skills.mjs:44`：`return { name, command: `/${name}`, summary: summary.trim() };` —— 未声明的键在这里被裁掉。

报错路径穷举（`skills.mjs`）：`:19` 读文件失败、`:26` 非 JSON、`:29` 缺非空 `skills`、`:36` 名称非法、`:38` 重名、`:42` 缺中文说明。

### 3.2 实测

把 `index.json` 复制到临时目录并注入 `{"revision":"abc123"}` 顶层键 + 首项 `"aligned-en-sha":"deadbeef"`、`"extra":1`：

```
未知顶层键 + 未知条目键 加载成功: 27
第 1 项键集: command,name,summary
返回值里是否含任意指纹: false
无 skills 数组时的报错: 技能目录 skills/index.json 格式无效：缺少非空 skills 数组。
```

推论事实：**任何写在 `index.json` 的指纹都不会到达客户端**，因为 `panel-service.mjs:1229` 直接返回 `loadSkillCatalog` 的结果、`server.mjs:163` 原样转发；而 `markdown-server.test.mjs:1300` 又要求每个条目键集**恰好**是 `['command','name','summary']`，所以「透传新键」这条路一旦走，就必须同步改这条断言。

## 4. 硬断言清单

### 4.1 与「加字段 / 加文件」直接相关的硬断言

| 文件:行 | 断言原文（要点） | 加什么会红 |
| --- | --- | --- |
| `tests/markdown-server.test.mjs:1284-1290` | `MATT_SKILL_NAMES` 写死 27 个技能名 | 在 `index.json` 新增一项技能即红 |
| `tests/markdown-server.test.mjs:1298` | `deepEqual(body.skills.map(s=>s.name).sort(), [...MATT_SKILL_NAMES].sort())` | 同上；删除/改名也红 |
| `tests/markdown-server.test.mjs:1300` | `deepEqual(Object.keys(skill).sort(), ['command','name','summary'])` | `/api/skills` 条目多出任何键即红（**约束的是响应形状，不是 `index.json` 磁盘键**；磁盘键已被 `skills.mjs:44` 裁掉，所以只改磁盘不红） |
| `tests/markdown-server.test.mjs:1418` | `assert.equal(catalog.skills.length, 27)` | 新增/删除技能条目即红 |
| `tests/markdown-server.test.mjs:1426` | `deepEqual(Object.keys(detail).sort(), ['body','command','headings','lang','name'])` | `loadSkillBody`（`skills.mjs:123`）返回值多出任何键即红 |
| `tests/markdown-server.test.mjs:1431` | `doesNotMatch(detail.body.trimStart(), /^---/)` | frontmatter 写坏（未闭合/BOM）即红 |
| `tests/markdown-server.test.mjs:1432` | `doesNotMatch(detail.body, /^name:\s/m)` | 同上；`---` 提前闭合也会红 |
| `tests/markdown-server.test.mjs:1438` | `equal(zh.headings.length, en.headings.length)` | 只在 zh 增删可见小节即红（**frontmatter 字段不产生标题，不受影响**） |
| `tests/markdown-server.test.mjs:1442` | `deepEqual(Object.keys(heading).sort(), ['id','level','text'])` | 给标题对象加字段即红 |
| `tests/skill-detail-render.test.mjs:90` | `assert.equal(catalog.skills.length, 27)` | 新增/删除技能条目即红 |
| `tests/skill-detail-render.test.mjs:100` | `deepEqual(anchors, detail.headings.map(h=>h.id))` | 服务端与渲染器标题不一致即红 |
| `tests/skills.test.mjs:121-122` | 章节数 == 正文（代码块外）标题数 | 正文里写不经 `headingsFrom` 识别的标题即红 |
| `tests/skills.test.mjs:158` | `deepEqual(blocks(zh.body), blocks(en.body))` | 中英代码块不逐字一致即红（若把指纹写成可见的代码块/围栏块，等于要求英文侧也有同样一块） |

### 4.2 与构建产物相关的硬断言

| 文件:行 | 断言 | 备注 |
| --- | --- | --- |
| `tests/antigravity-plugin-build.test.mjs:184` | 产物里不得存在 `relative === 'skills'` 或以 `skills/` 开头的条目 | 只针对**产物根目录**；`server/skills/` 合法 |
| `tests/antigravity-plugin-build.test.mjs:189-191` | `server/skills/index.json`、`server/skills/zh/implement.md`、`server/skills/en/implement.md` 存在 | 只查存在，不查数量 |
| `tests/antigravity-plugin-build.test.mjs:180-186` | 产物树扫描：无 `node_modules`、无 `tests`、无黑名单文件名 | 新增 `server/skills/manifest.json` 不在黑名单（`build-antigravity-plugin.mjs:38-54`） |
| `tests/antigravity-plugin-build.test.mjs:364-387` | 构建前后 `EXTENSION_SOURCE_DIR` 与 `antigravity-plugin/` 文件清单必须完全相同 | 只要构建不往源目录写文件，新增源文件不影响（前后都含它） |
| `tests/antigravity-plugin-build.test.mjs:279-280` | `skillsRes.result.structuredContent.skills.length > 0` | 不查精确条数 |
| `tests/mcp-apps-server.test.mjs:869-870` | `deepEqual(mcpSkills.structuredContent, httpSkills.body)` | 两通道同源，同时变则仍通过 |

### 4.3 明确「不涉及」的测试

- `tests/docs-endpoint.test.mjs:37-70`、`:86-108` 全部围绕工作区 `.scratch/` 文档（`spec.md`、`overview.md`、`docs/agents/*.yaml`）的列出/读取/打开与跨域拒绝，不读取 `skills/` 任何文件，与本次改动无关。
- 没有任何测试枚举 `skills/` 目录的文件清单或文件数：`tests/*` 里唯一的递归目录枚举是 `antigravity-plugin-build.test.mjs:42-50` 的 `listAllPaths`，用于存在性/禁项，不比对数量。
- `tests/skills.test.mjs:20-31` 只固定「只剥开头一段、保留正文里分隔线、无 frontmatter 时原样返回」三条语义，不约束字段内容。

## 5. 构建与发布链路：`skills/` 是白名单复制

### 5.1 复制函数

```
scripts/build-antigravity-plugin.mjs:350  async function copyReadOnlySkillCatalog(sourceSkillDir, targetSkillDir) {
:352    await fs.copyFile(path.join(sourceSkillDir, 'index.json'), ... 'index.json');   // 只此一个根文件
:354-356  for (const lang of ['zh','en']) { ... }
:358    const entries = await fs.readdir(srcLangDir, { withFileTypes: true });
:360    if (!entry.isFile() || !entry.name.endsWith('.md')) continue;                    // 只收 .md
:361-363  if (entry.name.toUpperCase() === 'SKILL.MD') throw ...
:364    await fs.copyFile(...)
```

即：**只有 `index.json` 与两语言目录下的 `*.md` 会被带走**；根目录其它文件、语言目录里的非 `.md` 文件全部静默跳过（不报错）。

### 5.2 实测（用真实源码片段执行，`node_modules` 未安装、无法跑完整 build）

把 `:350-367` 的函数体原样抽出、注入 `fs`/`path` 执行，源目录放入 `index.json`、`manifest.json`、`REVISIONS.txt`、`zh/a.md`、`zh/notes.txt`：

```
复制后产物文件: index.json | zh\a.md
```

→ `manifest.json`、`REVISIONS.txt`、`zh/notes.txt` **全部不会进入发布产物**。

### 5.3 构建期校验不会发现缺失

`scripts/build-antigravity-plugin.mjs:239-252` 的必需文件清单只含 `server/skills/index.json`（`:245`）。若某指纹文件被要求存在却被复制函数跳过，**构建仍然成功**（`verifyBuiltPluginDirectory` 通过），失败只会推迟到运行时读取。

同时 `:267-269` 只禁止**产物根**出现 `skills/` 目录，`:270-272` 只禁止 `FORBIDDEN_PLUGIN_FILES`（`:38-54`）里的文件名——都不影响 `server/skills/manifest.json` 之类的额外文件。

### 5.4 其它脚本

- `scripts/sync-antigravity-plugin.mjs:86-127` `mirrorDirectory` 是**整目录镜像**（无白名单，删除目标侧多余文件），`:142-149` 先 build 再 mirror。所以发布到 `~/.gemini/...` 的内容完全继承构建产物，不会额外增加或过滤文件。
- `scripts/build-mcp-app.mjs` **完全不涉及 `skills/`**（该文件里无任何 `skills`/`SKILL` 字样）：`app.html` 是单文件前端，技能目录由服务端进程在运行时从自身目录读。
- `antigravity-plugin/` 目录本身不含 `skills/` 副本（只有 `assets/`、`rules/`、`plugin.json`、`mcp_config.json`、`README.md`；见 `build-antigravity-plugin.mjs:58-64` 的 `PLUGIN_STATIC_FILES`）。

### 5.5 环境限制

`node_modules` 不存在（`esbuild` 缺失），`npm run build:plugin` / 相关构建测试在本机无法实跑：

```
Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'esbuild' imported from ...build-mcp-app.mjs
```

因此 5.2 采用「执行真实源码片段」的等价验证；第 4 节构建断言为源码阅读结果，非实跑结果。

## 6. 技术可行的指纹方案（逐条：放哪 / 谁消费 / 会不会破断言）

下面每条都标注「破断言」的具体位置；未列出的断言均不受影响。

### A. 每篇 frontmatter 内嵌字段

**A1 — `zh/<name>.md` frontmatter 顶层加 `aligned-en-sha: <hex>`**

- 放哪：`skills/zh/<name>.md` 第 1 行 `---` 之后，与 `name:`/`description:` 同级。
- 现有消费者：**零**。仓库没有 YAML 解析器，`skills.mjs` 只有 `:9` 的剥离正则；要读取必须新写一个（哪怕是逐行 `^key:\s*(.+)$` 的宽松解析）。
- 破断言：**无**。实测 body 与 headings 逐字不变；`markdown-server.test.mjs:1431/1432` 仍通过（只要不写独占行的 `---`）；`:1438` 标题数与 en 仍相等。
- 附带代价（事实）：`docs/adr/0005-bundled-skill-catalog.md:9` 说两份快照「保留原始 `SKILL.md` 的 frontmatter … 原文能被逐字核对」，加字段后 frontmatter 不再逐字等同上游。
- 覆盖粒度：每篇独立，可表达「部分已对齐、部分未对齐」。

**A2 — 塞进既有 `metadata:` 嵌套块**

- 放哪：`zh/pr.md:4-10` 已示范的嵌套写法，其余 26 篇需新建 `metadata:` 块。
- 消费者：零；解析成本更高（需处理缩进层级），剥离开销不变。
- 破断言：**无**（与 A1 同理；`pr.md` 的既有嵌套块已证明多行块可被剥离）。
- 事实风险：缩进写错（例如把 `---` 缩进成 4 空格没问题，但写成 0 缩进单独一行就触发 2.5 的提前闭合）。

**A3 — 双语都写（`en` 记自身内容摘要，`zh` 记 `aligned-en-sha`）**

- 破断言：**无**；与 A1 相同，只是多改 27 个文件。
- 事实：`en` 侧字段没有任何消费者，仅作为人工核对锚点。

**A4（变体，需要注意）— 把指纹写成正文里的可见块**

- 会红：`skills.test.mjs:158`（中英代码块必须逐字一致；只在 zh 加围栏块即红）、`markdown-server.test.mjs:1438`（zh 多一个标题即红）、`skills.test.mjs:121-122`（若该块内含不被 `headingsFrom` 识别的伪标题）。

### B. 独立 manifest

**B1 — `skills/manifest.json`**

- 放哪：`skills/` 根目录，与 `index.json` 并列。
- 谁消费：目前无。且**默认不会进入发布产物**（`build-antigravity-plugin.mjs:350-367` 只复制 `index.json` + `*.md`，实测确认）。要生效必须改 `:352` 附近增加一次 `copyFile`（或把 manifest 并进 `index.json`）。
- 破断言：改之前 → **不破任何断言，但产物缺文件且 `verifyBuiltPluginDirectory:239-252` 不报错**（静默失败）。改之后 → 仍**不破任何断言**：`:184` 只禁产物根 `skills/`，`:189-191` 只查存在性，`:364-387` 对比源目录自身快照，`FORBIDDEN_PLUGIN_FILES:38-54` 不含 `manifest.json`。
- 覆盖粒度：可表达每篇对齐状态（`{name: {alignedEnSha}}`），但需要新增读取路径（`loadSkillCatalog`/`loadSkillBody` 都不读它）。

**B2 — `skills/revisions/<name>.json` 或 `zh/<name>.en-sha` 旁挂文件**

- 同样被 `:360`（只收 `.md`）与 `:352`（只收 `index.json`）丢弃，结论同 B1：不改构建即静默不入产物。

### C. 目录级单一 revision

**C1 — `index.json` 顶层加 `revision`**

- 放哪：`skills/index.json` 顶层，与 `skills` 并列。
- 谁消费：`skills.mjs:28-30` 不检查顶层未知键，`:44` 只重建条目 → 磁盘可存、**加载器完全忽略**；`panel-service.mjs:1229` 只返回 `{ skills }`，所以**客户端拿不到**。要透出必须改返回结构。
- 破断言：仅存磁盘 → **无**（实测加载成功）；一旦改成 `{ skills, revision }` 返回，`markdown-server.test.mjs:1296-1298` 只读 `body.skills`，**不会红**；`mcp-apps-server.test.mjs:869-870` 的两通道同源 `deepEqual` 也不会红。也就是说**这条路上没有断言保护，也没有断言阻挡**。
- 粒度事实：单一值无法回答「某一篇 zh 对齐的是哪一版 en」。

**C2 — 复用 `antigravity-plugin/plugin.json:4` 的 `version`**

- 放哪：已有字段，无需新增。
- 谁消费：`build-antigravity-plugin.mjs:173` 校验 semver；产物 `plugin.json` 原样复制（`:58-64`、`:392-397`）。
- 破断言：**无**（不动即不变）。
- 粒度事实：整包版本，与 `skills/` 内容无自动绑定（改技能不必改 `version`，改 `version` 也不必动技能）；且 `extension.json:2` 的 `version: 1` 是另一套编号，两者不联动。

**C3 — 构建期计算目录摘要，写入产物 `server/skills/manifest.json`**

- 放哪：只在 staging 目录生成（`build-antigravity-plugin.mjs:422-425` 之后、`:428` 校验之前），仓库源目录不新增文件。
- 谁消费：需新增读取代码（运行时从自身目录读）。
- 破断言：新增产物文件**不破** `:184`（只禁根 `skills/`）、`:189-191`（只查存在）、`:180-186`（文件名不在黑名单）、`:364-387`（源目录未变）。
- 粒度事实：只描述「发布这一刻的包」，不描述仓库内 zh↔en 的对齐关系；若要按篇区分，需在产物 manifest 里写逐篇条目。

**C4 — 「目录级 = 每篇默认继承」**

- 放哪：不给单篇加字段，约定所有 zh 篇都对齐同一目录 revision。
- 事实限制：无法表达「部分篇已对齐、部分滞后」，而现状正是 27 篇逐一翻译、可分批更新（`docs/adr/0005-bundled-skill-catalog.md:10-11` 只要求「源说明更新时需同步更新中文」，未规定原子性）。

### 6.1 方案 × 断言 交叉表

| 方案 | 需改生产代码 | 需改构建脚本 | 会红的断言 |
| --- | --- | --- | --- |
| A1 / A2 / A3（frontmatter 字段） | 需新增读取器（否则无消费者） | 否 | 无 |
| A4（正文可见块） | 否 | 否 | `skills.test.mjs:158`、`markdown-server.test.mjs:1438` |
| B1 / B2（manifest / sidecar） | 需新增读取器 | **是**（否则不入产物） | 无（但会静默漏文件） |
| C1（`index.json` 顶层 revision） | 想被消费则需改 API | 否（`index.json` 已被复制） | 透出后仍无（`1300` 只管条目键集） |
| C2（`plugin.json` version） | 否 | 否 | 无 |
| C3（构建期生成产物 manifest） | 需新增读取器 | 是（新增生成步骤） | 无 |

## 7. 未验证 / 已知限制

- 未实跑 `npm run test:panel`（依赖未安装，见 5.5）。第 4 节断言为逐行源码阅读结果。
- 未评估基于 git 的锚点（如 blob sha）：本笔记未读 `.git`，也未在 `scripts/` 中发现任何 git 调用。
- 「谁消费」只覆盖生产代码与测试；`scripts/` 下三个脚本均**没有** zh↔en 比对/漂移校验逻辑（除 5.1 的复制白名单外无任何 `skills` 语义）。
- 指纹算法细节未展开，但仓库已有先例：`workspace.mjs:29-31` 的 `hashMarkdown`、`tools.mjs:24` 的 `digest`，均为「对整个 markdown 字符串取 utf8 sha256」，作用于票据/规格原文（含 frontmatter）。
- 未检查 macOS/Linux 下的换行差异（工作区 `core.autocrlf=true`，实测文件为 CRLF；`docs/adr/0002-format-fidelity.md` 记录了该前提）。

## 8. 复现要点

```bash
# 1) 验证 frontmatter 加字段不影响 body / headings
node --input-type=module -e "import {stripFrontmatter,headingsFrom} from './.github/extensions/matt-local-panel/skills.mjs'; ..."

# 2) 验证 index.json 未知字段被忽略并裁掉
node --input-type=module -e "import {loadSkillCatalog} from './.github/extensions/matt-local-panel/skills.mjs'; ..."

# 3) 验证复制白名单（抽出 build-antigravity-plugin.mjs:350-367 的函数体，用 new Function 注入 fs/path 执行）
```

三项探针的完整命令见本次会话；结果已在 2.2–2.5、3.2、5.2 抄录。
