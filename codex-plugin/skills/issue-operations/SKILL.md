---
name: issue-operations
description: Use when listing, reading, creating, or updating local Markdown specs, maps, or tickets through Matt Panel.
---

# Matt issue operations

In Codex, use `$matt-panel:issue-operations` to invoke this skill explicitly. Use the tool names exposed by the host.

| Host | Names |
| --- | --- |
| VS Code / Copilot | `matt-issue_list`, `matt-issue_get`, `matt-issue_create`, `matt-issue_patch` |
| Antigravity | `issue_list`, `issue_get`, `issue_create`, `issue_patch` under `matt-panel_matt` |
| Codex | The same four tools under `mcp__matt`, sometimes exposed as `mcp__matt__issue_*` |

Pass the user's confirmed absolute workspace `root` every time. Ask if the root is unclear. Verify it independently of the server cwd, MCP roots, and panel history. Make all ticket writes through the tools. They maintain `Updated`.

- `issue_list` with `{"root":"C:/work/project","feature":"example"}`.
- `issue_create` with `{"root":"C:/work/project","feature":"example","kind":"ticket","ticketType":"task","title":"Example","body":"Acceptance criteria"}`.
- `issue_get` with `{"root":"C:/work/project","feature":"example","kind":"ticket","number":1}`.
- `issue_patch` with `{"root":"C:/work/project","feature":"example","kind":"ticket","number":1,"expectedDigest":"<latest digest>","bodyDigest":"<latest digest>","body":"New acceptance criteria"}`.

Read the latest issue before patching. Pass its `digest` as `expectedDigest` and pass the same value as `bodyDigest` when supplying a replacement body. On conflict, reread, compare the changes, and resolve the difference before retrying. Read back the result of every write. Report a rejected write or a partial success and identify what still needs confirmation.
