# 面板内浏览 Matt 技能目录与双语详情

Status: closed
Label: enhancement
Updated: 2026-12-26 17:28:31
## Problem Statement

面板目前没有浏览 Matt Pocock 技能集的入口。用户需要离开面板去查找技能说明，难以快速比较 27 个相关技能的用途，也无法在查看完整说明后直接取得对应的斜杠指令。

## Solution

在含“刷新”的工具栏行末尾增加“技能”入口。入口打开技能目录，逐项展示参考项目中的 27 个 Matt Pocock 技能、斜杠命令和中文短说明；用户可以复制技能命令，或打开该技能的完整说明。详情同时提供中文译文和英文原文切换。

“加载”只把 `/skill-name` 写入剪贴板并反馈结果，不运行技能、不写入任何会话输入，也不自动发送。技能正文和翻译随本地扩展提供，不依赖当前工作区或网络。

## User Stories

1. 作为面板用户，我想在刷新所在的工具栏行末尾找到“技能”按钮，以便无需离开面板浏览 Matt 技能。
2. 作为面板用户，我想在没有选择或加载项目目录时也能打开技能目录，以便把它作为独立的本地参考入口使用。
3. 作为面板用户，我想看到参考项目范围内全部 27 个 Matt Pocock 技能，以便目录完整且不混入个人或第三方附加技能。
4. 作为面板用户，我想在每一行看到技能对应的斜杠命令，以便确认将要复制的指令。
5. 作为中文用户，我想在列表中读到每个技能的中文短说明，以便快速判断用途。
6. 作为面板用户，我想点击“加载”后只复制该技能的 `/skill-name` 指令，以便手动粘贴到我选择的会话。
7. 作为面板用户，我想看到明确的复制成功或失败反馈，以便知道剪贴板操作是否生效。
8. 作为面板用户，我想确认“加载”不会复制完整技能正文、调用或执行技能、修改会话草稿或自动发送，以便保留对会话内容和发送时机的控制。
9. 作为面板用户，我想点击“详情”查看所选技能的完整说明，以便理解其流程、边界和使用条件。
10. 作为面板用户，我想在技能详情中浏览目录并跳转到相应章节，以便快速定位长文档内容。
11. 作为中文用户，我想阅读每个技能的完整中文译文，以便在不改变技能原意的前提下理解英文原文。
12. 作为面板用户，我想在详情中切换中文和英文原文，以便需要核对术语或原始表述时查看英文。
13. 作为面板用户，我想切换详情语言时仍停留在同一个技能，以便对照两种语言而不丢失上下文。
14. 作为面板用户，我想关闭详情后返回原目录位置，以便继续查看相邻技能。
15. 作为面板用户，我想在长技能说明中独立滚动正文，以便目录与详情仍可用且不挤坏面板布局。
16. 作为面板用户，我想在技能正文缺失或无法读取时看到明确错误，而不是空白正文或编造的说明，以便判断扩展内容需要修复。
17. 作为键盘及辅助技术用户，我想通过有名称的按钮、可见焦点和可操作的关闭/语言切换控件使用技能目录，以便不依赖鼠标或图标猜测功能。
18. 作为面板用户，我想让技能目录和详情不触碰当前工作区的 `.scratch` 对象，以便技能浏览不会改变任务面板数据。

## Implementation Decisions

- 目录范围固定为参考项目所收录的 27 个 Matt Pocock 技能；不将当前用户技能目录中的个人或第三方附加项自动纳入。
- 将当前安装的英文 `SKILL.md` 内容作为所选技能的原文来源，连同逐项对应的中文翻译一并随 Matt 本地任务面板扩展发布。原文是翻译依据；源说明更新时，需同步更新对应中文内容。运行时不读取用户级技能目录、不联网，也不自动同步上游。
- 列表以技能斜杠命令和中文短说明识别各项；短说明应忠实概括当前技能内容。详情默认显示中文，提供英文原文切换；展示完整 Markdown 正文而非 frontmatter 元数据，并保留章节层级、目录跳转、列表和代码内容的可读性。
- 工具栏增加技能入口，位置为含刷新按钮的第一行末尾；不改变现有快捷按钮、提示词模板和设置行为。
- 技能目录与详情遵循参考项目的浏览交互作为样式和信息架构先例，但只实现本规格需要的目录、详情、语言切换、关闭和章节导航，不迁移其无关功能。
- “加载”操作仅向剪贴板写入对应的斜杠命令；成功与失败均向用户明确反馈。详情操作只打开说明，不触发复制。
- 技能内容由扩展本地资源提供，与工作区选择、任务卡片、提示词模板配置和会话状态相互独立。缺少必要的本地内容时明确报告读取失败，不静默显示空目录或回退成虚构内容。
- Markdown 展示须保持内容安全，不把技能文档中的原始 HTML 当作可执行页面内容。

## Testing Decisions

- 好的测试验证用户可观察的目录、内容、语言切换和复制结果，不绑定目录组件的内部函数或具体文件布局。
- 复用面板现有本地 HTTP 集成测试接缝：从真实面板服务请求目录与技能详情资源，核对 27 项完整性、英文/中文对应关系、实际说明内容和缺失内容时的明确失败；以现有工具栏 HTML 契约验证技能入口位于刷新所在行末尾，并检查目录和详情操作可发现。
- 验收加载行为时确认剪贴板载荷严格为 `/skill-name`，不含完整技能正文；实际浏览器剪贴板权限、视觉滚动和键盘交互在 Canvas 中人工核对，不新增浏览器自动化框架。
- 参考先例包括当前面板的本地 HTTP 与工具栏契约测试，以及参考项目针对技能详情、目录和中英内容的验证；仅复用行为判据，不移植参考项目的运行时实现。

## Out of Scope

- 展示当前用户技能目录内其余非 Matt Pocock 技能，或提供自定义技能发现、搜索、安装、卸载、编辑和管理。
- 自动从网络或用户级目录更新、同步技能原文和中文翻译。
- 执行技能、向 Copilot 会话追加或预填内容、创建或切换会话、读取或修改会话草稿、自动发送。
- 把技能正文复制到剪贴板；加载行为只复制斜杠命令。
- 修改现有任务卡片、`.scratch` 解析/读写、提示词模板编辑器、其他快捷按钮或工作区选择行为。
- 为技能正文中的任意关联文件增加浏览、下载或编辑能力；本规格只展示技能说明本身。

## Further Notes

参考项目的 27 项目录和技能详情视图作为功能范围及交互先例；本地安装技能文件作为英文原文的当前快照来源。中文译文需要与该快照逐项对应，但无需新增自动翻译或持续同步机制。规格只描述技能浏览与复制指令，不授权实际执行技能或操作会话。

已拆成 2 张实施 issue（#01、#02）。

## Comments

### Copilot — 2026-11-26T15:46:35.089Z

两张实施票均已收口：#01 建立本地技能目录并复制斜杠命令、#02 浏览技能的双语完整说明，状态均为 done。可以回到规格详情点「完成」做收口核对。执行 commit：39b2cf3；全量测试 164 项中 162 通过、1 跳过，唯一失败为改动前即存在的 setup prompt 基线失败，与本规格无关。遗留：Canvas 内的布局、正文独立滚动与键盘焦点需人工核对。

### Copilot — 2026-11-26T15:58:03.822Z

AI 助手复核后的收尾评论。复核人可按此逐项重验。

## 交付
- 分支 master（仓库无远端，以本地长期分支为交付，未推送）；HEAD = 5f70692，即下文检查所跑的那棵树。
- 本规格共两个实现提交：39b2cf3（feat: 增加技能详情的中英双语完整说明，含 #01 与 #02）、5f70692（test: 对齐 setup 提示词的票据工具期望，处置遗留的测试期望）。

## 逐票核对
- #01 建立本地技能目录并复制斜杠命令（done）
  - 目录数据：skills/index.json（27 项）。加载器 skills.mjs::loadSkillCatalog 校验名称格式、去重、缺短说明即报错。
  - 接口：server.mjs 的 /api/skills 只读返回 {skills}，skillDirectory 可注入。
  - 测试：tests/markdown-server.test.mjs:1014 'serves the bundled Matt skill catalog without a selected workspace'（27 项、字段集合、命令形状、中文短说明、不含 find-skills）；:1069 'reports a missing skill catalog instead of an empty or invented list'；:1095 'browsing the skill catalog leaves the workspace scan and .scratch untouched'。
- #02 浏览技能的双语完整说明（done）
  - 数据：skills/en/<name>.md 与 skills/zh/<name>.md 各 27 份，保留 frontmatter 作为可逐字核对的原文快照。
  - 加载：skills.mjs::loadSkillBody / headingsFrom / stripFrontmatter / isSkillLanguage；缺失或空正文时抛出含「没有以另一种语言代替」的错误。
  - 接口：server.mjs 新增 GET /api/skills/<name>/<lang>，返回 {name, command, lang, body, headings}；未知技能、不支持语言、路径穿越统一 404。
  - 测试：markdown-server.test.mjs:1114 'serves a complete bilingual body for all 27 skills'（逐项校验非空、已剥离 frontmatter、英文无 CJK、中文含 CJK、中英章节数一致、锚点唯一）；:1152 'reports a missing language body instead of substituting the other language'（缺失 zh 时 404、error 含技能名/中文/读取失败、不返回 body）；:1176 'rejects unknown skill names and unsupported languages'；:1191 'the skill detail exposes close, language toggle and section navigation'；:1234 'skill detail renders markdown as inert text so raw HTML cannot execute'；:1254 'skill detail never touches the workspace or the session'。
  - 渲染与数据一致性：tests/skills.test.mjs（10 项，含 'keeps every code block identical between the Chinese and English bodies'、'server and renderer agree on every bundled heading line'）；tests/skill-detail-render.test.mjs（3 项，用最小 DOM 垫片渲染全部 54 份真实正文并核对锚点，并验证原始 HTML 只作文本）。

## 逐条用户故事证据（以实施票判据之和为口径）
1. 工具栏刷新区行末的“技能”入口 → index.html #skills 位于 id="refresh-workspace" 之后、行内无其他按钮；测试 markdown-server.test.mjs:1030 断言位置与 aria-label。
2. 无可选目录也能打开目录 → 测试 :1014 不传入 sessionWorkingDirectory 仍 200 返回 27 项。
3. 仅含 27 个 Matt 技能 → 同上测试的 deepEqual 名称集合与 'user-installed skills stay out' 断言。
4. 每行显示斜杠命令 → client.js::renderSkillList 渲染 skill.command；:1030 验证复制载荷严格为 /skill-name。
5. 每行中文短说明 → skills/index.json 逐项 summary；:1014 断言含 CJK 且长度≤60。
6. “加载”只复制 /skill-name → client.js::copySkillCommand 调用 writeClipboard(skill.command)；:1030 逐段断言 copyBlock 不含 detail/summary/markdown。
7. 复制成败明确反馈 → copySkillCommand 的 setNotice 两条分支（成功/失败）。
8. 加载不执行技能、不改会话、不自动发送 → markdown-server.test.mjs 断言 client 不含 joinSession/createSession/switchSession/sessionDraft/insertText（:1030 与 :1254）。
9. “详情”查看完整说明 → 列表新增“详情”按钮（client.js:359，独立于“加载”），openSkillDetail 请求全文；:1191 断言两者分立。
10. 目录内章节跳转 → renderSkillDetailToc + renderSkillDetailBody 建立 heading 锚点映射；:1191 断言 skillHeadingElements.get(heading.id)。
11. 完整中文译文 → skills/zh 27 份全文，非短说明；:1114 验证中文含 CJK 且与英文章节数一致。
12. 切换中文/英文原文 → index.html #skill-detail-lang 两个按钮 + client.js::setSkillDetailLanguage；:1191 断言。
13. 切换后仍为同一技能 → loadSkillDetailLanguage 只展开 activeSkillDetail 的 lang 字段，不换 name；:1191 显式断言不含 name 变更。
14. 关闭返回原位置 → openSkillDetail 记录 skillList.scrollTop，closeSkillDetail 恢复并将焦点交回触发按钮；:1191 断言两处。
15. 正文独立滚动 → .skill-detail-body 设 overflow:auto；:1191 断言样式；#skill-detail-body 带 tabindex="0" 可键盘聚焦。
16. 缺失/不可读时明确报错 → 服务端 404 + 客户端 skillDetailError role="alert" 写入失败原因并说明不会替代；:1152 覆盖。
17. 键盘与可访问名称 → 语言组 role="group" aria-label、按钮 aria-pressed；关闭按钮 aria-label「关闭技能详情并返回目录」；标题 tabindex="-1"；:1191 断言。
18. 不触碰工作区 .scratch → :1254 对比前后 /api/session 完全相等，且 .scratch 目录文件列表不变。

## 检查命令与结果（在 5f70692 上本次会话内执行）
- cd .github/extensions/matt-local-panel && node --test tests/*.test.mjs
- 结果：tests 164 / pass 163 / fail 0 / skipped 1（跳过项为 Windows ACL 无法用 POSIX mode 位表达的权限用例）。

## 遗留处置
- 原“改动前即失败”的 setup prompt 用例：经核，内置提示词正文 prompt-templates.defaults.json 已统一为 matt-issue_* 工具，测试期望仍停在 deck 工具。用户明确要求统一到 matt 工具，故更新测试期望，已在 5f70692 提交，全套恢复 0 失败。不新建承接票。
- Canvas 内的布局、正文独立滚动与键盘焦点仍需人工在画布中目视确认；无头环境无法覆盖视觉。本项作为人工验收建议记录，不再阻塞关闭（实现与契约层断言已覆盖）。
- 工作区无其他未提交改动、无 stash、无临时分支、无临时文件。



## 历史人工验收建议处理记录

Canvas 布局、详情正文独立滚动和键盘焦点｜暂缓｜2026-12-26。共同出处为[规格第 73、121 行](spec.md)、[#01 第 23 行](issues/01-建立本地-matt-技能目录并复制技能指令.md)、[#02 第 19、32 行](issues/02-浏览技能的双语完整说明.md)。已有实现与契约覆盖，尚缺 Canvas 实机确认，未发现明确缺陷。

重提条件（任一满足）：修改技能目录布局、详情滚动或键盘交互，重新开展 VS Code Canvas 宿主验收，或实际使用出现相关异常。

维护者确认 Q27、Q29，届时按当前版本核对，暂不建票或新增长期验收清单。未验证部分不计为已通过。
