---
name: issue-operations
description: Use when listing, reading, creating, or updating project todos, local Markdown specs, maps, or tickets through Matt Panel.
---

# Matt issue operations

In Codex, use `$matt-panel:issue-operations` to invoke this skill explicitly. Use the tool names exposed by the host.

Call `issue_context`, `issue_create`, `issue_create_many`, `issue_get`, `issue_get_many`, `issue_list`, `issue_patch` and `issue_patch_many` under `mcp__matt` (flat form `mcp__matt__issue_*`).

Pass the user's confirmed absolute workspace `root` every time. Ask if the root is unclear. Verify it independently of the server cwd, MCP roots, and panel history. Make all ticket writes through the tools. They maintain `Updated`.

## Project todos

Project todos capture ideas without committing to implementation. Read on demand for inquiries, duplicate checks or discussion. Never routinely scan for implementation, debugging or commits.

- When users ask to record an idea, express a future wish or select a suggestion for transfer, first page through `todo_list` summaries across all statuses at one version until the scan is complete. Restart on change. For possible duplicates the user chooses reuse, amendment or creation. Ask before recording inferred ideas. Use `todo_create` to append new ideas. Direct deletion requests to the panel only.
- Use `todo_patch` only for authorized changes with the latest whole-file digest. For title edits a summary digest suffices given an unambiguous ID and original title. Before replacing notes read complete notes from the same version via `todo_get`. Use `todo_get` to check current refs before any ref change. Require explicit permission to clear notes, unlink or link other existing objects.
- After authorized ticket creation from selected todos, independently verify the new tickets by reading them back, then append relative paths only to todos they cover. Preserve original text and refs.
- Verify every write by independent readback. On conflict reread and reconcile. For unknown outcomes compare against the pre-write baseline, retry only confirmed missing and still authorized changes, and pause if evidence is insufficient.

## Markdown tickets

- `issue_list` with `{"root":"C:/work/project","feature":"example"}`.
- `issue_get_many` with `{"root":"C:/work/project","items":[{"feature":"example","kind":"ticket","number":1}]}`.
- `issue_create_many` takes `root` and dependency-ordered `items`. Give each a unique `requestId`. In `blockedBy`, use `{"requestId":"base"}` for an earlier ticket in the same feature. Verify actual numbers and dependencies by batch read before referencing them across batches.
- `issue_create` with `{"root":"C:/work/project","feature":"example","kind":"ticket","ticketType":"task","title":"Example","body":"Acceptance criteria"}`.
- `issue_get` with `{"root":"C:/work/project","feature":"example","kind":"ticket","number":1,"includeBody":false}` returns one `markdown` value and omits the duplicate `body` field. Omit `includeBody` (or use `true`) when both are useful.
- `issue_patch_many` takes `root` and independent `items`. Use the single-patch fields and digests with a unique `requestId` per item. Combine edits to each target. Verify results individually before synchronizing sources in a separate batch.
- `issue_patch` with `{"root":"C:/work/project","feature":"example","kind":"ticket","number":1,"expectedDigest":"<latest digest>","bodyDigest":"<latest digest>","body":"New acceptance criteria"}`.

For direct context use `issue_context` with root, feature, kind and ticket number. Check scanComplete, errors, cycle, truncated and readView. If unavailable, page through compact issue_list across features, match parent and Blocked by in both directions, then issue_get_many for relevant records. Still read the current requirements and comments.

When supported, set `view` on issue_get or each issue_get_many item. Use working for the formal record including comments, summary for progress, human for the marked appendix or full for all Markdown. Follow nextCursor with the same view and check reason and readView. On older hosts read the full text. Preserve comments when replacing the formal body. Only pass humanNotes with explicit authorization (complete appendix including separator and markers, empty string deletes). Verify via human or full.

For a read-only inventory, allow only `issue_list`, `issue_get_many` and `issue_get`. Check the host's tool schemas. With `compact: true`, follow `nextCursor` using `cursor` and check `scanComplete` and `errors` even on the last page. Batch identities with the needed view. Follow `nextIndex` for remaining items and each item's `nextCursor` for more Markdown. Discard fragments on a digest change. Relist and read only changed, new or missing items. If batch reading is unavailable, use `issue_get` per item. If compact listing is unavailable, use the legacy list and disclose gaps in scan and change verification.

For field-only patches, a complete, error-free compact listing with unambiguous fields can supply the latest digest. Relist to verify. For incomplete data, conflicts, comments or body changes, read the latest issue with `issue_get`. Pass its `digest` as `expectedDigest` and pass the same value as `bodyDigest` for body, edits or humanNotes. An optional `requestId` is echoed in the compact receipt. Receipts identify the actual target, operation, before/after digest, changed field count, execution result and verification state. A saved receipt includes an internal readback, but independently read back every write. The final digest check and atomic replacement still have a race window. On conflict, reread, compare the changes, and resolve the difference before retrying. Report a rejected write or partial result and identify what still needs confirmation.

Keep original requests, intent, permissions and pre-write evidence in the conversation. After interruptions, verify each target, constraints and dependencies independently. Missing receipts do not prove non-execution. Compare fields by domain rules and normalize only line endings for prose and comments. For comments, prove prior entries remain and exactly one matching entry was added. Preserve unrelated edits. Skip verified work. Recheck authorization, dependencies and current digests before completing only confirmed omissions. Pause on ambiguity, including a possible undo. Obtain separate approval for any undo. Verify the target before syncing sources, authorizing and checking each separately.
