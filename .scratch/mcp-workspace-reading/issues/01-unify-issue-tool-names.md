# 01: 统一 MCP 工具命名与跨宿主指引

Type: task
Status: done
Blocked by: —
Assignees: Codex
Updated: 2026-12-26 17:45:29

## 目标与来源

[父规格](../spec.md) 第一期首票。源自 [#05 · S01](../../spec-closure-and-suggestions/issues/05-建议盘点-快捷入口与全工作区只读盘点.md#s01-matt-mcp-全工作区只读检索与批量读取能力) 盘点期间维护者追加要求，2026-12-26 确认 Q12–Q14。服务端已注册 issue_*，清理旧 matt-issue_* 描述与兼容指引，为扩展读取能力统一用语。

## 验收标准

- [x] 默认提示词及共享片段统一使用 issue_create、issue_get、issue_list、issue_patch，集中说明按宿主实际暴露的命名空间调用，移除旧名称和重复映射。保留服务、插件身份和宿主实际命名空间。
- [x] 同步仓库 AGENTS.md、Antigravity 规则、Codex issue-operations 技能及初始化指引。ADR 0006、0012 保留历史并追加修订。历史票据不迁移。
- [x] 核对模板版本与升级路径，保护既有自定义内容，禁止静默丢失。保留显式 root、读前置指纹、冲突处理、保存读回及不手写票据等纪律。
- [x] 更新 actions、markdown-server、prompt-templates 测试期望。核对默认模板展开、旧配置升级及各宿主工具发现，确保旧描述消失且当前工具可定位。

## 边界

不更名 MCP 服务，不新增批量接口，不实施[写入探索](../../mcp-safe-writing/map.md)内容。

## 实施记录

2026-12-26 · Codex 完成。默认模板及初始化复用 sharedTools，统一四个 issue_* 名称与宿主命名空间说明。同步仓库规则、Antigravity 规则、Codex 技能和 MCP 初始化指引，追加 ADR 0006、0012 修订。服务身份和接口保持不变，未迁移历史票据。

模板集 14 → 15 沿用 ADR 0004，升级先备份再重置并提示备份路径，自定义覆盖需从备份手动取回。已验证备份字节一致及同版本覆盖保留。

面板全量 node --test tests/*.test.mjs 共 681 项，679 通过、0 失败、2 跳过。MCP 服务语法检查、默认命名与升级专项复测通过。宿主发现通过仓库注册及插件测试核对，未安装或切换各宿主做桌面端实测。父规格的读取扩展仍待后续实施。
