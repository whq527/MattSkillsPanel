# 03: `docs/agents/workspace.yaml` 扩展项目文档路径配置与安全边界校验

Type: task
Status: ready-for-agent
Label: enhancement, ready-for-agent
Blocked by: 01
Updated: 2026-12-04 23:15:35
**要构建什么：** 团队可在 `docs/agents/workspace.yaml` 声明额外纳入的项目文档路径/目录与分组，随仓库共享，面板自动合并到「文档」视图。

**被谁阻塞：** 01

- [ ] 读取 `workspace.yaml` 中的可选扩展配置段并与默认发现结果去重合并展示
- [ ] 缺省或配置异常时不破坏默认发现，且不破坏既有 `backendId`/`layout` 等字段的读写与保真
- [ ] 越界路径、目录穿越与符号链接越界被安全拒绝
- [ ] 首版不提供设置面板表单
- [ ] 三端宿主构建与测试通过
