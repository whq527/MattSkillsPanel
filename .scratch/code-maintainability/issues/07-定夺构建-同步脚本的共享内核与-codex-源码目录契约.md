# 07: 定夺构建/同步脚本的共享内核与 Codex 源码目录契约

Type: grilling
Status: open
Blocked by: —
Updated: 2026-12-31 18:12:30

## Question

Antigravity/Codex 的构建与同步脚本应共享哪些通用能力、保留哪些宿主专属策略，Codex 的源码目录参数与脚本测试入口如何定？

已知事实：`build-codex-plugin.mjs:11` 直接从 `build-antigravity-plugin.mjs` 导入 `collectRuntimeModules`、`replaceDirectorySafely`；路径包含判断（`build-antigravity-plugin.mjs:71` vs `build-codex-plugin.mjs:16`）、CLI 入口（`build-mcp-app.mjs:156` vs `build-antigravity-plugin.mjs:540`）、成功横幅（`sync-antigravity-plugin.mjs:207` vs `sync-codex-plugin.mjs:322`）、目录镜像（`sync-antigravity-plugin.mjs:86` vs `sync-codex-plugin.mjs:149`）重复。`sync-codex-plugin.mjs:165-166,173` 已传 `extensionSourceDir/pluginSourceDir`，但 `build-codex-plugin.mjs:40` 只解构 `outputDir`，实际仍用模块级 `SOURCE`/`EXTENSION_SOURCE_DIR`（`:13,42,56-69`）；Codex 图标还从 Antigravity 源目录复制（`:59`）。`package.json:12` 的 `test:panel` 不包含 `scripts/sync-codex-plugin.test.mjs` 的 8 项测试。宿主策略不可直接合并：Antigravity 禁止 `SKILL.md`，Codex 必须打包 `skills/issue-operations/SKILL.md`；Antigravity 是原地递归镜像，Codex 是 staging + 备份 rename 原子替换并升版。

需要拍板：
1. 是否新建共享打包内核（路径包含、模块收集、安全目录替换、目录镜像/原子替换等通用 helper），各宿主清单/校验/必需文件/同步语义留在各自构建器？边界在哪？
2. Codex 构建是否真正支持传入 `extensionSourceDir/pluginSourceDir`（以及如何处理共享图标的来源），还是删除 sync 的伪覆盖选项并对齐默认行为与测试？
3. 是否把 `scripts/*.test.mjs` 纳入统一测试入口并同步 README/验收说明；`DEFAULT_CODEX_PLUGIN_TARGET` 等低风险死代码是否随本项清理？

交付：共享内核边界、宿主差异保留清单、源码目录契约决定、测试入口与回归验证方案。

关联[探索地图](../map.md) · 事实基线：[可维护性只读基线](../research/01-maintainability-baseline.md)（只读审计，不替本票拍板）。
