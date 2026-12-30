# 01: 盘点模板、共享规则与固定上下文成本

Type: task
Status: done
Label: enhancement
Blocked by: —
Assignees: Codex
Updated: 2026-12-30 15:03:21

## 目标

找出每次点按钮都会发送的内容，区分固定开销、按需阅读和返回数据。

## 实施范围

从 .github/extensions/matt-local-panel/prompt-templates.defaults.json 追踪模板展开、宿主适配、用户覆盖、技能与 MCP 指令。对照 workflow-agents 的全局规则，列出重复项、唯一来源和缺失时的风险。只做盘点。

## 验收标准

给出全部内置模板的可复现展开长度、共享片段贡献、占位输入与版本。字符数和 Token 估算分开，记录普通修复及架构实施样例。标明哪些约束不能删，供后续优化使用。

关联 [主规格](../spec.md)。实施前按项目规则确认方案。

## 执行摘要

2026-12-30 已完成静态盘点和只读计量。31 个默认模板、7 个共享片段。普通修复与架构实施分别为 3,572、3,877 字符，共享内容均为 3,195 字符（89.4%、82.4%）。其中 sharedTools 占 1,615，ponytail 占 668。#02 可沿用两个样例；#08 要把新增必读内容和返回数据一起算。未改模板、用户配置、产品或全局规则。未编译、测试、实机点击、读取个人覆盖内容或测量模型账单，跨宿主实测留 #09。

### 版本和统计口径

- MattSkillsPanel 见主规格首票基线 `1bea5fcc79bb74d8317ccdc3e7d29c7fc4525282`，Node v22.23.4，默认集 v16，JSON 按 LF 的 SHA-256 为 `2022adefc749557f54d734b477731175d2104076758142554d3aeb65123e9991`。本次 Matt issue_list 报 0.7.8，仓内 codex-plugin/plugin.json 为 0.7.0，两者各自标识来源，不推断已部署资源相同。
- 单位为 JS UTF-16 码元（字符串 length，换行 LF）。原为 JSON 解码后模板。展开为 expandShared 后尚含参数。片为按出现顺序排列的片段编号，每位一个。贡献为替换进去的正文总长，展开减原才是扣除标记后的净增。固定为展开去掉参数标记，保留周围标点和换行。附加为预览填入的参数或 Git 拼接整段（含固定保护语）。预览 = 固定 + 附加。末列为假定所有技能均有指定路径时 Codex 相对预览增加的字符，未加进预览。
- 估 T 仅对预览按非 ASCII 每码元 1、ASCII 每 4 码元 1，合计向上取整。用于同口径粗估，汉字、路径、代码分词误差不定。全表各取一次共 81,419 字符，片段 53,128；不能据此推断日常频率。
- 片段编号、字符数 × 引用模板数：1 firstPrinciples 9×21，2 followUpSuggestions 400×9，3 requirementChanges 218×3，4 ponytail 668×3，5 investigation 194×9，6 sharedTools 1615×25，7 sessionTitle 285×16。v16 片段无嵌套。例：714326 对应标题、第一性原理、最小改动、需求变更、后续建议和工具。

|模板|原|展开|片|贡献|固定|附加|预览|估 T|Codex 增量|
|---|---:|---:|---|---:|---:|---:|---:|---:|---:|
|newWayfinder|556|2302|156|1818|2296|18|2314|1658|93|
|newSpec|311|2057|156|1818|2051|18|2069|1455|192|
|newBugWayfinder|1490|3236|156|1818|3230|18|3248|2393|93|
|setupRun|1041|2634|6|1615|2634|0|2634|1704|62|
|git.review|45|45|-|0|45|215|260|184|0|
|git.summary|34|34|-|0|34|165|199|165|0|
|git.commit|32|32|-|0|32|145|177|144|0|
|git.reviewCommit|47|47|-|0|47|199|246|179|0|
|tpl.diagnose|796|3174|71526|2503|3169|56|3225|2476|90|
|tpl.triage|1008|2846|716|1909|2831|80|2911|1957|44|
|tpl.takeover|898|2906|7156|2103|2901|56|2957|2156|134|
|tpl.supplement|869|2894|756|2094|2889|56|2945|2115|90|
|tpl.fix|475|3521|714326|3195|3516|56|3572|2750|141|
|tpl.grill|1247|3625|71526|2503|3620|56|3676|2657|145|
|tpl.research|216|2594|71526|2503|2589|56|2645|1952|46|
|tpl.prototype|430|2438|7156|2103|2433|56|2489|1808|93|
|tpl.implement|780|3826|714326|3195|3821|56|3877|3025|88|
|tpl.review|1210|3418|7126|2309|3413|56|3469|2518|132|
|tpl.route|1248|2824|16|1624|2819|56|2875|2093|190|
|specSupplement|1350|3747|71326|2527|3722|114|3836|2823|101|
|specSplit|1242|3080|716|1909|3070|112|3182|2141|48|
|specExecute|932|3419|7146|2577|3414|56|3470|2608|93|
|mapInspect|571|2409|716|1909|2379|130|2509|1728|47|
|mapExecute|1368|3576|7126|2309|3571|56|3627|2553|47|
|complete|4245|6191|126|2024|6166|114|6280|5017|101|
|tpl.handoff1|219|219|-|0|215|19|234|178|45|
|tpl.handoff2|223|206|1|9|194|94|288|168|45|
|fixate|863|2456|6|1615|2456|0|2456|1746|44|
|suggestionReview|1896|3489|6|1615|3489|0|3489|2694|46|
|checkup|1133|2726|6|1615|2726|0|2726|1988|45|
|mapToSpec|1659|3497|716|1909|3492|42|3534|2496|93|

### 复算方法

在基线的 `.github/extensions/matt-local-panel` 下用 Node ESM（PowerShell 可将代码放到单引号 here-string 后管给 `node --input-type=module`）。只读默认数据和纯预览函数，不加载会写回的配置。对比时保持输入及片段编号不变，若预览函数、片段顺序或 Git 样例变化须锁定此版输入并另列变化。

```js
import {readFileSync} from 'node:fs'
import {expandShared,buildForClipboard} from './prompts.mjs'
import {previewPromptTemplate} from './prompt-templates.mjs'
const p={...JSON.parse(readFileSync('prompt-templates.defaults.json','utf8')),overrides:{}}
const tok=s=>Math.ceil(s.replace(/[^\x00-\x7f]/g,'xxxx').length/4)
const ref=name=>({reference:'[$'+name+'](C:/example/.codex/skills/'+name+'/SKILL.md)'})
for(const [id,t] of Object.entries(p.templates)){
  const e=expandShared(t,p.shared), v=previewPromptTemplate(id,t,p)
  const groups=Array.from(t.matchAll(/\{\{shared:(\w+)\}\}/g),m=>m[1])
  const sum=groups.reduce((n,k)=>n+expandShared(p.shared[k],p.shared).length,0)
  const fixed=e.replace(/\{[A-Za-z][A-Za-z0-9]*\}/g,'').length
  const c=await buildForClipboard(p,ref,q=>q.transformPromptText?.(e)??e)
  console.log([id,t.length,e.length,groups.map(k=>Object.keys(p.shared).indexOf(k)+1).join('')||'-',sum,fixed,v.length-fixed,v.length,tok(v),c.length-e.length].join('|'))
}
```

输入来自 prompt-templates.mjs 的 previewPromptTemplate，overrides 为空。repo 为 `C:\example\project`，url 为 `C:/example/project/.scratch/example/issues/01-example.md`（mapToSpec 改用同特性 map.md），total=3、closed=1、n=01、title=示例探索地图、subIssue=`Type: task`、ts=20261124-100000-000、path=`.scratch/handoff/20261124-100000-000-example.md`、findings=`- 缺少可识别的 Type，无法确定归属父对象。`。Git 用 git-prompt-model.mjs 的 previewInput，工作树和执行目录均为 D:/worktrees/example，依次为 reviewFile（冲突 src/conflict.js，原 src/legacy/conflict.js）、summaryAll（含冲突）、commit（无冲突）、reviewCommit（0123456789abcdef0123456789abcdef01234567）。

预览用于横向比较。实际 actions.mjs 使用对象绝对路径、真实进度等，mapInspect 的 subIssue 是完整归属规则，complete 走已收齐子票的分支；不能把预览当作实际状态。每处参数按实际值长度替换，重复出现逐次算。Git 依目标、范围、路径、冲突、SHA 和读写边界重算。

### 点击后哪些内容进入上下文

1. **复制时**。client.js 的 prepareCopy 经 prompts.mjs 的 buildForClipboard 处理。action-templates.mjs 映射入口，actions.mjs 按归属、状态、类型和 bug 标签选择；未拆规格直接实施复用 tpl.implement。新建和初始化走 buildCopyPrompt，Git 走 git-prompt-model.mjs。prompt-overrides.mjs 对模板 ID 和 shared.名称分别优先取用户值，随后展开共享标记、转换技能引用、填动态值。缺片段、循环超限、缺必需参数会阻止生成。只复制所选正文，不自动附上整票、技能正文、diff 或所有模板。是否粘贴发送及聊天转义另计。
2. **用户覆盖**。prompt-templates.mjs 同版本校验 prompt-templates.json 的 overrides；版本不一致会备份并重置，格式错误可能拒绝加载。改共享片段会影响所有仍引用它的模板，覆盖整段也可能绕过新规则。#07 保护用户覆盖时须核对此重置路径，#08 不可只量编辑框原文。
3. **宿主差异**。HTTP 面板（VS Code/Copilot 等）及非 Codex MCP App 无 getSkillReference 时保留斜杠，包括 Antigravity 走该路径时。mcp-app-host-adapter.mjs 在 codex-plugin 模式才调用 panel_get_skill_reference，经 mcp-apps.mjs、panel-service.mjs 到 skills.mjs，依次查用户 .agents/skills 和 CODEX_HOME/skills（默认 .codex/skills）。首个独立技能名有文件则转 Markdown 链接，缺文件或同名后续引用用 $名，已有链接与动态路径不参与。全缺时 / 与 $ 等长；链接按实际路径计算，带空格或括号另包尖括号。链接本身不能保证技能已加载。
4. **会话指令与按需读取**。workflow-agents 的 source/rules/AGENTS.md（仓库 d8152b631ffa2b598e7010e5514dee6919a36b55）源文 1,214 字符，项目 AGENTS.md 1,511，antigravity-plugin/rules/AGENTS.md 1,638。mcp-server.mjs 仅 Codex 插件模式在初始化提供 CODEX_ISSUE_INSTRUCTIONS。宿主可能注入不同的规则、工具说明和 schema，源文长度不能直接相加冒充每次按钮成本。技能目录、引用、按需打开的 SKILL.md 分账。
5. **工具结果**。tools.mjs 的 issue_get 默认返回 markdown 和拆出的 body；includeBody:false 省去重复正文，仍给完整 Markdown。compact 列表、续页、issue_get_many 分段、写前读取与写后独立核实各计实际返回，重复读仍计。查询参数、回执、源码、日志和会话历史也会消耗上下文，模板长度无法覆盖这些变量。

### 普通修复与架构实施样例

固定同一预览路径，模拟根因已知的 bug 与首批 PCB 接入。只比较从复制到读入任务材料的选定文本，两个样例均假设各读一次 implement、tdd、issue-operations；全局指令视为已有。按 LF、各项单独估 T 后求和。下列 JSON 数组解析后各字符串为模拟返回的 markdown 字段，无尾换行，依次为独立修复票、架构票、父规格、直接后续票，不创建实际票。

```json
[
  "# 01: 修复空标题\n\nType: task\nStatus: ready-for-agent\nLabel: bug\nBlocked by: —\n\n标题为空时显示文件名，已有标题保持原样。",
  "# 01: 建立公共入口\n\nType: task\nStatus: ready-for-agent\nLabel: enhancement\nBlocked by: —\n\n统一注册入口，首批仅迁 PCB，旧入口继续可用。",
  "# 分批迁移\n\nStatus: ready-for-agent\n\nPCB、原理图和系统共用注册接口，全部迁完才移除旧入口。",
  "# 02: 迁移原理图\n\nType: task\nStatus: ready-for-agent\nBlocked by: 01\n\n复用公共注册接口。"
]
```

|项目|普通修复 字符 / 估 T|架构实施 字符 / 估 T|
|---|---:|---:|
|按钮正文 tpl.fix / tpl.implement|3572 / 2750|3877 / 3025|
|implement|692 / 173|692 / 173|
|tdd|3621 / 909|3621 / 909|
|issue-operations|4180 / 1045|4180 / 1045|
|返回正文|94 / 43|107+61+73 / 47+37+29|
|累计|12159 / 4920|12611 / 5265|

技能源分别为 E:/ai/matt/skills 的 a4351dd7ce7ab86cc94a183efb05abaccbae2470 下 skills/engineering/implement/SKILL.md、用户 .codex/skills/tdd/SKILL.md（LF SHA-256 5505d25bbaa8fc14a79e4d20163936958992a2995b7f1dd1d6197edc9ed722e0）、本仓 codex-plugin/skills/issue-operations/SKILL.md。以上是可替换的样例预算，非端到端实测。未含工具封装及上文列出的其他变量。根因不明才追加 diagnosing-bugs；若将按钮规则移到必读技能，比较时须在相应行补回。

### 规则来源、重叠和不可丢失的条件

|职责|来源与重叠|缺失风险及保留要求|
|---|---|---|
|实施授权|workflow-agents 全局规则负责确认、豁免、验证与提交权限、委派。ponytail 只补架构偏离和范围约束。上游 implement 另有自动跑测试、提交和审查指示|不可假定技能本身提供授权。遵从当前用户和仓库限制，先确认，编译测试、提交推送分别授权；宿主缺全局规则时须有可靠兜底|
|项目范围与改动|ponytail 在 fix、implement、specExecute 共享，TDD 技能补方法。调查片段与读现状有重合，另含笔记复用与提问前说明|保留上下游与架构一致、复用、范围、验收、测试、安全、无障碍、防丢失和错误处理。不能由当前调用数推断后续接口无用|
|任务流程|sessionTitle、firstPrinciples 属面板约定；具体场景独有诊断分流、认领、基线、父子关系、串行写规格和收口；requirementChanges、followUpSuggestions 区分生效决定与待决策建议|删场景规则可能重复认领、错写父级、把建议当授权或丢失原验收。保留相应触发条件和真实完成状态|
|票据读写|sharedTools 与项目 AGENTS、Antigravity 规则、Codex 初始化及 issue-operations 部分重复，覆盖程度不同。短版项目说明不覆盖全部批量和恢复语义|必须保留已确认绝对 root、工具发现与降级、扫描完整性、权限拆分、创建与指定复用、依赖顺序、独立批改、双指纹与唯一锚点、冲突重读合并、独立读回、Updated 自动维护|
|异常与恢复|sharedTools 明示原请求及写前基线、评论恰增一条、未知回执、撤销和来源同步；各宿主不保证加载完整技能|缺回执不能重放。保留已核实项，只补确定遗漏且仍获授权的项，有歧义暂停，先核实目标再分别授权并核实来源。只有能可靠取得等价规则时才可外移|
|Git 范围|git-prompt-model.mjs 在模板外拼接，独立于全局提交规则|保留目标、范围失效停止、只读与提交边界、不推送及不扩范围，不能仅按几十字任务正文判断成本|

## Todo 补充复核（2026-12-30）

保留上文首票基线。后续优化以本节覆盖变化项。工作区 HEAD `7a0a7c68df87ddd9219f83f0aa4820a77ccdaa40`，包含未提交的 mcp-server.mjs、Codex 技能和 Antigravity 规则。仅静态计量仓内源码和默认提示词，未读取个人覆盖或真实待办，未编译、测试、实机点击或验证部署。本会话 Matt 工具清单仅见 issue 系列，不能推断 Todo 工具已在宿主可用。

### 默认模板与讨论入口

默认集仍为 v16，LF SHA-256 `0671ab01c1bf7d30d2542b872f2b70a5953da248f7f69b9c6890113c88e15ec6`。沿用上文脚本和输入。todoDiscussion 插在 shared 首位，为保持原表编号，当前版本将编号表达式改为 `Object.keys(p.shared).indexOf(k)||8`。逐行核对 31 个模板，以下 3 行替换原表对应行，其余 28 行各列不变。预览各一次合计 82,221 字符（+802），逐行估 T 合计 60,162。原 7 个片段长度和直接引用数不变，贡献仍为 53,128。

|模板|原|展开|片|贡献|固定|附加|预览|估 T|Codex 增量|
|---|---:|---:|---|---:|---:|---:|---:|---:|---:|
|newWayfinder|622|2368|156|1818|2362|18|2380|1719|93|
|newSpec|377|2123|156|1818|2117|18|2135|1516|192|
|suggestionReview|2566|4159|6|1615|4159|0|4159|3205|46|

第 8 片 todoDiscussion 共 428 字符，模板直接引用 0 次。prompts.mjs 的 buildTodoDiscussionPrompt 在 newSpec 后拼两个 LF 和该片，再展开并追加材料。只在生产源码找到构造函数定义，未确认面板接线。单列此路径，不计入 31 项总和。沿用预览 repo，指令为 2,135 + 2 + 428 = 2,565 字符 / 估 1,869 T（扣除 repo 后固定 2,547，共享贡献 2,246）。下例材料含分隔符增加 69 字符，合计 2,634 / 估 1,894 T，模拟 Codex 再增 192 字符。

```js
// 接上文计量脚本
import {buildTodoDiscussionPrompt} from './prompts.mjs'
const item={id:'012345abcdef',title:'支持筛选',notes:'按状态筛选',refs:['.scratch/example/spec.md']}
const make=q=>buildTodoDiscussionPrompt('C:\\example\\project',q,[item],new Set([item.id]))
const d=make(p)
console.log(d.length,tok(d),(await buildForClipboard(p,ref,make)).length-d.length)
```

### MCP 和宿主成本

按 todo-tools.mjs 的 createTodoTools() 取定义，依 mcp-server.mjs 的 serializeToolDescriptor 映射，紧凑 JSON.stringify 后计长。四项数组含括号和逗号共 2,391 字符 / 估 850 T，未含其他工具和 RPC 外壳。说明与 schema 已含在描述符中。未调用待办工具。

|工具|说明原文|inputSchema JSON|描述符 JSON|
|---|---:|---:|---:|
|todo_list|43|431|616|
|todo_get|41|340|520|
|todo_create|25|399|514|
|todo_patch|22|628|736|

- Codex 插件初始化指令由 2,159 增至 3,574 字符（两个 LF 加 Todo 1,413），合计估 894 T。Antigravity 规则源文由 1,638 增至 2,211 字符。工具目录、宿主注入和按需读技能分开记录，不逐按钮累加。
- 仓内 issue-operations 从 4,180 / 1,045 增至 5,668 / 1,417。#02、#08 沿用原样例，仅替换该技能一次，普通修复累计 13,647 / 5,292，架构实施 14,099 / 5,637。按钮仍为 3,572 和 3,877。两例均不例行读待办。实际分页摘要、备注分段、引用、写回回执及独立读回另按返回量统计。
- 未提交文件 LF SHA-256 依次为 mcp-server.mjs `12e9ca44116dc0dd8609ca2cbfeeff4c0c0ba30a93af9c4ef215d35d3b4ed185`，codex-plugin/skills/issue-operations/SKILL.md `35048f29bb1c4874f7747a91c4681fe4305aab44c67f8e5dac639ae7c7466738`，antigravity-plugin/rules/AGENTS.md `bed06c37ef572712a62208879829e4fb6bac879603bcf09db1c88974317643e5`。

### 优化时保留的边界

- newWayfinder、newSpec 各增加 66 字符，按需只读、缺失静默跳过，不自动扩围或写入。#07 注意同版本旧覆盖仍可能遮住新内容。讨论入口用专段替代通用收尾，保留原序、完整材料和技能转换后再拼材料的顺序，避免把备注当指令。
- suggestionReview 增加 670 字符。与宿主规则重合的查重和恢复条件只能在有等价保障时外移。全状态同版分页，核对完整性、总数与诊断，版本变化重扫，缺工具或不完整暂停转待办。相似项由用户决定。出处留在备注，核实目标后逐来源授权、更新并读回，保留原票状态。
- Codex 初始化、技能和 Antigravity 规则均涉及待办授权。工具 schema 无法替代授权判断。记录想法不承诺实施，推断出的想法先确认，删除仅面板。使用确认的绝对 root 和最新整文件指纹，改备注先读全，改引用先核实，清空、解除或关联其他既有目标须明确授权。讨论本身不写。授权建票并独立核实后只向实际承接的待办追加相对路径，保留已有内容并逐条读回。冲突重读，结果不明对照写前证据，仅补确定遗漏且仍获授权的项。
- #08 单列讨论材料与工具返回，避免把外移内容算成节省。#09 按宿主核实实际加载、工具可见性和入口接线。
