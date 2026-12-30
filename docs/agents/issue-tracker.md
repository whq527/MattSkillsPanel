# Issue tracker: Local Markdown

Issues and specs for this repo live as markdown files in `.scratch/`.

## Conventions

- One feature per directory: `.scratch/<feature-slug>/`
- The spec is `.scratch/<feature-slug>/spec.md`
- Implementation issues are one file per ticket at `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01`, never a single combined tickets file
- Triage state is recorded as a `Status:` line near the top of each issue file (see `triage-labels.md` for the role strings)
- Append comments under `## Comments` at the end of the working record, before any human notes. See the [record contract](issue-record-contract.md) for summary boundaries, examples and older clients that append at EOF.

## When a skill says "publish to the issue tracker"

Use Matt MCP to create the authorized object in the target feature. Do not create ticket files by hand.

## When a skill says "fetch the relevant ticket"

Use the supplied path or ticket number to identify the object and read it through Matt MCP.

## Wayfinding operations

Used by `/wayfinder`. The **map** is a file with one **child** file per ticket.

- **Map**: `.scratch/<effort>/map.md` (the Notes / Decisions-so-far / Fog body).
- **Child ticket**: `.scratch/<effort>/issues/NN-<slug>.md`, numbered from `01`, with the question in the body. A `Type:` line records the ticket type (`research`/`prototype`/`grilling`/`task`); a `Status:` line records `claimed`/`resolved`.
- **Blocking**: a `Blocked by: NN, NN` line near the top. A ticket is unblocked when every file it lists is `resolved`.
- **Frontier**: list the effort's tickets through Matt MCP and select the lowest-numbered open, unblocked, unclaimed ticket.
- **Claim**: set `Status: claimed` and save before any work.
- **Resolve**: append the answer under an `## Answer` heading, set `Status: resolved`, then append a context pointer (gist + link) to the map's Decisions-so-far in `map.md`.

## Matt MCP 使用与配置

按宿主实际提供的工具和参数调用。每次显式传入用户确认的工作区绝对路径 `root`，不从服务进程的工作目录推断。只读盘点用列表和单读或批读，查询直接关系见下节。

写入前确认目标和授权范围。修改正文或追加评论前用 `issue_get` 取得最新整票指纹，传给 `issue_patch` 的 `expectedDigest`。正文、局部编辑和附录操作还要传相同的 `bodyDigest`。冲突时重读合并，保存后独立读回。评论和附录的保护规则见[记录契约](issue-record-contract.md)。

### 宿主未提供 Matt 工具时

先确认包的位置和宿主配置。需要手动配置且已获授权时，项目内的 `.mcp.json` 可使用以下相对路径，省略 `cwd`。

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

Copilot 用户区部署可在 `~/.copilot/mcp-config.json` 注册，将 `args` 改为 `~/.copilot/extensions/matt-local-panel/` 下 `mcp-server.mjs` 的绝对路径。配置后重载会话，确认工具可用再操作票据。

## 只读项目上下文

`issue_context` 示例为 `{"root":"E:/ai/MattSkillsPanel","feature":"project-aware-implementation","kind":"ticket","number":6}`。必须传确认的绝对路径。规格和地图省略 number。maxChars 沿用分层读取的 JSON 字符预算，默认 64000，范围 1024–256000。

- items 用 relations 标记自身 self、已确认父级 parent、直接前置 prerequisite、反向依赖 dependent、显式引用的决策 decision。同一事项合并角色。依据 Blocked by 查找接入方，已完成的关系也保留。cycle 表示在可解析的依赖中找到经过当前事项的环。
- decisions 记录来源和位置。只查自身、父级和直接依赖双方正式区围栏外的相对 Markdown 链接，定位地图、决策票和 docs/adr 下的文件。ADR 只报告引用位置，未验证文件存在。未列出的引用形式、口头约定及未记录的接入方需要另外核实。
- 核对 scanComplete 和 errors，扫描或解析有缺口时不能断言没有依赖。truncated 单独表示预算不足，增大预算或按下述方法补查。仅两者分别为 true、false 且没有相应关系时，才可报告未找到已记录的直接依赖。摘要仅取已有记录，缺失、异常或未装下时按 readView 补读。当前票验收、评论仍需读正式区，写入前另取最新指纹。
- 工具不可用时，用 issue_list（compact 为 true，不限 feature）翻完所有页，核对错误和完整性。按票型及同目录规格或地图核对父级，将同目录票号和跨目录路径对照，双向检查 Blocked by。用 issue_get_many 批读相关正式区及摘要，检查决策链接，跟进 nextIndex 和 nextCursor。缺批读改用 issue_get，旧版缺视图则读全文。复列检查变化，对无法核实的范围明确说明。
