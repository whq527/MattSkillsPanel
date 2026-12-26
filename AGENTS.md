# Agent Instructions

## Agent skills

- **刷新技能目录**（仅由人显式调用，模型不会自动加载）：人工维护 27 篇双语技能快照时，按 [.github/skills/refresh-skill-catalog/SKILL.md](.github/skills/refresh-skill-catalog/SKILL.md) 执行。

### Issue tracker

Issues live as Local Markdown files under `.scratch/`. See `docs/agents/issue-tracker.md`.

### Triage labels

State labels use the five canonical names as-is; category labels are `bug` and `enhancement`. See `docs/agents/triage-labels.md`.

### Domain docs

single-context layout. See `docs/agents/domain.md`.

### MCP tools

本地 Markdown 票据工具由 MCP server `matt` 提供：`issue_create`、`issue_get`、`issue_get_many`、`issue_list`、`issue_patch`。按宿主实际暴露的命名空间调用（Antigravity 为 `matt-panel_matt`，Codex 为 `mcp__matt`）。

**这些工具不会自动出现。** 会话开始时先检查工具是否可用：

- 可用 → 先核对工具清单与参数。只读盘点只需允许 `issue_list`、`issue_get_many`、`issue_get`。缺批读时用 `issue_get` 逐项读取，列表缺 `compact` 时用旧列表，并报告无法核实的扫描范围与期间变化。
- 不可用 → 向用户确认包的位置，然后生成或更新 `.mcp.json`（项目内用相对路径，用户区部署用绝对路径），再请用户重载会话。

项目内 `.mcp.json` 推荐写法（`cwd` 不要写，host 会自动填成工作区根）：

```json
{
  "mcpServers": {
    "matt": {
      "type": "stdio",
      "command": "node",
      "args": [".github/extensions/matt-local-panel/mcp-server.mjs"],
      "tools": ["*"]
    }
  }
}
```

用户区部署（包在 `~/.copilot/extensions/matt-local-panel/`）时，`args` 改绝对路径，在 `~/.copilot/mcp-config.json` 注册。此时子进程 cwd 不可预测，**每次调用都必须显式传 `root`**。

**写入前先问用户**：票据放在哪个工作区根目录。确认后把该绝对路径作为 `root` 传入。每次调用都显式传入 `root`。修改前用 `issue_get` 读取最新 `digest`，作为 `issue_patch` 的 `expectedDigest`，替换正文时 `bodyDigest` 同值。冲突时重读合并，保存后读回核实，不手写票据。
