# 16: 建立本地 Markdown 只读面板

Type: task
Status: ready-for-agent
Label: ready-for-agent

**What to build:** 用户能在 VS Code Canvas 面板中浏览本地 Matt 规格与探索地图，识别各类对象及异常，查看空项目说明，并预览对象的 Markdown 内容。

**Blocked by:** None (can start immediately)

- [ ] 面板仅读取当前本地根工作区的约定目录；多根和远程工作区不在范围内。
- [ ] 卡片显示类型、标题、简短描述及可识别状态；异常对象显示路径和原因，读取失败不会伪装为空项目。
- [ ] 可打开对象 Markdown 预览；部分识别对象仍可读，但不安全对象不允许结构化修改。
- [ ] 会话目标与预填能力未经验证时，会话动作显示不可用及原因；不创建、切换或写入会话。
