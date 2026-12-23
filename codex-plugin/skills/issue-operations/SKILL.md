---
name: issue-operations
description: Use the Matt MCP tools to list, read, create, and safely update local Markdown issues.
---

# Matt issue operations

Use `mcp__matt` and its `issue_list`, `issue_get`, `issue_create`, and `issue_patch` tools (some clients expose these as `mcp__matt__issue_*`). These correspond to the `matt-issue_*` names used by shared templates.

Pass an explicitly confirmed absolute workspace path as `root` on every call. For updates, read with `issue_get` first and pass its latest `digest` as `expectedDigest`; when replacing a body, also pass the same value as `bodyDigest`. On conflict, reread and inspect the difference. After a write, read the issue back and report any failure or partial success.
