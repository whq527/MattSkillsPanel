# 技能看板对齐原版（27 篇 eng+prod）

Label: `wayfinder:map`
Status: closed
Updated: 2026-12-07 00:01:22

## Destination

面板里的 27 篇 Matt 技能（上游 `engineering` + `productivity` 两桶的合并集）在三个维度上对齐到「安装目录此刻的内容」：英文快照逐字等于源、中文译文可追溯到它对齐的那一版英文、`index.json` 补齐主动/被动（及可用的生效）标记。同时留下**一份项目内 skill 文档**，让任意新会话照它走一遍就能完成"更新 + 翻译"，不需要重新推演规则。

走完这张图 = 规则钉死、刷新动作可交给新会话执行；**不是**在本图内把 27 篇重译完。

## Notes

- 源（用户已自行更新到最新）：`C:/Users/whq52/com.ai-toolbox/skills/<name>/SKILL.md`。这是执行用的安装副本，用户会**手动、偶尔**刷新；本图不建自动跟踪。
- 参考事实（只读，不追）：`D:/git/github/skills/skills` 是上游原仓库，`engineering/` 20 篇 + `productivity/` 7 篇 = 27 篇，恰好等于面板现有范围，**当前无缺项**。刷新时会读它一次做一致性确认（见票 03），仍不跟踪版本。
- 实际生效的子集（2026-12-06 22:41 实测）：`C:/Users/whq52/.gemini/config/skills` 29 项 = 27 篇 Matt 全集 + `find-skills`、`git-commit-push`；同一时刻 `~/.copilot/skills` 30 项、安装目录 57 项。**这三个数会随用户动作变化，别当基线**——正因如此，本机是否安装只能运行时探测，不能存（见 Decisions）。
- 主动/被动判据来自上游 frontmatter：`disable-model-invocation: true` → 只能人喊 `/name`（主动）；无该字段 → 模型可按 description 自行触发（被动）。早期统计的 24/15 基于当时 39 个已安装技能，安装目录现为 57 项，**比例会漂，判据本身仍以 frontmatter 为准**。
- 必须在意的既有约束：ADR-0005（目录随扩展发布、不读用户级技能目录内容、不联网、不自动同步上游；口径已由 ADR-0007 收窄）、ADR-0002（格式保真）。
- 会话规矩：本图每会话最多解一张票（research 票除外）；claim 靠 `Status: claimed`。

### 已定的口径（建图前 grill 拍板，不再重开）

- **范围** = 上游 `engineering` + `productivity` 合并集，**27 篇**。不补 `in-progress/`、不补 `misc/`、不补 `perfect-docs`。现面板范围本就等于该集合，无缺项。
- **源** = 安装目录 `C:/Users/whq52/com.ai-toolbox/skills`，用户手动偶尔刷新；**不做**上游自动跟踪。
- **英文** = 直接以源文覆盖（27 篇可安全覆盖，纯度由票 05 认定）；**中文** = 逐篇重译，并记录它对齐的那一版（方案由票 06 定）。
- **标记** = `invocation`（主动/被动，源 frontmatter 派生，进 `index.json`，随发布走）+ `effective`（本机是否安装，**运行时探测、可未知、不落盘、不进产物**，实现见 Decisions）；**两枚徽章都只做在列表页**，不做分组、不做筛选。
- **污染** = `skills/en/to-tickets.md` 第 79-80 行 `**Updated:**` 删除。
- **交付物** = 项目内**一份刷新 skill 文档**，供新会话照做"更新 + 翻译"；**本图不重译正文**。

## Decisions so far

- [快照与目录之间现有哪些可用的版本指纹锚点](../skill-catalog-refresh/issues/01-version-fingerprints.md)：frontmatter 加字段对展示零影响但**没有消费者**（项目无 YAML 解析器）；`index.json` 未知键被静默忽略且不透出；独立 `manifest.json` 会被构建白名单吞掉；只有"新增技能条目"才红测试。任何"记在哪"的方案都必须同时补消费者。
- [给 index.json 加字段会牵动哪些代码与测试](../skill-catalog-refresh/issues/04-schema-coupling.md)：加一枚徽章**必改 5 处**（`index.json`、`skills.mjs:44` 的裁剪、`client.js:871` 的列表渲染、`styles.css:1168`、`markdown-server.test.mjs:1300` 的三键断言），可复用 `.status-chip` + `.tone-*`；详情页与列表**不共用对象**，两处都显示就得改两处。
- [「本机是否启用」标记与 ADR-0005 的冲突](../skill-catalog-refresh/issues/02-effective-badge-vs-adr.md)：做，但只做**运行时探测 + 未知态**；事实不落盘、不进产物、不缓存。目录来源三级（显式 env / `--plugin-ui` 宿主默认 `~/.gemini/config/skills` / 其余未知）；响应走信封 `environment.installed`，per-row 三键不变；`installed === null` 即不渲染徽章。票面「10 条没启用」已被实测推翻（当时 27/27 全在），故构建期快照与本地手填两种存法出局。
- [译文基线记在哪一层](../skill-catalog-refresh/issues/06-translation-baseline-choice.md)：每篇 `zh/<name>.md` 的 frontmatter 记 `aligned-en-sha` = `sha256(LF 归一化后的 en 全文)`；消费者只有一条测试断言（存在 + 相等），无白名单、无 UI、不改 `index.json`、不改构建脚本（frontmatter 随 `*.md` 自动进产物，manifest 则会被白名单吞掉）。「13 篇落后」属 en↔源那层，与 zh↔en 无关（27 对全部同批提交），故回填即绿。顺带证实 ADR-0005:9 的「逐字核对」对 zh 本就失实（0/27 逐字相同，键集 27/27 一致）。
- [刷新 skill 的形态、位置与执行边界](../skill-catalog-refresh/issues/03-refresh-skill-form.md)：一份 `.github/skills/refresh-skill-catalog/SKILL.md`（`disable-model-invocation: true`）+ `AGENTS.md` 一行指针，不写进 `skills/en|zh`（构建会抛错）；**两份目录运行时由用户给出、不落盘**——安装副本 = 唯一写入源，原仓库 = 只读确认源，两处不一致即停手；可写仅 `skills/en|zh/*.md` 与 `index.json`（只动 `invocation`，当前 16 主动 / 11 被动）；验收三硬（代码块逐字、标题序列、`aligned-en-sha`）两软（术语、行文）；失败三档（停手 = 输入不可信／不提交 = 输出不合格／可继续 = 只进报告）。实测：安装副本与原仓库 27/27 字节一致，`en` 与安装副本 **13 篇不同**。
- [快照纯度核查并清掉 to-tickets 的污染行](../skill-catalog-refresh/issues/05-snapshot-purity.md)：**27 篇全部可覆盖**，判据是「git 里除 `a1b92ca` 外无本地提交」，不是「与源逐字相同」；13 篇差异 = 12 篇纯上游漂移 + `to-tickets` 的 `ed758a8` 本地注入，后者已整篇用源覆盖（提交 `287d8f5`，覆盖后与源 `sha256` 相等）。**刷新不必人工逐篇看 diff**，跑 `git log --format=%h -- <file> | grep -v a1b92ca` 即可；「逐字相同」按工作区字节判（源与工作区均 CRLF，`git show` 是 LF，直接比会误报 27 篇全不同）。
- [写 ADR-0007 并收窄 ADR-0005 的运行时读取口径](../skill-catalog-refresh/issues/07-adr-0007-environment-facts.md)：新增 `docs/adr/0007-environment-facts-vs-content-facts.md`（`# 7. 环境事实与内容事实分离（补充 ADR 0005）`），把**内容事实**（27 篇正文 + `index.json`，只来自仓库、不联网、不自动同步）与**环境事实**（本机是否安装：运行时 `readdir` 只取目录名、失败即未知、不落盘、不进产物、不作正文来源）分开命名；ADR-0005 只收窄一句 + 加一行交叉引用，diff 4 行，「不联网」「不自动同步」原样保留。**票面前提有误**：0005 是早期散文体，没有 `状态/背景/决策/影响`，故 0007 结构照 0001/0003/0006（含 `备选方案`）。**「未提交」已过时**：两份文件随 `c3eaa5a` 一并提交，核对时 `git status` 已无这两处。
- [尾账收口：ADR 归属、译文增量、发布字段校验、第三方技能文案与 summary 判据](../skill-catalog-refresh/issues/08-loose-ends.md)：①**新增 ADR-0008**「技能快照的源 = 安装副本 + 人工刷新（补充 0005）」——唯一写入源是安装副本、原仓库仅只读确认、人工触发不联网、两份路径运行时给出不落盘、不一致即停手；ADR-0005 只改 `:9`（「逐字」→「同一组字段」+ `aligned-en-sha`，实测 zh 逐字 0/27）与 `:11`（补「并更新 `aligned-en-sha`」）。②译文**篇级整篇重译**，不引入段落增量（三道硬判据要求整篇自洽；允许拿旧译当底稿）。③构建期补**最小校验**（27 项、名称唯一、`summary` 非空、`invocation ∈ {manual, auto}`），不复用运行时 loader。④第三方技能（`find-skills`、`git-commit-push`）**彻底不提**，不计数不点名。⑤`summary` 仍为人工：刷新只列「待人工复核」。零代码改动，全部转入实施切片。

## 核对与交接

- **第一轮核对（2026-12-06 23:40 前后）**：票 01–07 全部 `resolved` 且各有 `## Answer`，与上面的 Decisions so far 一一对应，**没有漏答的票**。但 7/7 只说明「票解完了」，不说明「地图清了」——当时 Not yet specified 还挂着 5 条真口子，故当场**未判通过**，也没关图。
- **5 条口子已收口**：收成一张票 [尾账收口：ADR 归属、译文增量、发布字段校验、第三方技能文案与 summary 判据](../skill-catalog-refresh/issues/08-loose-ends.md)（grilling，已 resolved，见上末条）。合并理由：全是一句话口径，一轮问完即可；按「一票一问」拆 5 张要多跑 4 轮会话，收益为零。
- **状态更正**：票 07 正文尾句「两份文件均未提交」已过时——`docs/adr/0007-…md` 与收窄后的 `0005` 随 `c3eaa5a` 提交（提交信息：「新增 ADR-0007 环境事实与内容事实分离并收窄 ADR-0005 运行时读取口径」）；核对时 `git status` 无这两处残留。
- **不属于决策、只属实施切片**（不进路线，随施工走）：27 篇回填 `aligned-en-sha` + 两条新断言 + ADR-0008 正文与 ADR-0005 两句 + 构建期最小校验及其测试 + 刷新 skill 正文 + `effective` 探测与两枚徽章 + `skills.mjs:2` 注释改口径。
- **工作区现状**：`.scratch/skill-catalog-refresh/` 与 `.scratch/skill-catalog-alignment/` 两个目录均未被跟踪（`git status` 显示 `??`）；另有两处与本图无关的改动（`.gitignore`、`.scratch/project-docs-view/issues/05-htm…md`）。提交时机由用户定，本图不碰 git。
- **第二轮核对（票 08 resolved 后）**：**8/8 全部 resolved、无未决决策、Not yet specified 已清空 → 判通过**。
- **`/to-spec`：已生成**——`.scratch/skill-catalog-alignment/spec.md`（label `ready-for-agent`；规格票不带编号，按路径引用）。测试接缝已与用户对齐：S1 接口 / S2 文件内容 / S3 列表渲染 / S4 构建，全部落在既有测试文件里。
- **`/to-tickets`：已完成，拆成 7 张实施票**（目录 `.scratch/skill-catalog-alignment/issues/`）：`01` 译文基线落地（无前置）、`02` 英文快照对齐安装副本（← 01）、`03` 主动/被动落地（无前置）、`04` 本机已装落地（← 03）、`05` 发布构建期最小校验（← 03）、`06` 规则文档（← 01）、`07` 刷新 skill（← 01、03）。当前 frontier = `01` 与 `03`。
- **拆票时发现的规格自相矛盾**：规格原写「行对象仍三键」，与「列表要显示主动/被动徽章」冲突（三键无处放 `invocation`）。已改为四键（内容事实进行、环境事实走信封），并同步进 `03`、`04` 的验收标准。
- **本图状态：关闭（`Status: closed`）**。两个交接均已完成，后续施工在实施票里推进，不再回本图。

## Comments

### wayfinder — 2026-12-06T16:01:22.878Z

**收尾（2026-12-06 23:56）：本图关闭。**

**结论**：八张票全部 resolved，无未决口径，地图清。核心规则：内容事实随发布走（英逐字、中记基线、清单记主动/被动），环境事实只在请求时算且失败即未知；ADR-0008 钉住「源 = 安装副本 + 人工刷新」。

**交接结果**：
1. `/to-spec` → `.scratch/skill-catalog-alignment/spec.md`（ready-for-agent，四条接缝已与用户对齐）。
2. `/to-tickets` → 7 张实施票（`01` 译文基线、`02` 英文快照对齐、`03` 主动/被动、`04` 本机已装、`05` 构建校验、`06` 规则文档、`07` 刷新 skill），依赖边 02←01、04←03、05←03、06←01、07←01+03。

**拆票时纠正了规格自身一处矛盾**：行对象原写三键，徽章无处可放 → 改为四键，并已同步进 03、04 的验收标准。

**下一次打开这里时应该知道的**：本图不再是工作面，去实施票里推进；frontier 是 `01` 与 `03`。两个 `.scratch` 目录仍未被 git 跟踪。

