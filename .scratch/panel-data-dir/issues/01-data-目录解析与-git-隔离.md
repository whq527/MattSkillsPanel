# 01: `.data` 目录解析与 git 隔离

Type: task
Status: ready-for-agent
Label: enhancement, ready-for-agent
Blocked by: —
Assignee: agent
Updated: 2026-12-13 01:06:23
## 目标

把面板可写状态默认目录从「扩展安装目录本身」换成扩展目录下的 `.data`，并让该目录自带忽略规则，使仓库根不再出现散落的状态文件。

## 变更范围

### 1. `data-directory.mjs`

- `resolvePanelDataDirectory` 的 `fallbackDirectory` 默认值从扩展目录改为 `path.join(扩展目录, '.data')`。
- 解析优先级保持不变：`MATT_PANEL_DATA_DIR` > 显式 `dataDirectory` > 回退。
- 更新该模块的注释，说明回退现在指向 `.data`、以及为什么（随机端口 + 安装目录污染）。

### 2. `.gitignore`

- 新增 `.github/extensions/matt-local-panel/.data/.gitignore`，内容为 `*`。
- 删除根 `.gitignore` 中两条已被取代的规则：`/.github/extensions/matt-local-panel/recent-workspaces.json` 与 `/.github/extensions/matt-local-panel/.recent-workspaces-*.tmp`。

### 3. 现有断言随目录变更更新

- `tests/panel-service.test.mjs` 中「默认写扩展目录」的断言改为「默认写扩展目录下的 `.data`」。
- `tests/recent-workspaces.test.mjs` 的「不得写入安装目录」检查改为针对 `.data` 之外（该测试目前直接检查扩展目录根下的文件，新语义下应确保不再在根下产生文件）。
- `tests/launch-server.test.mjs` 与 `tests/antigravity-plugin-build.test.mjs` 里依赖默认目录的用例按新路径校正。

## 验收标准

- [ ] 不传任何目录参数时，`resolvePanelDataDirectory({ env: {} })` 返回 `<扩展目录>/.data`。
- [ ] 显式 `dataDirectory` 与 `MATT_PANEL_DATA_DIR` 仍分别优先生效。
- [ ] `.data/.gitignore` 存在且内容为 `*`；在 `.data` 中放入任意 JSON 后 `git status` 不显示它。
- [ ] 原先写入扩展目录根的三份 JSON 不再出现在根下。
- [ ] 相关单测通过。
