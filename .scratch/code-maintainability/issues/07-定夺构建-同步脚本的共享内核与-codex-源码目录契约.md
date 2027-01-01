# 07: 定夺构建/同步脚本的共享内核与 Codex 源码目录契约

Type: grilling
Status: resolved
Blocked by: —
Updated: 2027-01-01 09:32:20

## Question

Antigravity/Codex 的构建与同步脚本应共享哪些通用能力、保留哪些宿主专属策略，Codex 的源码目录参数与脚本测试入口如何定？

已知事实：`build-codex-plugin.mjs:11` 直接从 `build-antigravity-plugin.mjs` 导入 `collectRuntimeModules`、`replaceDirectorySafely`；路径包含判断（`build-antigravity-plugin.mjs:71` vs `build-codex-plugin.mjs:16`）、CLI 入口（`build-mcp-app.mjs:156` vs `build-antigravity-plugin.mjs:540`）、成功横幅（`sync-antigravity-plugin.mjs:207` vs `sync-codex-plugin.mjs:322`）、目录镜像（`sync-antigravity-plugin.mjs:86` vs `sync-codex-plugin.mjs:149`）重复。`sync-codex-plugin.mjs:165-166,173` 已传 `extensionSourceDir/pluginSourceDir`，但 `build-codex-plugin.mjs:40` 只解构 `outputDir`，实际仍用模块级 `SOURCE`/`EXTENSION_SOURCE_DIR`（`:13,42,56-69`）；Codex 图标还从 Antigravity 源目录复制（`:59`）。`package.json:12` 的 `test:panel` 不包含 `scripts/sync-codex-plugin.test.mjs` 的 8 项测试。宿主策略不可直接合并：Antigravity 禁止 `SKILL.md`，Codex 必须打包 `skills/issue-operations/SKILL.md`；Antigravity 是原地递归镜像，Codex 是 staging + 备份 rename 原子替换并升版。

需要拍板：
1. 是否新建共享打包内核（路径包含、模块收集、安全目录替换、目录镜像/原子替换等通用 helper），各宿主清单/校验/必需文件/同步语义留在各自构建器？边界在哪？
2. Codex 构建是否真正支持传入 `extensionSourceDir/pluginSourceDir`（以及如何处理共享图标的来源），还是删除 sync 的伪覆盖选项并对齐默认行为与测试？
3. 是否把 `scripts/*.test.mjs` 纳入统一测试入口并同步 README/验收说明；`DEFAULT_CODEX_PLUGIN_TARGET` 等低风险死代码是否随本项清理？

交付：共享内核边界、宿主差异保留清单、源码目录契约决定、测试入口与回归验证方案。

关联[探索地图](../map.md) · 事实基线：[可维护性只读基线](../research/01-maintainability-baseline.md)（只读审计，不替本票拍板）。

## Answer

维护者于 2027-01-01 分三轮确认 Q1–Q2、Q3–Q4、Q5–Q7。依据见[可维护性只读基线 D](../research/01-maintainability-baseline.md)及 [ADR 0027](../../../docs/adr/0027-plugin-build-and-sync-boundaries.md)。下文脚本均位于 `scripts/`。

1. **Q1 共享构建操作。** 两端共用中立模块中的路径包含判断、运行时模块收集和现有构建产物安全替换，CLI 入口识别与成功横幅仅按等价部分复用，输出保护、清单、必需与禁止文件及校验留在各宿主。`build-codex-plugin.mjs:11,16` 直接依赖另一构建器且重复路径判断，改由双方依赖共享模块。Antigravity 禁止分发 `SKILL.md`，Codex 必须且仅分发 issue-operations 操作 Skill（`build-antigravity-plugin.mjs:41-59,279`、`build-codex-plugin.mjs:29-33`），不引入统一插件基类或配置式流水线。
2. **Q2 保留独立同步流程。** Antigravity 原地镜像、删除过期项、处理类型冲突并统计，Codex 暂存复制、按内容升版、校验、备份替换、注册和安装，各自保留重试、恢复及错误报告。`sync-antigravity-plugin.mjs:86-127` 与 `sync-codex-plugin.mjs:149-205,283` 的复制目标和失败后果不同，通用镜像开关容易混用删除规则。Codex 注册失败时须明确报告个人源已就绪、注册未完成，不承诺整体回滚。
3. **Q3 兑现 Codex 源码目录参数。** `extensionSourceDir` 控制运行时模块、前端、默认提示词与只读技能目录，`pluginSourceDir` 控制插件清单、MCP 配置和可调用 Skill，省略沿用默认值，显式来源缺件即失败，按实际源码根双向防止输出覆盖。`sync-codex-plugin.mjs:165-173` 已传参，`build-codex-plugin.mjs:40-69` 却忽略参数，删除选项会失去独立验证来源的能力。保持现有 CLI，不新增参数。
4. **Q4 共享品牌图标。** 将默认 SVG 迁入中立的仓库级共享资源目录，保留 Antigravity 自定义源码目录供图能力、原图内容和两端清单引用，产物分别为 `assets/logo.svg` 和 `assets/icon.svg`。依据为两端 `plugin.json` 及 `build-codex-plugin.mjs:59`，继续跨宿主取图会耦合目录，复制两份会引入漂移，无需生成器。
5. **Q5 统一回归入口。** 新增 `npm test` 覆盖面板和脚本，保留 `npm run test:panel` 原范围，新增 `npm run test:scripts` 覆盖 `scripts/*.test.mjs`，同步 README 和后续验收说明，历史记录保持原样。`package.json:12` 与 `README.md:32` 的现有入口漏掉 8 项 Codex 同步测试，直接扩大面板命令会改变原用法。#09 按新入口制定全仓验收。
6. **Q6 分层验证。** 按 #01 先保护行为再提取，逐批定向验证，收口按下列六类要求执行全仓回归和双端构建。沿用 `docs/git-workflow-acceptance.md:26,47` 的临时目录、临时配置与模拟 CLI，默认不向真实用户目录部署，实际安装须另行授权，历史通过数不能替代本批验证。
7. **Q7 限定清理范围。** 实施时复核仓内引用及对外契约后，删除未使用的 `DEFAULT_CODEX_PLUGIN_TARGET`，保留 `DEFAULT_SYNC_TARGET_DIR` 并取消导出。仓内检索仅见前者定义于 `sync-codex-plugin.mjs:13`，后者定义及内部使用位于 `sync-antigravity-plugin.mjs:16,130,162`，证据不支持扩大清理范围。

### 最低回归要求（待实施验证）

| 对象 | 验收要求 |
|---|---|
| 共享内核 | 路径边界、运行时模块收集、构建目录替换成功与失败恢复 |
| Codex 来源 | 用带不同标记的临时源码分别验证两个参数及同步透传，覆盖默认值、缺件失败、输出与源码互相包含。`sync-codex-plugin.test.mjs:87-89` 传默认路径无法识别忽略参数 |
| 图标 | 核对两端清单、产物路径、SVG 内容及 Antigravity 自定义来源 |
| Antigravity | 禁止可调用 Skill，验证原地更新、过期清理、类型冲突和统计 |
| Codex | 唯一操作 Skill、内容不变不升版、更新升版、备份恢复、市场注册、安装与失败报告 |
| 产物 | 在统一测试入口可用后运行 `npm test`，另验 `npm run build:app`、`npm run build:plugin`、`npm run build:codex-plugin`、`npm run verify:codex-plugin`，保持 HTML 自包含、插件身份与分发边界 |

## 执行摘要

决策已确认，脚本与测试改造待实施。共享等价构建操作，各宿主保留校验、同步和失败处理。Codex 按实际源码目录构建，默认图标共享，保留现有产物契约。全仓回归采用拟新增的 `npm test`，同步测试隔离真实用户环境，仅清理已核实的两处导出。已核对源码、引用、基线和历史验收记录，未执行测试、构建、部署或真实安装。无新增待决分支，全仓顺序及最终验收交 #09。
