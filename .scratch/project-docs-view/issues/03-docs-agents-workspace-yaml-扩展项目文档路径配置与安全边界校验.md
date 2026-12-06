# 03: `docs/agents/workspace.yaml` 扩展项目文档路径配置与安全边界校验

Type: task
Status: done
Label: enhancement
Blocked by: 01
Assignees: Antigravity
Updated: 2026-12-06 23:22:38
**要构建什么：** 团队可在 `docs/agents/workspace.yaml` 声明额外纳入的项目文档路径/目录与分组，随仓库共享，面板自动合并到「文档」视图。

**被谁阻塞：** 01

- [x] 读取 `workspace.yaml` 中的可选扩展配置段并与默认发现结果去重合并展示
- [x] 缺省或配置异常时不破坏默认发现，且不破坏既有 `backendId`/`layout` 等字段的读写与保真
- [x] 越界路径、目录穿越与符号链接越界被安全拒绝
- [x] 首版不提供设置面板表单
- [x] 三端宿主构建与测试通过

## Comments

### Antigravity — 2026-12-06T15:22:38.795Z

已实现：新增 project-docs-config.mjs（受限格式只读解析 projectDocs 段：group + paths，支持目录递归/文件/简写）；project-docs.mjs 在默认发现后合并配置项（seen 去重，group 非法回退 research，路径经规范化 + 逐段 lstat 拒绝 ../绝对路径/反斜杠/符号链接）；只读不写 workspace.yaml，故 backendId/layout 等字段不受影响。新增 3 项测试；npm run test:panel 387 项全通过，build:app 与 build:plugin 成功（三端共用同一后端）。代码未提交，待用户要求。

