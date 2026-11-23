# Agent Instructions

## Agent skills

### Issue tracker

Issues live as Local Markdown files under `.scratch/`. See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical triage labels are used as-is: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, and `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

single-context layout. See `docs/agents/domain.md`.

### MCP tools

本地 Markdown 票据工具由 MCP server `matt` 提供：`matt-issue_create`、`matt-issue_get`、`matt-issue_list`、`matt-issue_patch`。

**这四个工具不会自动出现。** 会话开始时先检查工具是否可用：

- 可用 → 直接用。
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

**写入前先问用户**：票据放在哪个工作区根目录。确认后把该绝对路径作为 `root` 传入。只有用户明确说"就是当前项目"时才可省略 `root`。
