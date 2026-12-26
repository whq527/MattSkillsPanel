# 01: 建立本地 Matt 技能目录并复制技能指令

Type: task
Status: done
Label: enhancement
Blocked by: —
Updated: 2026-12-26 17:28:36
**What to build:** 用户能从面板打开一份随扩展提供的 Matt 技能目录，浏览全部 27 个技能的斜杠命令与中文短说明，并把选定命令复制到剪贴板。

- [x] 技能入口位于含“刷新”的工具栏行末尾；不依赖先选择项目目录即可打开目录。
- [x] 目录准确包含参考项目的 27 个 Matt Pocock 技能，不自动混入用户目录中的其他技能。
- [x] 每项显示对应的 `/skill-name` 和忠实于当前技能内容的中文短说明。
- [x] 点击“加载”只复制所选 `/skill-name`；显示明确的复制成功或失败结果。
- [x] 缺失或无法读取本地目录内容时显示明确错误，不伪装成空目录或回退生成内容。
- [x] 目录及加载操作不执行技能、不读写或预填会话草稿、不创建或切换会话、不自动发送，也不修改工作区 `.scratch`。
- [x] 自动化验证复用面板 HTTP 集成测试和工具栏 HTML 契约，覆盖目录范围、入口可发现性及命令复制行为。

## Resolved

- 时间：2026-11-26T19:52:00+08:00
- 实现：新增 `skills/index.json`（27 项，逐条按技能正文重写中文短说明）与 `skills.mjs` 加载器（校验名称格式、去重、缺说明即报错）；`server.mjs` 增加 `/api/skills` 只读接口与 `skillDirectory` 注入接缝；`index.html` 在刷新行末尾加“技能”入口与 `#skill-view` 整页视图；`client.js` 实现列表渲染、整行命令/说明 + 独立“加载”按钮、错误区可见、视图可见性收敛到 `syncViewVisibility()`、剪贴板写入收敛到 `writeClipboard()`。
- 范围：不含技能详情、双语正文与章节导航（属 #02）。
- 验证：`node --test tests/*.test.mjs`，145 个测试中 143 通过；唯一失败 `setup prompt exactly matches the user-provided text regardless of root` 在本次改动前即失败（已用 stash 复核基线一致），源于 `prompt-templates.defaults.json` 正文与测试期望不符，与本票无关。
- 人工核对：Canvas 扩展在本会话未注册，面板界面（滚动、窄屏、键盘焦点）需在 Canvas 中人工确认。
- 文档：新增 `docs/adr/0005-bundled-skill-catalog.md`，`GLOSSARY.md` 补“技能目录”“加载技能命令”两条术语。

## 历史人工验收建议处理记录

Canvas 布局、详情正文独立滚动和键盘焦点｜暂缓｜2026-12-26。共同出处为[规格第 73、121 行](../spec.md)、[#01 第 23 行](../issues/01-建立本地-matt-技能目录并复制技能指令.md)、[#02 第 19、32 行](../issues/02-浏览技能的双语完整说明.md)。已有实现与契约覆盖，尚缺 Canvas 实机确认，未发现明确缺陷。

重提条件（任一满足）：修改技能目录布局、详情滚动或键盘交互，重新开展 VS Code Canvas 宿主验收，或实际使用出现相关异常。

维护者确认 Q27、Q29，届时按当前版本核对，暂不建票或新增长期验收清单。未验证部分不计为已通过。
