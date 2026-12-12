# 01: 修复 map 下 task 票归属口径并将 map/spec 创建默认状态改为 open

Type: task
Status: done
Label: enhancement
Blocked by: —
Assignees: agent
Updated: 2026-12-12 18:10:40
## 目标

修复探索地图下 `Type: task` 票据无法归属的问题，将 `issue_create` 创建 `map` / `spec` 的默认状态从 `needs-triage` 调整为 `open`，并顺手清理遗留的「未找到可显示的简短描述」告警与 `createMarkdown` 头部空行缺失问题。

## 变更范围

1. **归属判定（`markdown.mjs`、`panel-service.mjs`、`tools.mjs`）**：
   - 更新 `resolveTicketParentKind`（及必要时的辅助函数），使其支持 `map` 目录下的 `Type: task`：
     - 当 `availableParentKinds` 仅含单一父类型（仅 `['map']` 或仅 `['spec']`）时，允许 `Type: task` 归属该唯一父文件（例如仅有 `map.md` 的目录中，`Type: task` 归 `map` 而非报「目录缺少 `spec.md`」）。
     - 当 `availableParentKinds` 同时包含 `['spec', 'map']` 时：
       - `research` / `prototype` / `grilling` 归 `map`；
       - `Type: task` 且标签含 `wayfinder:task` 归 `map`；
       - 其余 `Type: task` 归 `spec`；
       - 缺显式 `Type` 或冲突时返回 `null`（进入「未知父级」）。
   - 确保 `panel-service.mjs` 的 `scanWorkspace` 与 `tools.mjs` 的 `parseRecord` 复用同一归属规则，不重复写判断逻辑。
   - 确保 `actions.mjs` 对归属到 `map.md` 的 `Type: task` 票不再降级为 `/triage`（带 `wayfinder:task` 走 `execute`，其余按原 `ticketActionKind` 阶梯）。

2. **提示词文案对齐（`prompt-templates.defaults.json`）**：
   - 修订 `tpl.triage` 中「归属与 Type 是固定组合：`task` 归同目录 `spec.md`，其余三种归同目录 `map.md`」的过时描述，反映 `map.md` 也可承载 `Type: task`（尤其是 `wayfinder:task`）的新口径。

3. **创建默认状态与 `createMarkdown` 排版/回执（`tools.mjs`）**：
   - `createIssue` 中将 `kind === 'spec' || kind === 'map'` 的默认 `status` 从 `'needs-triage'` 改为 `'open'`；`kind === 'ticket'` 仍保持默认 `'needs-triage'`。
   - 修复 `createMarkdown` 在传入 `body` 时 `Updated:` 与正文首行紧贴的问题：头部字段与正文之间保留一个空行（`\r\n\r\n`）。
   - `issue_create` 在保存成功但 `reparsed.findings.length > 0` 时，在回执 `data` 中透出 `findings`（如有），便于调用方及时发现识别告警。

4. **移除过时的「简短描述」告警（`markdown.mjs`）**：
   - 面板前端卡片与详情仅渲染一级标题，不使用 `record.description`。移除 `parseMattMarkdown` 中 `if (!description) addFinding('未找到可显示的简短描述。')` 的告警，避免全为「标题 + 列表」结构的规格/地图/票据被误标为 `部分识别`（`description` 字段本身保持兼容返回）。

5. **自动化测试**：
   - 在 `tests/panel-service.test.mjs`、`tests/markdown-tools.test.mjs`、`tests/actions.test.mjs` 补充用例覆盖：
     - 仅有 `map.md` 的目录下 `Type: task`（有无 `wayfinder:task`）均归属 `map.md`、计入 `map.progress`、不再生成未知父级、按钮不为 `/triage`；
     - 同时存在 `map.md` 与 `spec.md` 的目录下，`wayfinder:task` 归 `map.md`，普通 `task` 归 `spec.md`，`grilling`/`research`/`prototype` 归 `map.md`；
     - `issue_create` 创建 `map` / `spec` 未传 `status` 时落为 `open`，创建 `ticket` 未传 `status` 时仍为 `needs-triage`；
     - 正文仅含「标题 + 列表」的规格/地图/票据识别状态为 `已识别`（无 `未找到可显示的简短描述。` 告警）；
     - `issue_create` 生成的 Markdown 在 `Updated:` 与 `body` 之间保留一个空行。

## 验收标准

- [x] 仅含 `map.md` 的特性目录下，`Type: task` 子票正确归属到 `map.md` 且不再生成合成的「未知父级」
- [x] 双父共存目录下，`wayfinder:task` 归 `map.md`，普通 `task` 归 `spec.md`，决策票归 `map.md`，各自进度统计准确
- [x] `issue_create` 创建 `map` 与 `spec` 默认 `Status: open`；创建 `ticket` 默认仍为 `needs-triage`
- [x] `tpl.triage` 文案已同步更新，无矛盾表述
- [x] 正文全为「标题 + 列表」的文档不再触发 `未找到可显示的简短描述。` / `部分识别`
- [x] `createMarkdown` 在 `Updated:` 与正文首行之间保留空行
- [x] 相关单测与全量测试全部通过

## 实施记录

- 状态：已完成（未提交，按工作流规则等待用户确认是否提交或继续评审）。
- 改动文件：
  - `.github/extensions/matt-local-panel/markdown.mjs`：新增 `isParentKindAllowedForType`，更新 `resolveTicketParentKind` 支持单父目录与双父目录 `wayfinder:task` 归属规则，放宽 `parseMattMarkdown` 对 `task` 合法父级的校验，移除 `未找到可显示的简短描述。` 告警。
  - `.github/extensions/matt-local-panel/tools.mjs`：`createIssue` 将 `spec` / `map` 默认状态改为 `open`；`createMarkdown` 在 `Updated:` 与 `body` 间保留空行；`issue_create` 在 `reparsed.findings.length > 0` 时透出 `findings`。
  - `.github/extensions/matt-local-panel/prompt-templates.defaults.json`：更新 `tpl.triage` 归属规则描述。
  - `.github/extensions/matt-local-panel/tests/panel-service.test.mjs`、`tests/markdown-tools.test.mjs`、`tests/actions.test.mjs`：补充全套验收用例。
- 验证结果：`npm run test:panel` 全量运行 406 项测试，405 通过、0 失败、1 跳过。