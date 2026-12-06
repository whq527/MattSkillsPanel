# 刷新 skill 的形态、位置与执行边界

Type: grilling
Status: resolved
Updated: 2026-12-06 23:18:14

## Question

用户要的不是一个 `sync.mjs` 脚本，而是**一份项目内的 skill 文档**：新会话读它，就能替用户完成"更新快照 + 翻译"。要钉住的是它的边界，否则新会话会自由发挥。

- **放哪**：项目现在没有 `.claude/skills/`，也没有 `.github/skills/`；`/skills` 这个词在面板里专指随扩展发布的目录。放哪个路径既能被 agent 发现、又不会和发布产物混淆？
- **读什么源**：只读安装目录，还是允许在上游与安装目录不一致时报警？用户说偶尔手动更新，那 skill 遇到"安装目录落后上游"该停还是继续。
- **写什么白名单**：`skills/en/*.md`、`skills/zh/*.md`、`skills/index.json` 三个可写，其余一律不动——是否还要加"不许改正文结构"的限制。
- **翻译的验收判据**：代码块与命令逐字相同、标题层级与数量一致、术语跟 `GLOSSARY.md`、frontmatter 保留但展示时剥离。这些是硬要求还是建议。
- **失败判据**：源文件缺失、条数不等于 27、某篇 en 与 zh 标题数不一致时，skill 该报错并停手，还是尽力而为。

依赖票 06 定下的基线方案，才能写清"每篇要记哪一行"。

## Answer

**决定：刷新流程是一份项目内 skill —— `.github/skills/refresh-skill-catalog/SKILL.md`（`disable-model-invocation: true`），`AGENTS.md` 里加一行指针；每次运行由用户给出两份目录（安装副本 + 原仓库），只用安装副本写快照、用原仓库做一致性确认；只写 3 类文件；验收 3 条硬判据；失败分 3 档；路径与基线都不落盘。**

### 1. 位置：一处正文 + 一行指针

- **正文唯一住处**：`.github/skills/refresh-skill-catalog/SKILL.md`。`.github/skills/` 是 VS Code Copilot、Copilot CLI、Codex 集成都认的项目级技能位置（且认任意深度的 `.github/skills`），覆盖面最广；`.claude/skills/` 只有 Claude 认。
- **发现路径补一条**：`AGENTS.md` 的 `### Agent skills` 段下新增 `### 技能目录刷新` → 「见 `.github/skills/refresh-skill-catalog/SKILL.md`」。只靠 skills 目录不够——WorkBuddy 这类宿主不加载 `.github/skills`，只注入 `AGENTS.md`，缺这行就等于不存在。
- **不能放进 `skills/en|zh`**：`scripts/build-antigravity-plugin.mjs` 的 `copyReadOnlySkillCatalog` 见到 `SKILL.md` 直接抛错（"只读技能快照中不允许出现工作流定义文件"）。这条把诱人的坏选项物理排除了。
- **接受一个代价**：面板「文档」视图不纳管 `.github/skills`（`project-docs.mjs` 只纳 `AGENTS.md`、`docs/agents`、`docs/adr`、`docs/**`）。它是流程，不是项目文档，不强行塞进去。
- **命名 `refresh-skill-catalog`**：`GLOSSARY.md` 已把「技能目录」钉死为面板那份随扩展发布的清单；而「技能」在本机还指安装目录的 57 项。用 `refresh-skills` 必然制造歧义。
- **`disable-model-invocation: true`**：这是整篇覆盖 27 个文件的动作，不许按 description 被模型自动加载。

### 2. 两份目录：谁是写入源，谁是确认源

- **安装副本 = 唯一写入源**。快照对齐的目标是它，不是原仓库。
- **原仓库 = 只读确认源**。用来判断「安装副本此刻是否还是原仓库的忠实副本」，不做上游跟踪：不联网、不调度、不比对版本号。
- **两处不一致 → 停手**，列出差异篇清单交人判断。**不按原仓库覆盖**（会静默回滚用户对安装副本的故意修改），**不降级为警告后照写**（会产出"可能过时的快照"还附一句免责）。
- **查找顺序写死**：`engineering/<name>/SKILL.md` → `productivity/<name>/SKILL.md`，命中即止。不许去 `in-progress/`、`misc/`、`deprecated/` 补位——那等于悄悄扩范围。

**实测基线（2026-12-06 23:1x，两处与快照三方比对）**：

- 原仓库 `D:/git/github/skills/skills` 分桶：`engineering` 20 篇 + `productivity` 7 篇 = 27，另有 `in-progress` 9、`misc` 4、`deprecated` 0；27 篇全部可定位，与其余三桶**同名冲突 0**。
- 安装目录与原仓库：**27/27 字节完全一致** —— 用户那次手动刷新是干净的。
- `skills/en` 与安装目录：**13 篇不同** —— 债在快照这一层，不在源这一层。

这组数说明两目录设计不是安心剂而是必需品：只看安装目录，永远分不清「13 篇差异」是快照欠债还是有人手改过源。

### 3. 目录怎么拿到：运行时问，不落盘

- 两个路径**都由用户在运行时给出**，不写默认值、不扫候选位置、不写进仓库。
- frontmatter 用 `argument-hint: "[installed-skills-dir] [upstream-repo-dir]"` 把两个位置标在命令后面。
- **同一会话内**可复用已给出的值；**跨会话不记忆**。
- 任一为空或不可读 → 停手。
- 为什么不给建议值：默认值会变成事实。最典型的错是把 `~/.copilot/skills`（只含 30 项）当成安装目录填进去，然后「27 篇里只找到 12 篇」——这种错最难被发现，因为它看起来像「源确实变了」。

### 4. 写白名单

**可写，仅三处：**

| 文件 | 允许的动作 |
| --- | --- |
| `skills/en/<name>.md` | 整篇等于安装副本的 `SKILL.md`，逐字，**不做任何手工修补** |
| `skills/zh/<name>.md` | 重译正文 + 补/改 `aligned-en-sha` 一行 |
| `skills/index.json` | 只动 `invocation`；键集、顺序、缩进不变 |

**绝对不碰**：`skills.mjs`、`tests/`、`scripts/`、`docs/adr/`、`GLOSSARY.md`、`package.json`、`antigravity-plugin/`（发布产物要重新 `build:plugin`，不是手改）。

- **en 不许人工润色**：en 一旦被改过就不再是快照，`aligned-en-sha` 也随之失效。
- **`invocation` 归刷新流程派生**：`disable-model-invocation: true` → 主动（只能人喊）；无该字段 → 被动（模型可自行触发）。当前实测 **16 主动 / 11 被动**。理由：图的目的地就要求 `index.json` 补齐这枚标记，而刷新是唯一会定期碰这份清单的流程；留给人工手填，三个月后必然与源对不上。
- **`summary` 保持人工**：它是中文短标签，源里没有对应字段可派生。
- **`invocation` 在 UI 落地前只是等待消费者的字段**：票 01 实测 `index.json` 的未知键被静默忽略、不透出、不报错，所以先写字段不会破坏现有渲染。
- **"不许改正文结构"定为机检硬判据**：zh 的标题层级序列必须逐位等于 en 的序列。实测今天 27/27 成立，加断言零成本。

### 5. 验收：三条硬，两条软

**硬（测试把关，红了不许收尾）：**

1. 代码块与命令逐字相同 —— `tests/skills.test.mjs:136` 已有，不重复实现。
2. 标题层级序列一致 —— 新增断言。
3. `frontmatter` 键集与源一致，且 `aligned-en-sha` 存在、等于 `sha256(LF 归一化后的 en 全文)` —— 票 06 的新增断言。

**软（人工复核，不阻断）：**

- 术语按 `GLOSSARY.md` 的写法（「技能目录」「探索地图」「任务票」之类不许自创同义词）。
- 行文通顺、不逐句硬译。

**不是新判据的一条**：票面写的「frontmatter 保留但展示时剥离」——`stripFrontmatter` 已经在做，这里只意味着一件事：zh 重译后不许丢键，已被硬判据 3 覆盖。

### 6. 失败：三档，别混

- **停手**（一个字节都不写，报错退出）：任一份目录不存在/不可读；27 篇里任一篇在两处找不到 `SKILL.md`；任一篇源缺 `name`/`description`；`index.json` 的 27 个名字与两处对不上（缺项或多项）；**安装副本与原仓库字节不一致**。
- **不提交**（可继续改，但不许收尾、不许 `build:plugin`、不许 commit）：三条硬判据任一红。
- **可继续**（只进报告，不阻断）：原仓库其余三桶另有技能（忽略）；安装目录另有 30 个非 Matt 技能（忽略）；某篇译文「准确但不优雅」（记一条人工待办）。

分界只有一句：**停手 = 输入不可信，不提交 = 输出不合格**。揉成一档就会上演「测试红了，但我先把这三个文件改了再说」。

**这个 skill 不碰 git**：`add`/`commit` 由人决定。

### 7. `aligned-en-sha` 怎么写

正文内嵌一条可直接复制的 node 命令（读 en 全文 → LF 归一化 → sha256 → 改写 zh frontmatter 那一行），**不新增 `scripts/` 文件**。票 06 留的二选一在此收口：`scripts/` 已在白名单外，且「顺手加个脚本」一旦开口就会变成每次刷新都有的可选动作。

### 8. 流程骨架（顺序不能反）

1. **问**：两目录由用户给出；空或不可读即停。
2. **确认**：27 篇在两处齐全、两处字节一致、`index.json` 名单与两处一致——否则停手并列差异清单。
3. **覆盖 en**：整篇等于安装副本，逐字。
4. **重译 zh**：正文重译 + `aligned-en-sha`。
5. **派生 `index.json` 的 `invocation`**：`summary` 不动。
6. **跑 `npm run test:panel` 到绿**；红了不进第 7 步。
7. **报告**：本次刷新篇数（en 与安装副本不同的那 13 篇的量）+ 人工待办（术语与行文复核）。

### 9. 本票不做什么 / 交给谁

- 不写 `SKILL.md` 正文、不改 `AGENTS.md`、不动 27 篇、不加测试 —— 都是实施切片，属 map「尚未明确」里的那块，不进本票。
- 票 05 负责 en↔源那 13 篇的纯度核查与 `to-tickets.md` 的污染行；本票只认「13 篇」这个数，不处理它们。
- 票 07 的 ADR-0007 宜补一条：**刷新流程的两份目录由用户运行时给出、不落盘**——它与 `effective` 同属「环境事实不进仓库」的口径。
